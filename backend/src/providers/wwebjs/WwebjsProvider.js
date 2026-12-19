// whatsapp-web.js provider: one headless Chromium running WhatsApp Web per account.
import pkg from 'whatsapp-web.js';
import { STATUSES } from '../WhatsAppProvider.js';
import { clearStaleBrowserLocks, deleteSession, sessionDir } from '../authStore.js';
import { processTreeMemoryMb } from '../processMemory.js';
import { normalizeMessage } from '../messageNormalizer.js';
import { saveMedia } from '../mediaStore.js';
import { SendError } from '../outbound.js';

const { Client, LocalAuth } = pkg;
const WWEBJS_VERSION = '1.34.8';

// After a (re)connect, fetch messages that arrived while we were offline:
// whatsapp-web.js doesn't reliably fire events for them. Bounded so a busy
// number can't make the gateway fetch thousands of messages.
const CATCH_UP = { maxChats: 50, messagesPerChat: 20, maxAgeMs: 24 * 3600_000 };

// Lighter Chromium: WhatsApp Web only needs a page and a network connection.
// Every flag here turns off a background feature that costs memory or CPU.
const CHROMIUM_ARGS = [
  '--no-sandbox', // required when running as a container user without kernel sandbox support
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage', // use /tmp instead of /dev/shm (shared memory counts against the container limit)
  '--disable-gpu',
  '--disable-software-rasterizer',
  '--disable-accelerated-2d-canvas',
  '--no-zygote', // one less helper process per browser
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--disable-default-apps',
  '--disable-sync',
  '--disable-background-networking',
  '--disable-component-update',
  '--metrics-recording-only',
  '--mute-audio',
  '--disable-features=Translate,MediaRouter,OptimizationHints,BackForwardCache,AutofillServerCommunication',
  // Caps WhatsApp Web's JavaScript heap so a leak triggers a restart by the
  // watchdog instead of eating the whole container.
  '--js-flags=--max-old-space-size=512',
];

export function createWwebjsProvider({ authDir, mediaDir, maxMediaBytes, maxQrRefreshes, executablePath, logger }) {
  return {
    name: 'wwebjs',
    createClient: (accountId, { onEvent, onMessage, onAck }) =>
      new WwebjsClient({ accountId, authDir, mediaDir, maxMediaBytes, maxQrRefreshes, executablePath, logger, onEvent, onMessage, onAck }),
  };
}

class WwebjsClient {
  constructor({ accountId, authDir, mediaDir, maxMediaBytes, maxQrRefreshes, executablePath, logger, onEvent, onMessage, onAck }) {
    this.accountId = accountId;
    this.authDir = authDir;
    this.maxQrRefreshes = maxQrRefreshes;
    this.log = logger.child({ accountId });
    this.onEvent = onEvent;
    this.onMessage = onMessage;
    this.onAck = onAck;
    this.mediaDir = mediaDir;
    this.maxMediaBytes = maxMediaBytes;
    // Our own sends come back as "new message from me" events. They are already
    // stored as the agent's reply, so they must not be stored again as a phone reply.
    this.sendingTo = null; // chat id of the send in progress (one at a time per number)
    this.ownSent = new Set(); // provider ids of messages we sent recently
    this.status = STATUSES.DISCONNECTED;
    this.qrCount = 0;
    this.closing = false;

    // Validates the id and the path before Chromium ever starts.
    sessionDir(authDir, accountId);

    this.client = new Client({
      authStrategy: new LocalAuth({ clientId: accountId, dataPath: authDir }),
      puppeteer: { headless: true, executablePath, args: CHROMIUM_ARGS },
    });
    this.#wireEvents();
  }

