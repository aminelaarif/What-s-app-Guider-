// M7: events to n8n (outbox), signed delivery, retries, dead events.
import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { setupTestApp, registerUser, waitFor } from '../helpers/testApp.js';
import { connectedAccount, gatewayMessage, inboundService, inboxBase } from '../helpers/whatsapp.js';
import { startFakeN8n } from '../helpers/fakeN8n.js';
import { env } from '../../src/config/env.js';
import { verifySignature } from '../../src/lib/hmac.js';
import { verifyContextToken } from '../../src/lib/contextToken.js';
import { createLogger } from '../../src/lib/logger.js';
import { startDeliveryWorker } from '../../src/modules/automation/delivery.worker.js';
import { createInboundService } from '../../src/modules/messaging/inbound.service.js';

let t;
let inbound;
let n8n;
let delivery;
before(async () => { t = await setupTestApp(); inbound = inboundService(t); });
after(async () => { await t.close(); });
beforeEach(async () => {
  await t.reset();
  n8n = await startFakeN8n();
});
afterEach(async () => {
  await delivery?.close();
  delivery = null;
  await n8n.close();
});

const logger = createLogger('test');
function startDelivery(options = {}) {
  delivery = startDeliveryWorker({
    queue: t.deliveryQueue, logger, baseUrl: n8n.url, retryDelaysMs: [30, 30, 30, 30, 30], timeoutMs: 300,
    sweepIntervalMs: 60_000, ...options,
  });
  return delivery;
}
const events = () => t.prisma.webhook_events.findMany({ orderBy: { created_at: 'asc' } });

async function setup() {
  const gw = await t.startFakeGateway();
  const { owner, id } = await connectedAccount(t, gw);
  return { gw, owner, accountId: id };
}

