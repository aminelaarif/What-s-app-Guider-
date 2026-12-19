// The Baileys client's connection flow, with a fake socket in place of the
// real WhatsApp connection (no network, no phone).
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pino from 'pino';
import { createBaileysProvider } from '../../src/providers/baileys/BaileysProvider.js';

const ACCOUNT = '11111111-2222-3333-4444-555555555555';
const boom = (statusCode) => ({ error: Object.assign(new Error(`closed ${statusCode}`), { output: { statusCode } }), date: new Date() });
const tick = () => new Promise((r) => setTimeout(r, 10));

function setup({ paired = false, maxQrRefreshes = 2 } = {}) {
  const sockets = [];
  const sent = [];
  const creds = paired ? { me: { id: '21671000000:3@s.whatsapp.net' } } : {};
  const authDir = path.join(os.tmpdir(), `baileys-test-${Math.random().toString(16).slice(2)}`);
  const deps = {
    fetchLatestBaileysVersion: async () => ({ version: [2, 3000, 1] }),
    useSqliteAuthState: async () => ({
      state: { creds, keys: { get: async () => ({}), set: async () => {} } },
      saveCreds: async () => {},
      close: () => {},
    }),
    makeWASocket: () => {
      const sock = {
        ev: new EventEmitter(),
        user: { id: '21671000000:3@s.whatsapp.net', name: 'Padel Club' },
        status: 'connecting',
        getStatus() { return this.status; },
        async end() { this.status = 'closed'; },
        async logout() { this.loggedOut = true; },
        async sendMessage(jid, content) { sent.push({ jid, content }); return { key: { id: `SENT${sent.length}`, fromMe: true, remoteJid: jid } }; },
      };
      sockets.push(sock);
      return sock;
    },
    downloadMediaMessage: async () => Buffer.from('fake image'),
  };
  const events = [];
  const messages = [];
  const acks = [];
  const provider = createBaileysProvider({
    authDir, mediaDir: path.join(authDir, 'media'), maxMediaBytes: 1024 * 1024, maxQrRefreshes, logger: pino({ level: 'silent' }), deps,
  });
  const client = provider.createClient(ACCOUNT, {
    onEvent: (e) => events.push(e),
    onMessage: async (m) => messages.push(m),
    onAck: (a) => acks.push(a),
  });
  const last = () => sockets[sockets.length - 1];
  const emit = async (event, data) => { last().ev.emit(event, data); await tick(); };
  return { provider, client, sockets, sent, events, messages, acks, last, emit, authDir, creds };
}

const statuses = (events) => events.map((e) => e.status);

