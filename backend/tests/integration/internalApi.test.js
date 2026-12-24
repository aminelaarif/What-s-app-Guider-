// M7: the internal API n8n calls (port 3001). API key + context token,
// tenant scope from the token only, idempotent sends, guards and limits.
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { setupTestApp, waitFor } from '../helpers/testApp.js';
import { connectedAccount, customer, gatewayMessage, inboundService } from '../helpers/whatsapp.js';
import { env } from '../../src/config/env.js';
import { issueContextToken } from '../../src/lib/contextToken.js';

let t;
let inbound;
before(async () => { t = await setupTestApp(); inbound = inboundService(t); });
after(async () => { await t.close(); });
beforeEach(async () => { await t.reset(); });

const KEY = () => env.N8N_INTERNAL_API_KEY;
function tokenFor(r, overrides = {}, options) {
  return issueContextToken(env.CONTEXT_TOKEN_SECRET, {
    businessId: r.businessId, conversationId: r.conversation.id, customerId: r.customer.id, eventId: r.event?.id ?? null, ...overrides,
  }, options);
}
const api = () => request(t.internalApp);
function send(token, { key = 'evt-123456:test', text = 'pong ✅', apiKey = KEY() } = {}) {
  const req = api().post('/internal/v1/messages/send').set('Authorization', `Bearer ${apiKey}`).set('X-Context-Token', token);
  if (key) req.set('Idempotency-Key', key);
  return req.send({ type: 'text', text, automation_source: 'test' });
}

// A connected number and one customer message (with its event).
async function setup({ phone = '21698000000', who = customer(1, 'Sami'), gw: existingGw } = {}) {
  const gw = existingGw ?? (await t.startFakeGateway());
  const { owner, id } = await connectedAccount(t, gw, { phone });
  const r = await inbound.storeIncoming(gatewayMessage(id, { customer: who, body: '#ping' }));
  return { gw, owner, accountId: id, r, token: tokenFor(r) };
}

describe('internal API: authentication', () => {
  it('health is open; everything else needs the key and a valid token', async () => {
    const { r, token } = await setup();
    assert.equal((await api().get('/internal/v1/health')).status, 200);
    // The internal routes don't exist on the public app.
    assert.equal((await request(t.app).get('/internal/v1/health')).status, 404);
    assert.equal((await request(t.app).get('/internal/v1/context').set('Authorization', `Bearer ${KEY()}`).set('X-Context-Token', token)).status, 404);

    const ctx = (headers) => {
      const req = api().get('/internal/v1/context');
      for (const [k, v] of Object.entries(headers)) req.set(k, v);
      return req;
    };
    assert.equal((await ctx({ 'X-Context-Token': token })).body.error.code, 'INVALID_API_KEY');
    assert.equal((await ctx({ Authorization: 'Bearer wrong', 'X-Context-Token': token })).status, 401);
    assert.equal((await ctx({ Authorization: KEY(), 'X-Context-Token': token })).status, 401, 'needs the Bearer prefix');
    assert.equal((await ctx({ Authorization: `Bearer ${KEY()}` })).body.error.code, 'INVALID_CONTEXT_TOKEN');

    const expired = tokenFor(r, {}, { now: Date.now() - 16 * 60_000 });
    assert.equal((await ctx({ Authorization: `Bearer ${KEY()}`, 'X-Context-Token': expired })).status, 401);
    const [h, p, s] = token.split('.');
    const otherPayload = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, 'base64url')), conv: 'x' })).toString('base64url');
    assert.equal((await ctx({ Authorization: `Bearer ${KEY()}`, 'X-Context-Token': `${h}.${otherPayload}.${s}` })).status, 401, 'tampered');
    const wrongSecret = issueContextToken('a-different-secret-a-different-secret', { businessId: r.businessId, conversationId: r.conversation.id });
    assert.equal((await ctx({ Authorization: `Bearer ${KEY()}`, 'X-Context-Token': wrongSecret })).status, 401, 'wrong secret');

    const ok = await ctx({ Authorization: `Bearer ${KEY()}`, 'X-Context-Token': token });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.conversation.id, r.conversation.id);
    assert.equal(ok.body.business.id, r.businessId);
    assert.equal(ok.body.customer.name, 'Sami');
    // The previous key still works during a rotation.
    assert.equal((await ctx({ Authorization: `Bearer ${env.N8N_INTERNAL_API_KEY_PREVIOUS}`, 'X-Context-Token': token })).status, 200);
  });

  it("a token for business A can't read or send in business B", async () => {
    const a = await setup({ phone: '21698000001' });
    const b = await setup({ phone: '21698000002', who: customer(2, 'Other'), gw: a.gw });
    // Business A's token, pointing at B's conversation.
    const mixed = tokenFor(a.r, { conversationId: b.r.conversation.id, eventId: null });
    const ctx = await api().get('/internal/v1/context').set('Authorization', `Bearer ${KEY()}`).set('X-Context-Token', mixed);
    assert.equal(ctx.status, 404);
    const res = await send(mixed, { key: 'cross-tenant-1' });
    assert.equal(res.status, 404);
    assert.equal((await t.prisma.messages.findMany({ where: { direction: 'outbound' } })).length, 0);
    assert.equal(a.gw.provider.sent.length, 0);
  });
});

