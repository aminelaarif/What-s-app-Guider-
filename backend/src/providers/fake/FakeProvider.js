// A pretend WhatsApp provider. It behaves like the real one (INITIALIZING →
// QR_PENDING → CONNECTED, disconnects, unlinking...) without Chromium or a
// phone. Used by automated tests and for trying the dashboard locally
// (WA_PROVIDER=fake). Never for production.
import fs from 'node:fs/promises';
import { STATUSES } from '../WhatsAppProvider.js';
import { deleteSession, sessionDir } from '../authStore.js';

export function createFakeProvider({ authDir, maxQrRefreshes = 5, qrIntervalMs = 20_000 }) {
  const clients = new Map();
  // Switches tests can flip to simulate trouble.
  const behaviour = { failStarts: false, rejectSavedSession: false };

  const withClient = (accountId, fn) => {
    const client = clients.get(accountId);
    return client ? fn(client) : false;
  };

  return {
    name: 'fake',
    clients,
    behaviour,
    createClient(accountId, { onEvent }) {
      const client = new FakeClient({ accountId, authDir, maxQrRefreshes, qrIntervalMs, onEvent, behaviour });
      clients.set(accountId, client);
      return client;
    },
    // Pretend the QR was scanned with a phone.
    simulateScan: (accountId, phone = '21698000000') => withClient(accountId, (c) => c.simulateScan(phone)),
    // Pretend the network dropped.
    simulateDisconnect: (accountId) => withClient(accountId, (c) => c.simulateDisconnect()),
    // Pretend the device was removed from the phone's Linked devices.
    simulateUnlink: (accountId) => withClient(accountId, (c) => c.simulateUnlink()),
    // Pretend WhatsApp Web froze (process alive, page not answering).
    simulateHang: (accountId) => withClient(accountId, (c) => { c.hung = true; return true; }),
    // Pretend Chromium is using a lot of memory.
    simulateMemory: (accountId, mb) => withClient(accountId, (c) => { c.memoryMb = mb; return true; }),
  };
}

class FakeClient {
  constructor({ accountId, authDir, maxQrRefreshes, qrIntervalMs, onEvent, behaviour }) {
    this.accountId = accountId;
    this.authDir = authDir;
    this.maxQrRefreshes = maxQrRefreshes;
    this.qrIntervalMs = qrIntervalMs;
    this.onEvent = onEvent;
    this.behaviour = behaviour;
    this.status = STATUSES.DISCONNECTED;
    this.timer = null;
    this.qrCount = 0;
    this.hung = false;
    this.memoryMb = 120;
    sessionDir(authDir, accountId);
  }

  #emit(status, extra = {}) {
    this.status = status;
    this.onEvent({ status, ...extra });
  }

  async start() {
    this.#emit(STATUSES.INITIALIZING);
    if (this.behaviour.failStarts) {
      this.#emit(STATUSES.FAILED, { reason: 'START_FAILED', details: { error: 'Simulated start failure' } });
      return;
    }
    // A "saved session" folder means we're already linked: connect without a QR.
    let hasSession = false;
    try {
      await fs.access(sessionDir(this.authDir, this.accountId));
      hasSession = true;
    } catch {
      // no session yet
    }
    if (hasSession) {
      if (this.behaviour.rejectSavedSession) {
        await deleteSession(this.authDir, this.accountId);
        this.#emit(STATUSES.AUTH_FAILED, { reason: 'SESSION_REJECTED' });
        return;
      }
      this.#emit(STATUSES.AUTHENTICATING);
      this.#connected('21698000000');
      return;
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

  simulateDisconnect() {
    if (this.status !== STATUSES.CONNECTED) return false;
    this.#emit(STATUSES.DISCONNECTED, { reason: 'CONNECTION_LOST' });
    return true;
  }

  async simulateUnlink() {
    if (this.status !== STATUSES.CONNECTED) return false;
    await deleteSession(this.authDir, this.accountId);
    this.#emit(STATUSES.LOGGED_OUT, { reason: 'UNLINKED_FROM_PHONE' });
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

  async healthCheck() {
    if (this.hung) return new Promise(() => {}); // never answers, like a frozen page
    return this.status === STATUSES.CONNECTED;
  }

  async memoryUsageMb() {
    return this.memoryMb;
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
