// Baileys provider: talks to WhatsApp directly over a WebSocket. No browser.
//
// whatsapp-web.js opens a real Chromium per number and drives the WhatsApp Web
// page (hundreds of MB per number). Baileys speaks the same protocol as
// WhatsApp Web itself, from Node, so a connected number costs a few tens of MB
// and starts in seconds. You still link it by scanning a QR code, exactly like
// "Linked devices" on the phone.
//
// It follows the same contract as the other providers (WhatsAppProvider.js):
// start / stop / logout / sendText / healthCheck / memoryUsageMb, and reports
// through onEvent, onMessage and onAck. SessionManager doesn't know which
// library is underneath.
//
// Login files: <WA_AUTH_DIR>/baileys-<accountId>/auth.db, a small SQLite
// database (Node's built-in node:sqlite) holding the keys of the linked device.
import fs from 'node:fs/promises';
import path from 'node:path';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  useSqliteAuthState,
} from 'baileys';
import { STATUSES } from '../WhatsAppProvider.js';
import { deleteSession, sessionDir } from '../authStore.js';
import { saveMedia } from '../mediaStore.js';
import { SendError } from '../outbound.js';
import { canonicalWaId } from '../messageNormalizer.js';
import { normalizeBaileysMessage, stripDevice, toBaileysJid } from './baileysNormalizer.js';

const BAILEYS_VERSION = '7.2.4';
const SESSION_PREFIX = 'baileys';
// Messages older than this are not forwarded when WhatsApp re-delivers them
// after a reconnect (same limit as the whatsapp-web.js catch-up).
const MAX_MESSAGE_AGE_MS = 24 * 3600_000;
const VERSION_FETCH_TIMEOUT_MS = 5_000;

// Tests replace the real library with fakes through `deps`.
const REAL_DEPS = { makeWASocket, useSqliteAuthState, fetchLatestBaileysVersion, downloadMediaMessage };

export function createBaileysProvider({ authDir, mediaDir, maxMediaBytes, maxQrRefreshes, logger, deps = {} }) {
  const lib = { ...REAL_DEPS, ...deps };
  // WhatsApp refuses clients that announce a version that is too old. Baileys
  // ships with a recent one; we also ask GitHub for the newest once, and fall
  // back to the shipped one if that fails (no internet, GitHub down...).
  let versionPromise = null;
  const waVersion = () => {
    versionPromise ??= withTimeout(lib.fetchLatestBaileysVersion(), VERSION_FETCH_TIMEOUT_MS)
      .then((r) => r?.version ?? null)
      .catch(() => null)
      .then((version) => {
        logger.info({ waVersion: version?.join('.') ?? 'built-in' }, 'Baileys: WhatsApp Web version chosen');
        return version;
      });
    return versionPromise;
  };

  return {
    name: 'baileys',
    sessionPrefix: SESSION_PREFIX,
    createClient: (accountId, { onEvent, onMessage, onAck }) =>
      new BaileysClient({ accountId, authDir, mediaDir, maxMediaBytes, maxQrRefreshes, logger, waVersion, lib, onEvent, onMessage, onAck }),
  };
}

class BaileysClient {
  constructor({ accountId, authDir, mediaDir, maxMediaBytes, maxQrRefreshes, logger, waVersion, lib, onEvent, onMessage, onAck }) {
    this.accountId = accountId;
    this.lib = lib;
    this.authDir = authDir;
    this.mediaDir = mediaDir;
    this.maxMediaBytes = maxMediaBytes;
    this.maxQrRefreshes = maxQrRefreshes;
    this.waVersion = waVersion;
    this.log = logger.child({ accountId });
    // Baileys logs a lot at info level (every frame, every key). Only warnings
    // and errors from inside the library reach our logs.
    this.libLog = logger.child({ accountId, lib: 'baileys' }, { level: 'warn' });
    this.onEvent = onEvent;
    this.onMessage = onMessage;
    this.onAck = onAck;

    this.dir = sessionDir(authDir, accountId, SESSION_PREFIX); // validates the id and the path
    this.sock = null; // the current WebSocket connection
    this.auth = null; // { state, saveCreds, close } from useSqliteAuthState
    this.ownSent = new Set(); // ids of messages we sent recently (never stored twice)
    this.status = STATUSES.DISCONNECTED;
    this.qrCount = 0;
    this.closing = false;
  }