describe('internal API: sending', () => {
  it('sends to the customer as Automation, once per Idempotency-Key', async () => {
    const { gw, r, token } = await setup();
    const first = await send(token);
    assert.equal(first.status, 202);
    assert.equal(first.body.duplicate, false);
    const again = await send(token);
    assert.equal(again.status, 200);
    assert.equal(again.body.duplicate, true);
    assert.equal(again.body.message_id, first.body.message_id);

    await waitFor(async () => (await t.prisma.messages.findFirst({ where: { id: first.body.message_id } })).status === 'read', { message: 'read', timeoutMs: 8000 });
    assert.deepEqual(gw.provider.sent.map((s) => [s.chatId, s.body]), [[r.customer.wa_id, 'pong ✅']]);
    const row = await t.prisma.messages.findFirst({ where: { id: first.body.message_id } });
    assert.equal(row.sender_type, 'automation');
    assert.equal(row.automation_source, 'test');
    assert.equal(row.webhook_event_id, r.event.id);
    assert.equal(row.idempotency_key, 'n8n:evt-123456:test');
  });

  it('refuses without an Idempotency-Key, with a bad body, in human mode, or when offline', async () => {
    const { gw, accountId, r, token } = await setup();
    const noKey = await send(token, { key: null });
    assert.equal(noKey.status, 400);
    assert.equal(noKey.body.error.code, 'IDEMPOTENCY_KEY_REQUIRED');

    const bad = await api().post('/internal/v1/messages/send').set('Authorization', `Bearer ${KEY()}`).set('X-Context-Token', token)
      .set('Idempotency-Key', 'evt-123456:bad').send({ type: 'text', text: 'x', automation_source: 'test', to: '+21612345678' });
    assert.equal(bad.status, 422, 'no extra fields such as a phone number');
    assert.equal((await send(token, { text: 'x'.repeat(4097), key: 'evt-123456:long' })).status, 422);

    await t.prisma.conversations.updateMany({ where: { id: r.conversation.id }, data: { handling_mode: 'human' } });
    const human = await send(token, { key: 'evt-123456:human' });
    assert.equal(human.status, 409);
    assert.equal(human.body.error.code, 'CONVERSATION_IN_HUMAN_MODE');
    await t.prisma.conversations.updateMany({ where: { id: r.conversation.id }, data: { handling_mode: 'bot' } });

    await gw.provider.simulateUnlink(accountId);
    await waitFor(async () => (await t.prisma.whatsapp_sessions.findFirst({ where: { whatsapp_account_id: accountId } })).status === 'LOGGED_OUT', { message: 'logged out' });
    const offline = await send(token, { key: 'evt-123456:offline' });
    assert.equal(offline.status, 503);
    assert.equal(offline.body.error.code, 'WHATSAPP_NOT_CONNECTED');
    assert.equal(offline.headers['retry-after'], '60');
    assert.equal((await t.prisma.messages.findMany({ where: { direction: 'outbound' } })).length, 0, 'nothing stored');
  });

  it('automatic replies per minute in one conversation: the spam limit + 2 (12 by default), 5 when it is off', async () => {
    const { token, r } = await setup();
    const statuses = [];
    for (let i = 0; i < 13; i += 1) statuses.push((await send(token, { key: `evt-123456:step${i}` })).status);
    assert.deepEqual(statuses, [...Array(12).fill(202), 429]);

    await t.redis.flushdb();
    await t.prisma.flood_settings.create({ data: { business_id: r.businessId, enabled: false } });
    const off = [];
    for (let i = 0; i < 6; i += 1) off.push((await send(token, { key: `evt-123456:off${i}` })).status);
    assert.deepEqual(off, [202, 202, 202, 202, 202, 429]);
  });
});

describe('internal API: errors and ack', () => {
  it('records workflow errors and acks against the token\'s event and business', async () => {
    const { r, token } = await setup();
    const auth = (req) => req.set('Authorization', `Bearer ${KEY()}`).set('X-Context-Token', token);
    const err = await auth(api().post('/internal/v1/automation/errors')).send({
      event_id: r.event.id, workflow_name: '80 Act', node_name: 'HTTP: send', error_code: 'HTTP_500',
      message: 'Request failed with status code 500', details: { attempts: 3 },
    });
    assert.equal(err.status, 201);
    const row = await t.prisma.automation_errors.findFirst({ where: { id: err.body.id } });
    assert.equal(row.business_id, r.businessId);
    assert.equal(row.source, 'n8n');
    assert.equal(row.webhook_event_id, r.event.id);
    assert.equal(row.conversation_id, r.conversation.id);
    assert.deepEqual(row.details, { attempts: 3 });
    assert.equal((await auth(api().post('/internal/v1/automation/errors')).send({ message: 'no code' })).status, 422);

    const ack = await auth(api().post('/internal/v1/automation/ack')).send({ event_id: r.event.id, result: 'test' });
    assert.equal(ack.status, 200);
    const event = await t.prisma.webhook_events.findFirst({ where: { id: r.event.id } });
    assert.ok(event.processed_at);
    assert.equal(event.result, 'test');
  });

  it("n8n's error workflow can log without a token, but not without the key", async () => {
    const body = { workflow_name: '00-incoming-message-handler', node_name: 'Code', message: 'boom', workflow_execution_id: '42' };
    assert.equal((await api().post('/internal/v1/automation/workflow-errors').send(body)).status, 401);
    const ok = await api().post('/internal/v1/automation/workflow-errors').set('Authorization', `Bearer ${KEY()}`).send(body);
    assert.equal(ok.status, 202);
  });
});
