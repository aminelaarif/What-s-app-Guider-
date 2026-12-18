// whatsapp-web.js provider: one headless Chromium running WhatsApp Web per account.
import pkg from 'whatsapp-web.js';
import { STATUSES } from '../WhatsAppProvider.js';
import { deleteSession, sessionDir } from '../authStore.js';
import { processTreeRssMb } from '../processMemory.js';
import { normalizeMessage } from '../messageNormalizer.js';

const { Client, LocalAuth } = pkg;
const WWEBJS_VERSION = '1.34.8';

// After a (re)connect, fetch messages that arrived while we were offline:
// whatsapp-web.js doesn't reliably fire events for them. Bounded so a busy
// number can't make the gateway fetch thousands of messages.
const CATCH_UP = { maxChats: 50, messagesPerChat: 20, maxAgeMs: 24 * 3600_000 };

const CHROMIUM_ARGS = [
  '--no-sandbox', // required when running as a container user without kernel sandbox support
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage', // use /tmp instead of the small /dev/shm
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
];

export function createWwebjsProvider({ authDir, maxQrRefreshes, executablePath, logger }) {
  return {
    name: 'wwebjs',
    createClient: (accountId, { onEvent, onMessage }) =>
      new WwebjsClient({ accountId, authDir, maxQrRefreshes, executablePath, logger, onEvent, onMessage }),
  };
}

class WwebjsClient {
  constructor({ accountId, authDir, maxQrRefreshes, executablePath, logger, onEvent, onMessage }) {
    this.accountId = accountId;
    this.authDir = authDir;
    this.maxQrRefreshes = maxQrRefreshes;
    this.log = logger.child({ accountId });
    this.onEvent = onEvent;
    this.onMessage = onMessage;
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
      this.#catchUp().catch((err) => this.log.warn({ err: err.message }, 'catch-up of missed messages failed'));
    });

    // message_create fires for every new message: the customer's, and the ones
    // typed on the business phone (fromMe). The 'message' event only covers the
    // first kind, so listening to both would store customer messages twice.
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
    const { message, skip } = normalizeMessage(msg, { resolvedWaId });
    if (skip) {
      this.log.debug({ skip, type: msg.type }, 'message ignored');
      return;
    }
    await this.onMessage(message);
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
  async memoryUsageMb() {
    return processTreeRssMb(this.client.pupBrowser?.process()?.pid);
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
