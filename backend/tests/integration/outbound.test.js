// M6: replies from the dashboard, through the queue and the (fake) gateway.
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp, waitFor } from '../helpers/testApp.js';
import { connectedAccount, gatewayMessage, inboundService, inboxBase } from '../helpers/whatsapp.js';
import { ackToStatus } from '../../src/modules/messaging/messageEvents.js';

let t;
let inbound;
before(async () => { t = await setupTestApp(); inbound = inboundService(t); });
after(async () => { await t.close(); });
beforeEach(async () => { await t.reset(); });

const message = (id) => t.prisma.messages.findFirst({ where: { id } });
const waitForStatus = (id, status, timeoutMs = 8000) =>
  waitFor(async () => (await message(id))?.status === status, { message: `message ${status}`, timeoutMs });

async function setup(gwOptions) {
  const gw = await t.startFakeGateway(gwOptions);
  const { owner, id } = await connectedAccount(t, gw);
  const r = await inbound.storeIncoming(gatewayMessage(id));
  const url = `${inboxBase(owner)}/${r.conversation.id}`;
  const reply = (body, key) => {
    const req = owner.agent.post(`${url}/messages`).set('X-CSRF-Token', owner.csrf);
    if (key) req.set('Idempotency-Key', key);
    return req.send({ body });
  };
  return { gw, owner, accountId: id, conversationId: r.conversation.id, url, reply };
}

describe('sending a reply', () => {
  it('goes queued → sent → delivered → read, and reaches the customer', async () => {
    const { gw, reply, conversationId } = await setup();
    const res = await reply('Ahla bik');
    assert.equal(res.status, 201);
    // Usually "queued"; the fake gateway can be fast enough to have sent it already.
    assert.ok(['queued', 'sent', 'delivered'].includes(res.body.message.status));
    assert.equal(res.body.message.senderType, 'agent');
    const id = res.body.message.id;

    await waitForStatus(id, 'read');
    const row = await message(id);
    assert.match(row.provider_message_id, /^true_21655123456@c\.us_/);
    assert.deepEqual(gw.provider.sent.map((s) => [s.chatId, s.body]), [['21655123456@c.us', 'Ahla bik']]);
    const conv = await t.prisma.conversations.findFirst({ where: { id: conversationId } });
    assert.equal(conv.unread_count, 0, 'replying counts as reading');
    assert.equal(conv.last_message_preview, 'Ahla bik');
  });

  it('the same Idempotency-Key twice creates and sends one message', async () => {
    const { gw, reply } = await setup();
    const [a, b] = await Promise.all([reply('Once', 'key-123456789'), reply('Once', 'key-123456789')]);
    assert.deepEqual([a.status, b.status].sort(), [200, 201]);
    assert.equal(a.body.message.id, b.body.message.id);
    await waitForStatus(a.body.message.id, 'read');
    assert.equal(gw.provider.sent.length, 1);
    assert.equal((await t.prisma.messages.findMany({ where: { direction: 'outbound' } })).length, 1);
    const bad = await reply('x', 'bad key!');
    assert.equal(bad.status, 400);
  });

  it('refuses to send when WhatsApp is not connected', async () => {
    const { gw, reply, accountId } = await setup();
    await gw.provider.simulateUnlink(accountId);
    await waitFor(async () => (await t.prisma.whatsapp_sessions.findFirst({ where: { whatsapp_account_id: accountId } })).status === 'LOGGED_OUT', { message: 'logged out' });
    const res = await reply('Hello?');
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'WHATSAPP_NOT_CONNECTED');
    assert.equal((await t.prisma.messages.findMany({ where: { direction: 'outbound' } })).length, 0);
  });

  it('a failed send is marked failed and can be retried', async () => {
    const { gw, owner, reply, url } = await setup();
    gw.provider.behaviour.failSends = true;
    const res = await reply('Will fail first');
    const id = res.body.message.id;
    await waitForStatus(id, 'failed'); // after all retries (short waits in tests)
    const failed = await message(id);
    assert.equal(failed.error_code, 'SEND_FAILED');
    assert.equal(gw.provider.sent.length, 0);

    gw.provider.behaviour.failSends = false;
    const again = await owner.agent.post(`${url}/messages/${id}/retry`).set('X-CSRF-Token', owner.csrf).send({});
    assert.equal(again.status, 200);
    assert.equal(again.body.message.status, 'queued');
    await waitForStatus(id, 'read');
    assert.equal((await message(id)).error_code, null);
    const twice = await owner.agent.post(`${url}/messages/${id}/retry`).set('X-CSRF-Token', owner.csrf).send({});
    assert.equal(twice.status, 409, 'only failed replies can be retried');
  });

  it('keeps the order of quick replies on one number', async () => {
    const { gw, reply } = await setup();
    for (let i = 0; i < 8; i += 1) await reply(`#${i}`);
    await waitFor(() => gw.provider.sent.length === 8, { message: '8 sent', timeoutMs: 10_000 });
    assert.deepEqual(gw.provider.sent.map((s) => s.body), Array.from({ length: 8 }, (_, i) => `#${i}`));
    const gaps = gw.provider.sent.slice(1).map((s, i) => s.at - gw.provider.sent[i].at);
    assert.ok(gaps.every((g) => g >= 45), `sends are spaced out (${gaps.join(', ')} ms)`);
  });

  it('does not store our own send a second time as a phone reply', async () => {
    const { gw, reply, conversationId } = await setup();
    gw.provider.behaviour.echoOwnSends = true;
    const res = await reply('Echo test');
    await waitForStatus(res.body.message.id, 'read');
    await new Promise((r) => setTimeout(r, 300));
    const outbound = await t.prisma.messages.findMany({ where: { conversation_id: conversationId, direction: 'outbound' } });
    assert.equal(outbound.length, 1);
    assert.equal(outbound[0].sender_type, 'agent');
  });
});

describe('acks', () => {
  it('maps whatsapp-web.js ack levels', () => {
    assert.deepEqual([-1, 0, 1, 2, 3, 4, 9].map(ackToStatus), ['failed', 'sending', 'sent', 'delivered', 'read', 'played', null]);
  });

  it('never moves a status backwards', async () => {
    const { gw, reply, accountId } = await setup();
    gw.provider.behaviour.ackDelaysMs = { delivered: null, read: 50 };
    const res = await reply('Order');
    const id = res.body.message.id;
    await waitForStatus(id, 'read');
    const { provider_message_id: providerMessageId } = await message(id);
    // A late "delivered" ack arrives after "read".
    const { createEventHandler } = await import('../../src/modules/whatsapp/events.consumer.js');
    const handle = createEventHandler({ broker: t.broker, commandsQueue: null, logger: { warn() {}, info() {}, debug() {}, error() {} } });
    await handle({ eventType: 'message.ack', accountId, providerMessageId, ack: 2 });
    assert.equal((await message(id)).status, 'read');
    await handle({ eventType: 'message.ack', accountId, providerMessageId, ack: -1 });
    assert.equal((await message(id)).status, 'read', 'an error after read is ignored');
  });
});
