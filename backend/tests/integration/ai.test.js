// AI message analysis in n8n: AI settings per WhatsApp number, what n8n gets
// in the webhook, and what the backend does with n8n's decision (stores it,
// checks it, saves the language, shows it in the dashboard).
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { registerUser, setupTestApp } from '../helpers/testApp.js';
import { connectedAccount, customer, deliveredPayload, gatewayMessage, inboundService, inboxBase } from '../helpers/whatsapp.js';
import { env } from '../../src/config/env.js';
import { issueContextToken } from '../../src/lib/contextToken.js';

// A stand-in for n8n's "ai-test" webhook: records the payload, answers what the test sets.
const fakeN8n = { calls: [], answer: { ok: true, status: 200, body: { source: 'ai', intent: 'question' } } };
let t;
let inbound;
before(async () => {
  t = await setupTestApp({
    automation: {
      callN8nFn: async (target, payload) => {
        fakeN8n.calls.push({ target, payload });
        return fakeN8n.answer;
      },
    },
  });
  inbound = inboundService(t);
});
after(async () => { await t.close(); });
beforeEach(async () => {
  await t.reset();
  fakeN8n.calls = [];
  fakeN8n.answer = { ok: true, status: 200, body: { source: 'ai', intent: 'question' } };
});

const aiUrl = (u, path = '', accountId) => `/api/v1/businesses/${u.businessId}/ai-settings${path}${accountId ? `?accountId=${accountId}` : ''}`;
const faqs = (u) => `/api/v1/businesses/${u.businessId}/faqs`;
const rules = (u) => `/api/v1/businesses/${u.businessId}/keyword-rules`;
const post = (u, url, body = {}) => u.agent.post(url).set('X-CSRF-Token', u.csrf).send(body);
const put = (u, url, body) => u.agent.put(url).set('X-CSRF-Token', u.csrf).send(body);
const tokenFor = (r) => issueContextToken(env.CONTEXT_TOKEN_SECRET, {
  businessId: r.businessId, conversationId: r.conversation.id, customerId: r.customer.id, eventId: r.event?.id ?? null,
});
const internal = (method, path, token) => request(t.internalApp)[method](`/internal/v1${path}`)
  .set('Authorization', `Bearer ${env.N8N_INTERNAL_API_KEY}`).set('X-Context-Token', token);

const SETTINGS = {
  enabled: true,
  businessDescription: 'Padel club in Sousse, 6 courts.',
  instructions: 'Never confirm a booking.',
  minConfidence: 0.7,
  handoffWhenUnsure: true,
  extractFields: ['date', 'time', 'party_size'],
};
const ANALYSIS = {
  source: 'ai', language: 'fr', language_source: 'detected', intent: 'booking_request',
  wants_human: false, entities: { date: '2026-12-24', time: '18:00', party_size: 4 },
  sentiment: 'neutral', urgent: false, summary: 'Wants a court for 4 on Dec 24 at 18:00',
  actions: ['faq'], model: 'gemini-flash-lite', latency_ms: 812,
};

// One business (fr default; fr, en, ar-TN) with two connected numbers.
async function setup() {
  const gw = await t.startFakeGateway();
  const a = await connectedAccount(t, gw, { phone: '21698000001' });
  const b = await connectedAccount(t, gw, { phone: '21698000002', owner: a.owner });
  await t.prisma.businesses.update({
    where: { id: a.owner.businessId },
    data: { name: 'Padel Club', default_language: 'fr', enabled_languages: ['fr', 'en', 'ar-TN'] },
  });
  const write = (accountId, body, who = customer(1, 'Sami')) => inbound.storeIncoming(gatewayMessage(accountId, { customer: who, body }));
  return { gw, owner: a.owner, numberA: a.id, numberB: b.id, write };
}

