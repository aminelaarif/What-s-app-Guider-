// whatsapp-web.js provider: one headless Chromium running WhatsApp Web per account.
import pkg from 'whatsapp-web.js';
import { STATUSES } from '../WhatsAppProvider.js';
import { deleteSession, sessionDir } from '../authStore.js';
import { processTreeRssMb } from '../processMemory.js';

const { Client, LocalAuth } = pkg;
const WWEBJS_VERSION = '1.34.8';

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
    createClient: (accountId, { onEvent }) =>
      new WwebjsClient({ accountId, authDir, maxQrRefreshes, executablePath, logger, onEvent }),
  };
}

class WwebjsClient {
  constructor({ accountId, authDir, maxQrRefreshes, executablePath, logger, onEvent }) {
    this.accountId = accountId;
    this.authDir = authDir;
    this.maxQrRefreshes = maxQrRefreshes;
    this.log = logger.child({ accountId });
    this.onEvent = onEvent;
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