  #emit(status, extra = {}) {
    this.status = status;
    this.onEvent({ status, ...extra });
  }

  #wireEvents() {
    const c = this.client;

    c.on('qr', async (qr) => {
      this.qrCount += 1;
      if (this.qrCount > this.maxQrRefreshes) {
        // Nobody scanned: stop Chromium instead of running it forever.
        this.log.info('QR not scanned, stopping client');
        await this.#close();
        this.#emit(STATUSES.QR_EXPIRED, { reason: 'QR_NOT_SCANNED' });
        return;
      }
      this.#emit(STATUSES.QR_PENDING, {
        qr,
        details: { refreshCount: this.qrCount, maxRefreshes: this.maxQrRefreshes },
      });
    });

    c.on('authenticated', () => this.#emit(STATUSES.AUTHENTICATING));

    c.on('auth_failure', async (message) => {
      this.log.warn({ message }, 'authentication failed');
      await this.#close();
      await deleteSession(this.authDir, this.accountId); // the saved session is unusable
      this.#emit(STATUSES.AUTH_FAILED, { reason: String(message || 'AUTH_FAILURE') });
    });

    c.on('ready', async () => {
      const info = c.info;
      let waWebVersion = null;
      try {
        waWebVersion = await c.getWWebVersion();
      } catch {
        // not critical
      }
      this.qrCount = 0;
      this.#emit(STATUSES.CONNECTED, {
        details: {
          waId: info?.wid?._serialized ?? null,
          phoneNumber: info?.wid?.user ? `+${info.wid.user}` : null,
          displayName: info?.pushname ?? null,
          platform: info?.platform ?? null,
          wwebjsVersion: WWEBJS_VERSION,
          waWebVersion,
        },
      });
      this.#catchUp().catch((err) => {
        // "Target closed" while we are closing the browser on purpose is expected.
        if (!this.closing) this.log.warn({ err: err.message }, 'catch-up of missed messages failed');
      });
    });

    // message_create fires for every new message: the customer's, and the ones
    // typed on the business phone (fromMe). The 'message' event only covers the
    // first kind, so listening to both would store customer messages twice.
    c.on('message_ack', (msg, ack) => {
      if (!msg?.fromMe || !this.onAck) return;
      this.onAck({ providerMessageId: msg.id?._serialized, ack });
    });

    c.on('message_create', (msg) => {
      this.#forwardMessage(msg).catch((err) => this.log.error({ err: err.message }, 'failed to forward message'));
    });

    c.on('change_state', (state) => this.log.debug({ state }, 'WhatsApp state changed'));

    c.on('disconnected', async (reason) => {
      if (this.closing) return;
      this.log.warn({ reason }, 'disconnected');
      await this.#close();
      if (reason === 'LOGOUT') {
        // The device was unlinked from the phone: the saved session is dead.
        await deleteSession(this.authDir, this.accountId);
        this.#emit(STATUSES.LOGGED_OUT, { reason: 'UNLINKED_FROM_PHONE' });
      } else {
        // M4 adds automatic reconnection here.
        this.#emit(STATUSES.DISCONNECTED, { reason: String(reason || 'UNKNOWN') });
      }
    });
  }

  async #forwardMessage(msg) {
    if (!this.onMessage || this.closing) return;
    const chatId = msg.fromMe ? msg.to : msg.from;
    // WhatsApp sometimes hides the number behind a private id (@lid). Ask for
    // the real number so the same customer always gets the same record.
    let resolvedWaId = null;
    if (typeof chatId === 'string' && chatId.endsWith('@lid')) {
      try {
        const [found] = await this.client.getContactLidAndPhone([chatId]);
        resolvedWaId = found?.pn || null;
      } catch (err) {
        this.log.debug({ err: err.message }, 'could not resolve a private WhatsApp id');
      }
    }
    if (msg.fromMe && (this.ownSent.has(msg.id?._serialized) || (this.sendingTo && this.sendingTo === chatId))) return;
    const { message, skip } = normalizeMessage(msg, { resolvedWaId });
    if (skip) {
      this.log.debug({ skip, type: msg.type }, 'message ignored');
      return;
    }
    if (message.media && msg.hasMedia) message.media = await this.#downloadMedia(msg, message.media);
    await this.onMessage(message);
  }

  // WhatsApp's media links expire, so files are downloaded when they arrive.
  async #downloadMedia(msg, media) {
    if (media.size && media.size > this.maxMediaBytes) return { ...media, downloadStatus: 'too_large' };
    try {
      const file = await msg.downloadMedia();
      if (!file?.data) return { ...media, downloadStatus: 'failed' };
      const buffer = Buffer.from(file.data, 'base64');
      if (buffer.length > this.maxMediaBytes) return { ...media, size: buffer.length, downloadStatus: 'too_large' };
      const storageKey = await saveMedia(this.mediaDir, this.accountId, buffer, { maxBytes: this.maxMediaBytes });
      return {
        ...media,
        mimetype: file.mimetype ?? media.mimetype,
        filename: file.filename ?? media.filename,
        size: buffer.length,
        storageKey,
        downloadStatus: 'stored',
      };
    } catch (err) {
      this.log.warn({ err: err.message }, 'could not download media');
      return { ...media, downloadStatus: 'failed' };
    }
  }

  // Sends a text reply. Returns WhatsApp's id for it and the first ack level.
  async sendText(chatId, body) {
    if (this.status !== STATUSES.CONNECTED) throw new SendError('NOT_CONNECTED', 'WhatsApp is not connected');
    this.sendingTo = chatId;
    try {
      const sent = await this.client.sendMessage(chatId, body);
      const providerMessageId = sent?.id?._serialized;
      if (!providerMessageId) throw new Error('WhatsApp did not return a message id');
      this.ownSent.add(providerMessageId);
      setTimeout(() => this.ownSent.delete(providerMessageId), 5 * 60_000).unref?.();
      return { providerMessageId, ack: sent.ack ?? 1 };
    } catch (err) {
      throw new SendError('SEND_FAILED', String(err.message ?? err).slice(0, 300));
    } finally {
      this.sendingTo = null;
    }
  }

  async #catchUp() {
    const since = (Date.now() - CATCH_UP.maxAgeMs) / 1000;
    const chats = (await this.client.getChats())
      .filter((chat) => !chat.isGroup && chat.unreadCount > 0)
      .slice(0, CATCH_UP.maxChats);
    let count = 0;
    for (const chat of chats) {
      if (this.closing) return;
      const messages = await chat.fetchMessages({ limit: CATCH_UP.messagesPerChat });
      for (const msg of messages) {
        if (msg.timestamp < since) continue;
        await this.#forwardMessage(msg);
        count += 1;
      }
    }
    if (count) this.log.info({ chats: chats.length, messages: count }, 'caught up on messages received while offline');
  }

  async start() {
    this.closing = false;
    this.qrCount = 0;
    this.#emit(STATUSES.INITIALIZING);
    try {
      await clearStaleBrowserLocks(this.authDir, this.accountId);
      await this.client.initialize();
    } catch (err) {
      if (this.closing) return;
      this.log.error({ err: err.message }, 'failed to start WhatsApp client');
      await this.#close();
      this.#emit(STATUSES.FAILED, { reason: 'START_FAILED', details: { error: err.message.slice(0, 300) } });
    }
  }

  // True if WhatsApp Web answers and reports it is connected. The watchdog
  // wraps this in a timeout, so a frozen page counts as unhealthy.
  async healthCheck() {
    if (this.status !== STATUSES.CONNECTED) return false;
    return (await this.client.getState()) === 'CONNECTED';
  }

  // Memory of this client's whole Chromium process tree, in MB.
  // Counts PSS (shared memory split between processes), see processMemory.js.
  async memoryUsageMb() {
    return processTreeMemoryMb(this.client.pupBrowser?.process()?.pid);
  }

  // Close the browser but keep the saved session (used on shutdown, restarts and QR expiry).
  async stop() {
    await this.#close();
    this.#emit(STATUSES.DISCONNECTED, { reason: 'STOPPED' });
  }

  // Unlink the device from WhatsApp and delete the saved session.
  async logout() {
    this.closing = true;
    try {
      if (this.status === STATUSES.CONNECTED) await this.client.logout();
    } catch (err) {
      this.log.warn({ err: err.message }, 'logout call failed, deleting the session anyway');
    }
    await this.#close();
    await deleteSession(this.authDir, this.accountId);
    this.#emit(STATUSES.DISCONNECTED, { reason: 'LOGGED_OUT_BY_USER' });
  }

  async #close() {
    this.closing = true;
    try {
      await this.client.destroy();
    } catch {
      // already closed
    }
  }
}