describe('AI settings per WhatsApp number', () => {
  it('shared by default; a number can have its own; agents read only', async () => {
    const { owner, numberA, numberB } = await setup();
    const first = await owner.agent.get(aiUrl(owner));
    assert.equal(first.status, 200);
    assert.deepEqual(first.body.settings, {
      enabled: true, businessDescription: '', instructions: '', minConfidence: 0.6, handoffWhenUnsure: false,
      extractFields: ['date', 'time', 'party_size', 'customer_name', 'product_or_service'],
    });
    assert.equal(first.body.numbers.length, 2);

    const saved = await put(owner, aiUrl(owner), SETTINGS);
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.deepEqual(saved.body.settings, SETTINGS);
    assert.ok(await t.prisma.audit_logs.findFirst({ where: { business_id: owner.businessId, action: 'ai.settings_updated' } }));

    // Number B: its own copy, then switched off.
    const own = await post(owner, aiUrl(owner, '/own', numberB));
    assert.equal(own.status, 201);
    assert.deepEqual(own.body.scope, { accountId: numberB, usesShared: false, hasOwn: true });
    assert.equal(own.body.settings.businessDescription, SETTINGS.businessDescription, 'starts as a copy');
    await put(owner, aiUrl(owner, '', numberB), { ...SETTINGS, enabled: false });
    const all = (await owner.agent.get(aiUrl(owner))).body;
    assert.deepEqual(all.numbers.map((n) => [n.accountId, n.usesShared, n.enabled]).sort(), [[numberA, true, true], [numberB, false, false]].sort());
    assert.equal((await owner.agent.get(aiUrl(owner, '', numberA))).body.scope.usesShared, true);

    const back = await owner.agent.delete(aiUrl(owner, '/own', numberB)).set('X-CSRF-Token', owner.csrf);
    assert.equal(back.body.settings.enabled, true, 'follows the shared settings again');

    const agentUser = await registerUser(t.app);
    await t.prisma.business_members.create({ data: { business_id: owner.businessId, user_id: agentUser.body.user.id, role: 'agent' } });
    const asAgent = { ...agentUser, businessId: owner.businessId };
    assert.equal((await asAgent.agent.get(aiUrl(asAgent))).status, 200);
    assert.equal((await put(asAgent, aiUrl(asAgent), SETTINGS)).status, 403);
    // Another business's number is not found.
    assert.equal((await agentUser.agent.get(aiUrl(agentUser, '', numberA))).status, 404);
  });

  it('validates the settings', async () => {
    const { owner } = await setup();
    const status = async (body) => (await put(owner, aiUrl(owner), { ...SETTINGS, ...body })).status;
    assert.equal(await status({ minConfidence: 0.1 }), 422);
    assert.equal(await status({ minConfidence: 1 }), 422);
    assert.equal(await status({ extractFields: ['password'] }), 422);
    assert.equal(await status({ instructions: 'x'.repeat(2001) }), 422);
    assert.equal(await status({ extra: true }), 422);
  });
});

describe('what n8n gets in the webhook', () => {
  it('the AI settings of the number, and the last messages without names or phone numbers', async () => {
    const { owner, numberA, numberB, write } = await setup();
    await put(owner, aiUrl(owner), SETTINGS);
    await post(owner, aiUrl(owner, '/own', numberB));
    await put(owner, aiUrl(owner, '', numberB), { ...SETTINGS, enabled: false, businessDescription: 'Shop' });

    const r1 = await write(numberA, 'Bonjour');
    await internal('post', '/messages/send', tokenFor(r1)).set('Idempotency-Key', `${r1.event.id}:welcome`)
      .send({ type: 'text', text: 'Bienvenue !', automation_source: 'welcome' });
    const r2 = await write(numberA, 'Un terrain pour 4 demain à 18h ?');
    const onA = await deliveredPayload(r2.event);
    assert.equal(onA.settings.ai.enabled, true);
    assert.equal(onA.settings.ai.business_description, SETTINGS.businessDescription);
    assert.equal(onA.settings.ai.min_confidence, 0.7);
    assert.deepEqual(onA.settings.ai.extract_fields, ['date', 'time', 'party_size']);
    assert.deepEqual(onA.recent_messages.map((m) => [m.from, m.text]), [['customer', 'Bonjour'], ['bot', 'Bienvenue !']]);
    assert.doesNotMatch(JSON.stringify(onA.recent_messages), /Sami|21655/);
    assert.deepEqual(onA.settings.languages.enabled, ['fr', 'en', 'ar-TN']);
    assert.match(onA.settings.languages.confirmations.fr, /français/);

    const onB = await deliveredPayload((await write(numberB, 'Salut', customer(2, 'Lina'))).event);
    assert.equal(onB.settings.ai.enabled, false);
    assert.equal(onB.settings.ai.business_description, 'Shop');
    assert.equal(onB.settings.ai.uses_shared_settings, false);
  });
});