  #emit(status, extra = {}) {
    this.status = status;
    this.onEvent({ status, ...extra });
  }

  // Linked to a phone? (false while we're still showing QR codes)
  get #paired() {
    return Boolean(this.auth?.state?.creds?.me);
  }

  async start() {
    this.closing = false;
    this.qrCount = 0;
    this.#emit(STATUSES.INITIALIZING);
    try {
      await this.#connect();
    } catch (err) {
      if (this.closing) return;
      this.log.error({ err: err.message }, 'failed to start WhatsApp client');
      await this.#close();
      this.#emit(STATUSES.FAILED, { reason: 'START_FAILED', details: { error: String(err.message).slice(0, 300) } });
    }
  }

  // Opens a new WebSocket. Called by start(), and again right after the QR is
  // scanned: WhatsApp then closes the first connection on purpose ("restart
  // required") and expects a fresh one with the new keys.
  async #connect() {
    if (!this.auth) {
      await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
      this.auth = await this.lib.useSqliteAuthState({ dbPath: path.join(this.dir, 'auth.db'), driver: 'node:sqlite' });
    }
    const auth = this.auth;
    const version = await this.waVersion();
    if (this.closing) return;

    const sock = this.lib.makeWASocket({
      auth: { creds: auth.state.creds, keys: makeCacheableSignalKeyStore(auth.state.keys, this.libLog) },
      ...(version ? { version } : {}),
      browser: Browsers.ubuntu('Chrome'), // the name shown in the phone's "Linked devices"
      logger: this.libLog,
      markOnlineOnConnect: false, // don't show "online" or stop the phone's notifications
      // Only the recent history WhatsApp sends to every new device (Baileys needs
      // it to learn the phone numbers behind private @lid ids). We never
      // forward it: messaging-history.set isn't listened to.
      syncFullHistory: false,
      emitOwnEvents: false, // our own sends are already stored as the agent's reply
      // Groups, status updates and channels are never handled: don't even decrypt them.
      shouldIgnoreJid: (jid) => /@(g\.us|broadcast|newsletter)$/.test(jid ?? ''),
      getMessage: async () => undefined, // we don't keep a copy of message contents for retries
    });
    this.sock = sock;

    // Keys change all the time (every message): save them, or the next start needs a new QR.
    sock.ev.on('creds.update', () => {
      if (this.auth !== auth) return; // this connection was closed meanwhile
      auth.saveCreds().catch((err) => this.log.error({ err: err.message }, 'could not save WhatsApp keys'));
    });
    sock.ev.on('connection.update', (update) => {
      this.#onConnectionUpdate(sock, update).catch((err) => this.log.error({ err: err.message }, 'connection update failed'));
    });
    sock.ev.on('messages.upsert', ({ messages, type }) => {
      for (const msg of messages) {
        this.#forwardMessage(msg, type).catch((err) => this.log.error({ err: err.message }, 'failed to forward message'));
      }
    });
    sock.ev.on('messages.update', (updates) => this.#onMessageUpdates(updates));
  }

  async #onConnectionUpdate(sock, { connection, lastDisconnect, qr }) {
    if (sock !== this.sock || this.closing) return; // an old connection we already replaced

    if (qr) {
      this.qrCount += 1;
      if (this.qrCount > this.maxQrRefreshes) {
        // Nobody scanned: stop instead of showing QR codes forever.
        this.log.info('QR not scanned, stopping client');
        await this.#close();
        this.#emit(STATUSES.QR_EXPIRED, { reason: 'QR_NOT_SCANNED' });
        return;
      }
      this.#emit(STATUSES.QR_PENDING, { qr, details: { refreshCount: this.qrCount, maxRefreshes: this.maxQrRefreshes } });
      return;
    }

    if (connection === 'open') {
      this.qrCount = 0;
      const me = sock.user ?? {};
      const waId = canonicalWaId(stripDevice(me.id ?? '')) || null;
      const digits = /^(\d{6,15})@/.exec(waId ?? '')?.[1];
      const version = await this.waVersion();
      this.#emit(STATUSES.CONNECTED, {
        details: {
          waId,
          phoneNumber: digits ? `+${digits}` : null,
          displayName: me.name ?? me.verifiedName ?? me.notify ?? null,
          platform: null,
          // Stored in the "library version" column (named after whatsapp-web.js).
          wwebjsVersion: `baileys ${BAILEYS_VERSION}`,
          waWebVersion: version?.join('.') ?? null,
        },
      });
      return;
    }

    if (connection !== 'close') return;
    const code = lastDisconnect?.error?.output?.statusCode;
    const wasConnected = this.status === STATUSES.CONNECTED;

    if (code === DisconnectReason.restartRequired) {
      // Normal right after scanning the QR: reconnect with the new keys.
      this.#emit(STATUSES.AUTHENTICATING);
      try {
        await this.#connect();
      } catch (err) {
        if (this.closing) return;
        await this.#close();
        this.#emit(STATUSES.FAILED, { reason: 'START_FAILED', details: { error: String(err.message).slice(0, 300) } });
      }
      return;
    }

    this.log.warn({ code, wasConnected, error: lastDisconnect?.error?.message }, 'disconnected');
    await this.#close();

    if (code === DisconnectReason.loggedOut) {
      // The device was removed from the phone's Linked devices (or WhatsApp
      // rejected the saved keys): the saved login is dead.
      await deleteSession(this.authDir, this.accountId, SESSION_PREFIX);
      if (wasConnected) this.#emit(STATUSES.LOGGED_OUT, { reason: 'UNLINKED_FROM_PHONE' });
      else this.#emit(STATUSES.AUTH_FAILED, { reason: 'SESSION_REJECTED' });
      return;
    }
    if (code === DisconnectReason.connectionReplaced) {
      // Another program opened this same login. Reconnecting would just kick
      // it out and get kicked back, forever: stop and show an error instead.
      this.#emit(STATUSES.FAILED, { reason: 'CONNECTION_REPLACED' });
      return;
    }
    // Network drop, WhatsApp server restart, timeout...: SessionManager
    // reconnects with backoff (5 s, 15 s, 45 s...).
    this.#emit(STATUSES.DISCONNECTED, { reason: code ? `CONNECTION_CLOSED_${code}` : 'CONNECTION_LOST' });
  }

  // 'notify' = a new message; 'append' = one WhatsApp re-delivers (for example
  // a reply typed on the phone, or messages that arrived while we were offline).
  async #forwardMessage(msg, type) {
    if (!this.onMessage || this.closing) return;
    const id = msg?.key?.id;
    if (msg?.key?.fromMe && this.ownSent.has(id)) return; // our own send, already stored
    if (type === 'append') {
      const seconds = Number(msg.messageTimestamp?.toNumber?.() ?? msg.messageTimestamp);
      if (seconds && Date.now() - seconds * 1000 > MAX_MESSAGE_AGE_MS) return;
    }

    // WhatsApp sometimes hides the number behind a private id (@lid). Look up
    // the phone number so the same customer always gets the same record.
    let resolvedWaId = null;
    const chatId = stripDevice(msg?.key?.remoteJid);
    if (chatId?.endsWith('@lid') && !msg.key.remoteJidAlt) {
      try {
        resolvedWaId = (await this.sock?.signalRepository?.lidMapping?.getPNForLID(chatId)) || null;
        if (resolvedWaId) resolvedWaId = stripDevice(resolvedWaId);
      } catch (err) {
        this.log.debug({ err: err.message }, 'could not resolve a private WhatsApp id');
      }
    }

    const { message, skip, kind } = normalizeBaileysMessage(msg, { resolvedWaId });
    if (skip) {
      // kind says what it was (e.g. protocolMessage:5, reactionMessage, stub:2),
      // so a real message wrongly ignored can be spotted in the logs.
      this.log.debug({ skip, kind, fromMe: Boolean(msg?.key?.fromMe), upsert: type, id }, 'message ignored');
      return;
    }
    if (message.media) message.media = await this.#downloadMedia(msg, message.media);
    await this.onMessage(message);
  }

  // WhatsApp's media links expire, so files are downloaded when they arrive.
  async #downloadMedia(msg, media) {
    if (media.size && media.size > this.maxMediaBytes) return { ...media, downloadStatus: 'too_large' };
    try {
      const sock = this.sock;
      const buffer = await this.lib.downloadMediaMessage(msg, 'buffer', {}, {
        logger: this.libLog,
        reuploadRequest: (m) => sock.updateMediaMessage(m), // asks the phone to re-upload an expired file
      });
      if (!buffer?.length) return { ...media, downloadStatus: 'failed' };
      if (buffer.length > this.maxMediaBytes) return { ...media, size: buffer.length, downloadStatus: 'too_large' };
      const storageKey = await saveMedia(this.mediaDir, this.accountId, buffer, { maxBytes: this.maxMediaBytes });
      return { ...media, size: buffer.length, storageKey, downloadStatus: 'stored' };
    } catch (err) {
      this.log.warn({ err: err.message }, 'could not download media');
      return { ...media, downloadStatus: 'failed' };
    }
  }

  // Ticks on messages we sent. Baileys' status: 0 error, 1 pending, 2 server,
  // 3 delivered, 4 read, 5 played. Our acks (from whatsapp-web.js) are the
  // same list shifted by one: -1 error, 0 pending, 1 sent, 2 delivered...
  #onMessageUpdates(updates) {
    if (!this.onAck) return;
    for (const { key, update } of updates ?? []) {
      if (!key?.fromMe || !key.id || typeof update?.status !== 'number') continue;
      this.onAck({ providerMessageId: key.id, ack: update.status - 1 });
    }
  }

  // Sends a text reply. Returns WhatsApp's id for it and the first ack level.
  async sendText(chatId, body) {
    if (this.status !== STATUSES.CONNECTED || !this.sock) throw new SendError('NOT_CONNECTED', 'WhatsApp is not connected');
    try {
      const sent = await this.sock.sendMessage(toBaileysJid(chatId), { text: body });
      const providerMessageId = sent?.key?.id;
      if (!providerMessageId) throw new Error('WhatsApp did not return a message id');
      this.ownSent.add(providerMessageId);
      setTimeout(() => this.ownSent.delete(providerMessageId), 5 * 60_000).unref?.();
      return { providerMessageId, ack: 1 };
    } catch (err) {
      throw new SendError('SEND_FAILED', String(err.message ?? err).slice(0, 300));
    }
  }

  // True while the WebSocket is open. Baileys pings WhatsApp every 30 s and
  // closes the connection itself if WhatsApp stops answering.
  async healthCheck() {
    if (this.status !== STATUSES.CONNECTED || !this.sock) return false;
    return this.sock.getStatus() === 'open';
  }

  // All numbers share the gateway's one Node process, so there's no separate
  // process to measure per number (that was Chromium's). null = not measured;
  // the watchdog then only checks that the number answers.
  async memoryUsageMb() {
    return null;
  }

  // Close the connection but keep the saved login (shutdown, restarts, QR expiry).
  async stop() {
    await this.#close();
    this.#emit(STATUSES.DISCONNECTED, { reason: 'STOPPED' });
  }

  // Unlink the device from WhatsApp and delete the saved login.
  async logout() {
    this.closing = true;
    try {
      if (this.status === STATUSES.CONNECTED) await this.sock?.logout();
    } catch (err) {
      this.log.warn({ err: err.message }, 'logout call failed, deleting the session anyway');
    }
    await this.#close();
    await deleteSession(this.authDir, this.accountId, SESSION_PREFIX);
    this.#emit(STATUSES.DISCONNECTED, { reason: 'LOGGED_OUT_BY_USER' });
  }

  // Closes the connection and the login database. A login that was never
  // linked to a phone (QR not scanned yet) is deleted: it holds nothing useful,
  // and leaving it would make the gateway think there's a session to restore.
  async #close() {
    this.closing = true;
    const sock = this.sock;
    const auth = this.auth;
    const paired = this.#paired;
    this.sock = null;
    this.auth = null;
    try {
      for (const event of ['creds.update', 'connection.update', 'messages.upsert', 'messages.update']) {
        sock?.ev.removeAllListeners(event);
      }
      await sock?.end(undefined);
    } catch {
      // already closed
    }
    try {
      auth?.close();
    } catch {
      // already closed
    }
    if (auth && !paired) await deleteSession(this.authDir, this.accountId, SESSION_PREFIX).catch(() => {});
  }
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms); }),
  ]).finally(() => clearTimeout(timer));
}