describe('events to n8n', () => {
  it('a customer message is delivered once, signed, with a scoped token', async () => {
    const { owner, accountId } = await setup();
    startDelivery();
    const r = await inbound.storeIncoming(gatewayMessage(accountId, { body: 'Aslema, 9adeh soum terrain?' }));
    await waitFor(async () => (await events())[0]?.status === 'delivered', { message: 'delivered' });

    assert.equal(n8n.requests.length, 1);
    const req = n8n.requests[0];
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/webhook/wa-incoming');
    assert.ok(verifySignature(env.N8N_WEBHOOK_SECRET, { timestamp: req.headers['x-timestamp'], signature: req.headers['x-signature'], rawBody: req.rawBody }));
    assert.equal(verifySignature('another-secret-another-secret-123', { timestamp: req.headers['x-timestamp'], signature: req.headers['x-signature'], rawBody: req.rawBody }), false);

    const body = JSON.parse(req.rawBody);
    const [event] = await events();
    assert.equal(req.headers['x-event-id'], event.id);
    assert.equal(body.event_id, event.id);
    assert.equal(body.event_type, 'message.received');
    assert.equal(body.schema_version, '2.0');
    assert.equal(body.business.id, owner.businessId);
    assert.equal(body.business.automation_enabled, true);
    assert.equal(body.conversation.id, r.conversation.id);
    assert.equal(body.conversation.handling_mode, 'bot');
    assert.equal(body.customer.phone_number, '+21655123456');
    assert.equal(body.customer.is_new, true);
    assert.equal(body.message.id, r.message.id);
    assert.equal(body.message.text, 'Aslema, 9adeh soum terrain?');
    assert.equal(body.whatsapp_account.id, accountId);
    // The backend doesn't analyse the text: n8n gets the raw message and the number's settings.
    for (const gone of ['text_normalized', 'detected_language', 'language_request', 'language_choice']) assert.equal(body.message[gone], undefined, gone);
    assert.equal(body.flags, undefined);
    assert.deepEqual(Object.keys(body.settings).sort(), ['ai', 'away', 'faqs', 'handoff', 'hours', 'keyword_rules', 'languages', 'menu', 'orders', 'welcome']);
    assert.deepEqual(body.recent_messages, []);
    // Settings are added at delivery: the stored payload doesn't keep them.
    assert.equal((await events())[0].payload.settings, undefined);
    // Nothing about sessions or other customers.
    assert.doesNotMatch(req.rawBody, /auth|session|storage/i);

    const claims = verifyContextToken(env.CONTEXT_TOKEN_SECRET, body.context_token);
    assert.equal(claims.bus, owner.businessId);
    assert.equal(claims.conv, r.conversation.id);
    assert.equal(claims.evt, event.id);
    assert.ok(claims.exp - claims.iat === 15 * 60);
    // The stored payload never keeps the token.
    assert.equal(event.payload.context_token, undefined);
    assert.equal(event.attempts, 1);
  });

  it('staff replies, phone replies and duplicates create no event', async () => {
    const { owner, accountId } = await setup();
    const first = gatewayMessage(accountId);
    const r = await inbound.storeIncoming(first);
    assert.equal(r.event.status, 'pending');
    assert.equal((await inbound.storeIncoming(first)).status, 'duplicate');
    await inbound.storeIncoming(gatewayMessage(accountId, { direction: 'outbound', senderType: 'phone', body: 'from the phone' }));
    const reply = await owner.agent.post(`${inboxBase(owner)}/${r.conversation.id}/messages`).set('X-CSRF-Token', owner.csrf).send({ body: 'from the dashboard' });
    assert.equal(reply.status, 201);
    assert.equal((await events()).length, 1);
  });

  it('n8n down → retried → delivered when it comes back', async () => {
    const { accountId } = await setup();
    n8n.status = 500;
    startDelivery({ retryDelaysMs: [100, 100, 100, 100, 100] });
    await inbound.storeIncoming(gatewayMessage(accountId));
    await waitFor(async () => (await events())[0]?.attempts >= 2, { message: 'second attempt' });
    const failed = (await events())[0];
    assert.ok(['failed', 'pending'].includes(failed.status));
    assert.equal(failed.last_response_code, 500);
    n8n.status = 200;
    await waitFor(async () => (await events())[0]?.status === 'delivered', { message: 'delivered' });
    const delivered = (await events())[0];
    assert.equal(delivered.last_response_code, 200);
    assert.equal(n8n.requests.at(-1).headers['x-event-id'], delivered.id, 'same event id on every try');
    assert.equal(await t.prisma.automation_errors.count(), 0);
  });

  it('404 (workflow not published) says how to fix it', async () => {
    const { accountId } = await setup();
    n8n.status = 404;
    startDelivery({ retryDelaysMs: [60_000] });
    await inbound.storeIncoming(gatewayMessage(accountId));
    await waitFor(async () => (await events())[0]?.last_response_code === 404, { message: 'first attempt' });
    assert.match((await events())[0].last_error, /^HTTP 404: .*not published.*import\.sh/);
  });

  it('a timeout counts as a failure; after the last retry the event is dead and an error is recorded', async () => {
    const { accountId } = await setup();
    n8n.status = 'hang';
    startDelivery({ retryDelaysMs: [20, 20, 20, 20, 20], timeoutMs: 100 });
    const r = await inbound.storeIncoming(gatewayMessage(accountId));
    await waitFor(async () => (await events())[0]?.status === 'dead', { message: 'dead', timeoutMs: 10_000 });
    const event = (await events())[0];
    assert.equal(event.attempts, 6, 'first try + 5 retries');
    assert.equal(event.last_error, 'timeout');
    const errors = await t.prisma.automation_errors.findMany();
    assert.equal(errors.length, 1);
    assert.equal(errors[0].source, 'api');
    assert.equal(errors[0].error_code, 'N8N_DELIVERY_FAILED');
    assert.equal(errors[0].webhook_event_id, event.id);
    assert.equal(errors[0].conversation_id, r.conversation.id);
  });

  it('automation off or a blocked customer: recorded as skipped, nothing sent', async () => {
    const { owner, accountId } = await setup();
    startDelivery();
    await t.prisma.businesses.updateMany({ where: { id: owner.businessId }, data: { automation_enabled: false } });
    const a = await inbound.storeIncoming(gatewayMessage(accountId));
    assert.equal(a.event.status, 'skipped');
    assert.equal(a.event.skip_reason, 'automation_off');

    await t.prisma.businesses.updateMany({ where: { id: owner.businessId }, data: { automation_enabled: true } });
    await t.prisma.customers.updateMany({ where: { id: a.customer.id }, data: { is_blocked: true } });
    const b = await inbound.storeIncoming(gatewayMessage(accountId));
    assert.equal(b.event.skip_reason, 'customer_blocked');

    await t.prisma.customers.updateMany({ where: { id: a.customer.id }, data: { is_blocked: false } });
    await t.prisma.conversations.updateMany({ where: { id: a.conversation.id }, data: { handling_mode: 'human' } });
    const c = await inbound.storeIncoming(gatewayMessage(accountId));
    assert.equal(c.event.skip_reason, 'human_mode');

    await delivery.sweep();
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(n8n.requests.length, 0);
  });

  it('the sweeper delivers events that were never queued (e.g. Redis lost them)', async () => {
    const { accountId } = await setup();
    const noQueue = createInboundService({ broker: t.broker, logger }); // like a lost job
    await noQueue.storeIncoming(gatewayMessage(accountId));
    startDelivery();
    assert.equal((await delivery.sweep()).queued, 1);
    await waitFor(async () => (await events())[0]?.status === 'delivered', { message: 'delivered' });
    assert.equal(n8n.requests.length, 1);
  });

  it('a delivered event that n8n never finishes is reported once', async () => {
    const { accountId } = await setup();
    startDelivery({ ackTimeoutMs: 0 });
    await inbound.storeIncoming(gatewayMessage(accountId));
    await waitFor(async () => (await events())[0]?.status === 'delivered', { message: 'delivered' });
    await delivery.sweep();
    await delivery.sweep();
    const errors = await t.prisma.automation_errors.findMany();
    assert.equal(errors.length, 1);
    assert.equal(errors[0].error_code, 'N8N_NOT_PROCESSED');
    assert.equal(errors[0].severity, 'warning');
  });
});