describe('n8n reports its decision (POST /internal/v1/ai/analysis)', () => {
  it('stores it once, saves a guessed language only if none is saved, shows it in the inbox', async () => {
    const { owner, numberA, write } = await setup();
    const faq = (await post(owner, faqs(owner), { keywords: ['prix'], translations: [{ language: 'fr', question: 'Prix ?', answer: '40 DT' }] })).body;
    const r = await write(numberA, 'Un terrain pour 4 le 24 à 18h, combien ?');
    const report = (body, token = tokenFor(r)) => internal('post', '/ai/analysis', token).send(body);

    const res = await report({ ...ANALYSIS, match: { kind: 'faq', id: faq.id, confidence: 0.91 } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.deepEqual([res.body.duplicate, res.body.match_accepted, res.body.language_saved], [false, true, true]);
    const row = await t.prisma.message_analyses.findFirst({ where: { webhook_event_id: r.event.id } });
    assert.equal(row.whatsapp_account_id, numberA);
    assert.equal(row.message_id, r.message.id);
    assert.equal(row.match_id, faq.id);
    assert.equal(Number(row.confidence), 0.91);
    assert.deepEqual(row.entities, { date: '2026-12-24', time: '18:00', party_size: 4 });
    assert.deepEqual(row.actions, ['faq']);
    assert.equal((await t.prisma.customers.findFirst({ where: { id: r.customer.id } })).language, 'fr');

    // n8n retried: the first report stays.
    const again = await report({ ...ANALYSIS, intent: 'other' });
    assert.equal(again.status, 200);
    assert.equal(again.body.duplicate, true);
    assert.equal(await t.prisma.message_analyses.count(), 1);

    // Inbox chip and thread panel.
    const list = await owner.agent.get(inboxBase(owner));
    assert.deepEqual(list.body.items[0].ai, { intent: 'booking_request', urgent: false });
    const panel = await owner.agent.get(`${inboxBase(owner)}/${r.conversation.id}/analysis`);
    assert.equal(panel.status, 200);
    assert.equal(panel.body.items[0].intent, 'booking_request');
    assert.deepEqual(panel.body.items[0].match, { kind: 'faq', id: faq.id, confidence: 0.91 });
    assert.equal(panel.body.items[0].source, 'ai');

    // A guess never overwrites a saved language; a request does.
    const r2 = await write(numberA, 'hello there');
    assert.equal((await report({ ...ANALYSIS, language: 'en', language_source: 'detected' }, tokenFor(r2))).body.language_saved, false);
    assert.equal((await t.prisma.customers.findFirst({ where: { id: r.customer.id } })).language, 'fr');
    const r3 = await write(numberA, 'english please');
    assert.equal((await report({ ...ANALYSIS, language: 'en', language_source: 'request', intent: 'language_change' }, tokenFor(r3))).body.language_saved, true);
    assert.equal((await t.prisma.customers.findFirst({ where: { id: r.customer.id } })).language, 'en');
  });

  it('drops a FAQ or rule that does not answer on this number; refuses unknown languages and bad values', async () => {
    const { owner, numberA, numberB, write } = await setup();
    const onlyB = (await post(owner, rules(owner), { name: 'Parking B', accountId: numberB, keywords: ['parking'], replies: [{ language: 'fr', body: 'Gratuit.' }] })).body;
    const r = await write(numberA, 'parking ?');
    const report = (body) => internal('post', '/ai/analysis', tokenFor(r)).send({ ...ANALYSIS, ...body });

    assert.equal((await report({ language: 'de' })).status, 422);
    assert.equal((await report({ language: 'ar' })).body.error.code, 'LANGUAGE_NOT_ENABLED', 'ar is not enabled for this business');
    assert.equal((await report({ intent: 'spam' })).status, 422);
    assert.equal((await report({ entities: { password: 'x' } })).status, 422);
    assert.equal((await report({ source: 'gpt' })).status, 422);

    const res = await report({ match: { kind: 'keyword', id: onlyB.id, confidence: 0.99 } });
    assert.equal(res.status, 201);
    assert.equal(res.body.match_accepted, false);
    const row = await t.prisma.message_analyses.findFirst({ where: { webhook_event_id: r.event.id } });
    assert.equal(row.match_id, null);
  });

  it('a handoff for a rule of another number is refused', async () => {
    const { owner, numberA, numberB, write } = await setup();
    const onlyB = (await post(owner, rules(owner), { name: 'Agent', accountId: numberB, keywords: ['agent'], actionType: 'handoff', replies: [] })).body;
    const r = await write(numberA, 'agent');
    const res = await internal('post', '/conversation/handoff', tokenFor(r)).set('Idempotency-Key', `${r.event.id}:handoff`)
      .send({ reason: 'keyword:Agent', rule_id: onlyB.id, language: 'fr' });
    assert.equal(res.status, 422);
    assert.equal(res.body.error.code, 'AUTOMATION_REF_NOT_ON_NUMBER');
    assert.equal((await t.prisma.conversations.findFirst({ where: { id: r.conversation.id } })).handling_mode, 'bot');
  });

  it('AI usage per number for the last 24 hours (owners and admins)', async () => {
    const { owner, numberA, numberB, write } = await setup();
    const report = async (accountId, body, who) => {
      const r = await write(accountId, 'hi', who);
      return internal('post', '/ai/analysis', tokenFor(r)).send({ ...ANALYSIS, ...body });
    };
    await report(numberA, {}, customer(1));
    await report(numberA, { source: 'fallback', error: 'HTTP_429 rate limited' }, customer(2));
    await report(numberB, { source: 'rules' }, customer(3));
    const usage = await owner.agent.get(`/api/v1/businesses/${owner.businessId}/automation/ai-usage`);
    assert.equal(usage.status, 200);
    assert.deepEqual(usage.body.last24h, { ai: 1, fallback: 1, rules: 1, errors: 1, rateLimited: 1 });
    assert.equal(usage.body.lastError.error, 'HTTP_429 rate limited');
    const onB = await owner.agent.get(`/api/v1/businesses/${owner.businessId}/automation/ai-usage?accountId=${numberB}`);
    assert.deepEqual(onB.body.last24h, { ai: 0, fallback: 0, rules: 1, errors: 0, rateLimited: 0 });
    assert.equal(onB.body.lastError, null);
  });
});

describe('"Test a message" runs n8n in dry-run', () => {
  it('sends n8n the number settings and returns its answer; n8n down → 502', async () => {
    const { owner, numberA } = await setup();
    const own = (await post(owner, faqs(owner), { accountId: numberA, keywords: ['prix'], translations: [{ language: 'fr', question: 'Prix ?', answer: '40 DT chez {{business_name}}' }] })).body;
    const url = `/api/v1/businesses/${owner.businessId}/automation/test-match`;

    const onA = await post(owner, url, { text: 'combien le terrain ?', accountId: numberA, language: 'fr' });
    assert.equal(onA.status, 200, JSON.stringify(onA.body));
    assert.deepEqual(onA.body, { accountId: numberA, source: 'ai', intent: 'question' });
    const { target, payload } = fakeN8n.calls[0];
    assert.equal(target, 'n8n.ai-test');
    assert.equal(payload.dry_run, true);
    assert.equal(payload.message.text, 'combien le terrain ?');
    assert.equal(payload.customer.language, 'fr');
    assert.equal(payload.whatsapp_account.id, numberA);
    assert.deepEqual(payload.settings.faqs.map((f) => [f.id, f.texts.fr.answer]), [[own.id, '40 DT chez Padel Club']]);

    // "All numbers": only the items for every number.
    await post(owner, url, { text: 'prix' });
    assert.deepEqual(fakeN8n.calls[1].payload.settings.faqs, []);
    assert.equal(fakeN8n.calls[1].payload.whatsapp_account, null);

    fakeN8n.answer = { ok: false, status: null, error: 'ECONNREFUSED' };
    const down = await post(owner, url, { text: 'prix' });
    assert.equal(down.status, 502);
    assert.equal(down.body.error.code, 'N8N_TEST_FAILED');
    assert.equal(await t.prisma.message_analyses.count(), 0, 'a test stores nothing');
  });
});
