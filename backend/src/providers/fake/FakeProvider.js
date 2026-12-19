// A pretend WhatsApp provider. It behaves like the real one (INITIALIZING →
import path from 'node:path';
// QR_PENDING → CONNECTED, disconnects, unlinking...) without Chromium or a
// phone. Used by automated tests and for trying the dashboard locally
// (WA_PROVIDER=fake). Never for production.
import fs from 'node:fs/promises';
import { STATUSES } from '../WhatsAppProvider.js';
import { deleteSession, sessionDir } from '../authStore.js';
import { normalizeMessage } from '../messageNormalizer.js';
import { saveMedia } from '../mediaStore.js';
import { SendError } from '../outbound.js';
import { makeTestPng } from './testImage.js';

export function createFakeProvider({ authDir, mediaDir = null, maxQrRefreshes = 5, qrIntervalMs = 20_000 }) {
  const clients = new Map();
  // Messages "sent while the gateway was offline", delivered on the next connect
  // (like the catch-up of the real provider).
  const offline = new Map(); // accountId → [input]
  // Switches tests can flip to simulate trouble.
  const behaviour = {
    failStarts: false,
    rejectSavedSession: false,
    failSends: false, // every send throws (M6)
    echoOwnSends: false, // also report our own sends as "from the phone", like whatsapp-web.js can
    ackDelaysMs: { delivered: 300, read: 900 }, // null = never acked
  };
  const sent = []; // every message the fake sent: { accountId, chatId, body, at }

  const withClient = (accountId, fn) => {
    const client = clients.get(accountId);
    return client ? fn(client) : false;
  };

  return {
    name: 'fake',
    clients,
    behaviour,
    sent,
    createClient(accountId, { onEvent, onMessage, onAck }) {
      const client = new FakeClient({
        accountId, authDir, mediaDir, maxQrRefreshes, qrIntervalMs, onEvent, onMessage, onAck, behaviour, offline, sent,
      });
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
    // Pretend a customer wrote to the business: { from, body, type, profileName, id, timestamp }.
    simulateIncoming: (accountId, input = {}) => withClient(accountId, (c) => c.receive({ ...input, fromMe: false })),
    // Pretend someone at the business replied from the phone itself: { to, body }.
    simulatePhoneReply: (accountId, input = {}) => withClient(accountId, (c) => c.receive({ ...input, fromMe: true })),
    // Pretend a customer wrote while the gateway was down: delivered on the next connect.
    queueOfflineMessage: (accountId, input = {}) => {
      if (!offline.has(accountId)) offline.set(accountId, []);
      offline.get(accountId).push({ ...input, fromMe: false });
      return true;
    },
    // Pretend Chromium is using a lot of memory.
    simulateMemory: (accountId, mb) => withClient(accountId, (c) => { c.memoryMb = mb; return true; }),
  };
}

class FakeClient {
  constructor({ accountId, authDir, mediaDir, maxQrRefreshes, qrIntervalMs, onEvent, onMessage, onAck, behaviour, offline, sent }) {
    this.accountId = accountId;
    this.authDir = authDir;
    this.maxQrRefreshes = maxQrRefreshes;
    this.qrIntervalMs = qrIntervalMs;
    this.onEvent = onEvent;
    this.behaviour = behaviour;
    this.onMessage = onMessage;
    this.onAck = onAck;
    this.mediaDir = mediaDir;
    this.offline = offline;
    this.sent = sent;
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
      // The number scanned last time (each test number remembers its own).
      const saved = await fs.readFile(path.join(sessionDir(this.authDir, this.accountId), 'phone'), 'utf8').catch(() => '');
      this.#connected(saved.trim() || '21698000000');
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
    await fs.writeFile(path.join(sessionDir(this.authDir, this.accountId), 'phone'), phone);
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
    this.phone = phone;
    const missed = this.offline.get(this.accountId) ?? [];
    this.offline.delete(this.accountId);
    for (const input of missed) this.receive(input);
  }

  // Builds a message shaped like whatsapp-web.js's, so it goes through the
  // same normalizer as real messages.
  receive({ fromMe, from = '21655123456', to = from, body = 'Hello', type = 'chat', profileName = 'Test customer', id, timestamp }) {
    if (this.status !== STATUSES.CONNECTED || !this.onMessage) return false;
    const customer = `${String(fromMe ? to : from).replace(/^\+/, '')}@c.us`;
    const own = `${this.phone ?? '21698000000'}@c.us`;
    const shortId = id ?? `FAKE${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`.toUpperCase();
    const raw = {
      id: { fromMe, remote: customer, id: shortId, _serialized: `${fromMe}_${customer}_${shortId}` },
      fromMe,
      from: fromMe ? own : customer,
      to: fromMe ? customer : own,
      type,
      body,
      timestamp: timestamp ?? Math.floor(Date.now() / 1000),
      hasMedia: ['image', 'video', 'audio', 'ptt', 'document', 'sticker'].includes(type),
      _data: {
        notifyName: profileName,
        ...(type === 'image' ? { mimetype: 'image/jpeg', size: 48213 } : {}),
      },
    };
    const { message, skip } = normalizeMessage(raw);
    if (skip) return false;
    (async () => {
      // Incoming "photos" get a real small PNG, saved like a downloaded file.
      if (type === 'image' && this.mediaDir) {
        const png = makeTestPng({ rgb: [16, 185, 129] });
        message.media = { mimetype: 'image/png', filename: null, size: png.length };
        try {
          const storageKey = await saveMedia(this.mediaDir, this.accountId, png, { maxBytes: 16 * 1024 * 1024 });
          Object.assign(message.media, { storageKey, downloadStatus: 'stored' });
        } catch {
          message.media.downloadStatus = 'failed'; // like the real provider: keep the message, note the file is missing
        }
      }
      await this.onMessage(message);
    })().catch(() => {});
    return { providerMessageId: message.providerMessageId };
  }

  async sendText(chatId, body) {
    if (this.status !== STATUSES.CONNECTED) throw new SendError('NOT_CONNECTED', 'WhatsApp is not connected');
    if (this.behaviour.failSends) throw new SendError('SEND_FAILED', 'Simulated send failure');
    const shortId = `FAKEOUT${Date.now().toString(16)}${Math.random().toString(16).slice(2, 8)}`.toUpperCase();
    const providerMessageId = `true_${chatId}_${shortId}`;
    this.sent.push({ accountId: this.accountId, chatId, body, at: Date.now() });
    if (this.behaviour.echoOwnSends) {
      this.receive({ fromMe: true, to: chatId.replace(/@c\.us$/, ''), body, id: shortId });
    }
    const { delivered, read } = this.behaviour.ackDelaysMs ?? {};
    const ackLater = (ack, ms) => {
      if (ms == null || !this.onAck) return;
      setTimeout(() => this.onAck({ providerMessageId, ack }), ms).unref?.();
    };
    ackLater(2, delivered);
    ackLater(3, read);
    return { providerMessageId, ack: 1 };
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