describe('automation status page', () => {
  it('owners see counts and errors; agents are refused; other businesses see nothing', async () => {
    const { owner, accountId } = await setup();
    n8n.status = 500;
    startDelivery({ retryDelaysMs: [10, 10, 10, 10, 10] });
    await inbound.storeIncoming(gatewayMessage(accountId));
    await waitFor(async () => (await events())[0]?.status === 'dead', { message: 'dead', timeoutMs: 10_000 });

    const res = await owner.agent.get(`/api/v1/businesses/${owner.businessId}/automation/status`);
    assert.equal(res.status, 200);
    assert.equal(typeof res.body.n8n.reachable, 'boolean');
    assert.equal(res.body.last24h.dead, 1);
    assert.equal(res.body.errors.length, 1);
    assert.equal(res.body.errors[0].errorCode, 'N8N_DELIVERY_FAILED');
    assert.equal(res.body.errors[0].customerName, 'Sami');

    const agentUser = await registerUser(t.app);
    await t.prisma.business_members.create({ data: { business_id: owner.businessId, user_id: agentUser.body.user.id, role: 'agent' } });
    assert.equal((await agentUser.agent.get(`/api/v1/businesses/${owner.businessId}/automation/status`)).status, 403);
    const own = await agentUser.agent.get(`/api/v1/businesses/${agentUser.businessId}/automation/status`);
    assert.equal(own.status, 200);
    assert.equal(own.body.errors.length, 0);
    assert.equal(own.body.last24h.dead, 0);
    assert.equal((await request(t.app).get(`/api/v1/businesses/${owner.businessId}/automation/status`)).status, 401);
  });
});