describe('BaileysProvider', () => {
  let t;
  beforeEach(() => { t = null; });

  it('uses its own session folder prefix', () => {
    t = setup();
    assert.equal(t.provider.name, 'baileys');
    assert.equal(t.provider.sessionPrefix, 'baileys');
  });

  it('QR → scan → restart required → connected', async () => {
    t = setup();
    await t.client.start();
    await t.emit('connection.update', { qr: 'QR-1' });
    assert.deepEqual(statuses(t.events), ['INITIALIZING', 'QR_PENDING']);
    assert.equal(t.events[1].qr, 'QR-1');

    // Scanning: WhatsApp closes the first connection and wants a fresh one.
    t.creds.me = { id: '21671000000:3@s.whatsapp.net' };
    await t.emit('connection.update', { connection: 'close', lastDisconnect: boom(515) });
    assert.equal(t.sockets.length, 2);
    t.last().status = 'open';
    await t.emit('connection.update', { connection: 'open' });

    assert.deepEqual(statuses(t.events), ['INITIALIZING', 'QR_PENDING', 'AUTHENTICATING', 'CONNECTED']);
    const { details } = t.events.at(-1);
    assert.equal(details.waId, '21671000000@c.us');
    assert.equal(details.phoneNumber, '+21671000000');
    assert.equal(details.displayName, 'Padel Club');
    assert.match(details.wwebjsVersion, /^baileys /);
    assert.equal(await t.client.healthCheck(), true);
  });

  it('stops after too many unscanned QR codes and deletes the unlinked login', async () => {
    t = setup({ maxQrRefreshes: 2 });
    await t.client.start();
    await t.emit('connection.update', { qr: 'A' });
    await t.emit('connection.update', { qr: 'B' });
    await t.emit('connection.update', { qr: 'C' });
    assert.deepEqual(statuses(t.events), ['INITIALIZING', 'QR_PENDING', 'QR_PENDING', 'QR_EXPIRED']);
    await assert.rejects(fs.access(path.join(t.authDir, `baileys-${ACCOUNT}`)));
  });

  it('a network drop is reported as an unexpected disconnect (SessionManager reconnects)', async () => {
    t = setup({ paired: true });
    await t.client.start();
    await t.emit('connection.update', { connection: 'open' });
    await t.emit('connection.update', { connection: 'close', lastDisconnect: boom(408) });
    assert.deepEqual(t.events.at(-1), { status: 'DISCONNECTED', reason: 'CONNECTION_CLOSED_408' });
    // A paired login is kept for the reconnect.
    await fs.access(path.join(t.authDir, `baileys-${ACCOUNT}`));
  });

  it('unlinked from the phone → LOGGED_OUT and the login is deleted', async () => {
    t = setup({ paired: true });
    await t.client.start();
    await t.emit('connection.update', { connection: 'open' });
    await t.emit('connection.update', { connection: 'close', lastDisconnect: boom(401) });
    assert.deepEqual(t.events.at(-1), { status: 'LOGGED_OUT', reason: 'UNLINKED_FROM_PHONE' });
    await assert.rejects(fs.access(path.join(t.authDir, `baileys-${ACCOUNT}`)));
  });

  it('saved login rejected before connecting → AUTH_FAILED', async () => {
    t = setup({ paired: true });
    await t.client.start();
    await t.emit('connection.update', { connection: 'close', lastDisconnect: boom(401) });
    assert.deepEqual(t.events.at(-1), { status: 'AUTH_FAILED', reason: 'SESSION_REJECTED' });
  });

  it('another program took over the login → FAILED, no reconnect loop', async () => {
    t = setup({ paired: true });
    await t.client.start();
    await t.emit('connection.update', { connection: 'open' });
    await t.emit('connection.update', { connection: 'close', lastDisconnect: boom(440) });
    assert.deepEqual(t.events.at(-1), { status: 'FAILED', reason: 'CONNECTION_REPLACED' });
  });

  it('forwards messages, downloads media, skips its own sends, and reports ticks', async () => {
    t = setup({ paired: true });
    await t.client.start();
    t.last().status = 'open';
    await t.emit('connection.update', { connection: 'open' });

    const now = Math.floor(Date.now() / 1000);
    await t.emit('messages.upsert', {
      type: 'notify',
      messages: [
        { key: { remoteJid: '21655123456@s.whatsapp.net', id: 'IN1' }, message: { conversation: 'Aslema' }, messageTimestamp: now, pushName: 'Sami' },
        { key: { remoteJid: '21655123456@s.whatsapp.net', id: 'IN2' }, message: { imageMessage: { mimetype: 'image/jpeg' } }, messageTimestamp: now },
        { key: { remoteJid: '1203@g.us', id: 'G1' }, message: { conversation: 'group' }, messageTimestamp: now },
      ],
    });
    assert.deepEqual(t.messages.map((m) => m.providerMessageId), ['IN1', 'IN2']);
    assert.equal(t.messages[1].media.downloadStatus, 'stored');
    assert.match(t.messages[1].media.storageKey, new RegExp(`^${ACCOUNT}/`));

    const result = await t.client.sendText('21655123456@c.us', 'pong ✅');
    assert.deepEqual(result, { providerMessageId: 'SENT1', ack: 1 });
    assert.deepEqual(t.sent[0], { jid: '21655123456@s.whatsapp.net', content: { text: 'pong ✅' } });

    // WhatsApp echoing our own send back must not be stored a second time.
    await t.emit('messages.upsert', { type: 'append', messages: [{ key: { remoteJid: '21655123456@s.whatsapp.net', id: 'SENT1', fromMe: true }, message: { conversation: 'pong ✅' }, messageTimestamp: now }] });
    assert.equal(t.messages.length, 2);

    // Old messages re-delivered after a reconnect are not forwarded.
    await t.emit('messages.upsert', { type: 'append', messages: [{ key: { remoteJid: '21655123456@s.whatsapp.net', id: 'OLD' }, message: { conversation: 'old' }, messageTimestamp: now - 3 * 24 * 3600 }] });
    assert.equal(t.messages.length, 2);

    await t.emit('messages.update', [{ key: { id: 'SENT1', fromMe: true }, update: { status: 3 } }, { key: { id: 'IN1', fromMe: false }, update: { status: 4 } }]);
    assert.deepEqual(t.acks, [{ providerMessageId: 'SENT1', ack: 2 }]); // 3 (delivered) → our 2
  });

  it('stop keeps the login, logout unlinks and deletes it', async () => {
    t = setup({ paired: true });
    await t.client.start();
    await t.emit('connection.update', { connection: 'open' });
    await t.client.stop();
    assert.deepEqual(t.events.at(-1), { status: 'DISCONNECTED', reason: 'STOPPED' });
    await fs.access(path.join(t.authDir, `baileys-${ACCOUNT}`));

    await t.client.start();
    await t.emit('connection.update', { connection: 'open' });
    await t.client.logout();
    assert.equal(t.last().loggedOut, true);
    assert.deepEqual(t.events.at(-1), { status: 'DISCONNECTED', reason: 'LOGGED_OUT_BY_USER' });
    await assert.rejects(fs.access(path.join(t.authDir, `baileys-${ACCOUNT}`)));
  });

  it('refuses to send when not connected', async () => {
    t = setup();
    await assert.rejects(t.client.sendText('21655123456@c.us', 'hi'), { code: 'NOT_CONNECTED' });
  });
});
