// A pretend WhatsApp provider. It behaves like the real one (INITIALIZING →
// QR_PENDING → CONNECTED) without Chromium or a phone. Used by automated tests
// and for trying the dashboard locally (WA_PROVIDER=fake). Never for production.
import fs from 'node:fs/promises';
import { STATUSES } from '../WhatsAppProvider.js';
import { deleteSession, sessionDir } from '../authStore.js';

export function createFakeProvider({ authDir, maxQrRefreshes = 5, qrIntervalMs = 20_000 }) {
  const clients = new Map();

  const provider = {
    name: 'fake',
    clients,
    createClient(accountId, { onEvent }) {
      const client = new FakeClient({ accountId, authDir, maxQrRefreshes, qrIntervalMs, onEvent });
      clients.set(accountId, client);
      return client;
    },
    // Test/demo hook: pretend the QR was scanned with a phone.
    simulateScan(accountId, phone = '21698000000') {
      return clients.get(accountId)?.simulateScan(phone) ?? false;
    },
  };
  return provider;
}

class FakeClient {
  constructor({ accountId, authDir, maxQrRefreshes, qrIntervalMs, onEvent }) {
    this.accountId = accountId;
    this.authDir = authDir;
    this.maxQrRefreshes = maxQrRefreshes;
    this.qrIntervalMs = qrIntervalMs;
    this.onEvent = onEvent;
    this.status = STATUSES.DISCONNECTED;
    this.timer = null;
    this.qrCount = 0;
    sessionDir(authDir, accountId);
  }

  #emit(status, extra = {}) {
    this.status = status;
    this.onEvent({ status, ...extra });
  }

  async start() {
    this.#emit(STATUSES.INITIALIZING);
    // A "saved session" folder means we're already linked: connect without a QR.
    try {
      await fs.access(sessionDir(this.authDir, this.accountId));
      this.#connected('21698000000');
      return;
    } catch {
      // no session yet
    }
    this.qrCount = 0;
    this.#nextQr();
  }

  #nextQr() {
    this.qrCount += 1;
    if (this.qrCount > this.maxQrRefreshes) {
      this.#emit(STATUSES.QR_EXPIRED, { reason: 'QR_NOT_SCANNED' });
      return;
    }
    this.#emit(STATUSES.QR_PENDING, {
      qr: `FAKE-QR-${this.accountId}-${this.qrCount}`,
      details: { refreshCount: this.qrCount, maxRefreshes: this.maxQrRefreshes },
    });
    this.timer = setTimeout(() => this.#nextQr(), this.qrIntervalMs);
    this.timer.unref?.();
  }

  async simulateScan(phone) {
    if (this.status !== STATUSES.QR_PENDING) return false;
    clearTimeout(this.timer);
    this.#emit(STATUSES.AUTHENTICATING);
    await fs.mkdir(sessionDir(this.authDir, this.accountId), { recursive: true });
    this.#connected(phone);
    return true;
  }

  #connected(phone) {
    this.#emit(STATUSES.CONNECTED, {
      details: {
        waId: `${phone}@c.us`,
        phoneNumber: `+${phone}`,
        displayName: 'Test phone',
        platform: 'fake',
        wwebjsVersion: 'fake',
        waWebVersion: null,
      },
    });
  }

  async stop() {
    clearTimeout(this.timer);
    this.#emit(STATUSES.DISCONNECTED, { reason: 'STOPPED' });
  }

  async logout() {
    clearTimeout(this.timer);
    await deleteSession(this.authDir, this.accountId);
    this.#emit(STATUSES.DISCONNECTED, { reason: 'LOGGED_OUT_BY_USER' });
  }
}
