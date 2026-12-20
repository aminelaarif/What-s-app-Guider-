// M10: FAQs and keyword rules, per WhatsApp number and per language.
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { registerUser, setupTestApp } from '../helpers/testApp.js';
import { connectedAccount, customer, gatewayMessage, inboundService } from '../helpers/whatsapp.js';
import { env } from '../../src/config/env.js';
import { issueContextToken } from '../../src/lib/contextToken.js';

let t;
let inbound;
before(async () => { t = await setupTestApp(); inbound = inboundService(t); });
after(async () => { await t.close(); });
beforeEach(async () => { await t.reset(); });

const faqs = (u) => `/api/v1/businesses/${u.businessId}/faqs`;
const rules = (u) => `/api/v1/businesses/${u.businessId}/keyword-rules`;
const tokenFor = (r) => issueContextToken(env.CONTEXT_TOKEN_SECRET, {
  businessId: r.businessId, conversationId: r.conversation.id, customerId: r.customer.id, eventId: r.event?.id ?? null,
});
const internal = (method, path, token) => request(t.internalApp)[method](`/internal/v1${path}`)
  .set('Authorization', `Bearer ${env.N8N_INTERNAL_API_KEY}`).set('X-Context-Token', token);
const post = (u, url, body) => u.agent.post(url).set('X-CSRF-Token', u.csrf).send(body);

const PRICES = {
  keywords: ['prix', 'tarif', 'price', '9adeh', 'قداش', 'سوم'],
  translations: [
    { language: 'fr', question: 'Quels sont vos prix ?', answer: 'Bonjour {{customer_name}}, un terrain coûte 40 DT/heure chez {{business_name}}.' },
    { language: 'en', question: 'What are your prices?', answer: 'A court is 40 TND per hour.' },
    { language: 'ar-TN', question: 'قداش السوم؟', answer: 'التيران ب 40 دينار في الساعة.' },
  ],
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

describe('FAQs and keyword rules: dashboard API', () => {
  it('creates, lists, edits, switches off and deletes an FAQ', async () => {
    const { owner, numberA } = await setup();
    const created = await post(owner, faqs(owner), { ...PRICES, keywords: [...PRICES.keywords, 'PRIX!'] });
    assert.equal(created.status, 201);
    assert.equal(created.body.accountId, null, 'all numbers by default');
    assert.deepEqual(created.body.keywords, PRICES.keywords, 'duplicate after normalizing dropped');
    assert.equal(created.body.matchType, 'contains_any');
    assert.equal(created.body.translations.length, 3);
    assert.equal(created.body.hitCount, 0);
    assert.equal(created.body.keywordsNormalized, undefined, 'internal detail');

    const id = created.body.id;
    const list = await owner.agent.get(faqs(owner));
    assert.deepEqual(list.body.items.map((i) => i.id), [id]);

    const edited = await owner.agent.put(`${faqs(owner)}/${id}`).set('X-CSRF-Token', owner.csrf)
      .send({ ...PRICES, accountId: numberA, priority: 10, translations: [PRICES.translations[0]] });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.accountId, numberA);
    assert.equal(edited.body.priority, 10);
    assert.deepEqual(edited.body.translations.map((x) => x.language), ['fr']);

    const off = await owner.agent.patch(`${faqs(owner)}/${id}/enabled`).set('X-CSRF-Token', owner.csrf).send({ isEnabled: false });
    assert.equal(off.body.isEnabled, false);
    assert.ok(await t.prisma.audit_logs.findFirst({ where: { business_id: owner.businessId, action: 'faq.disabled' } }));

    assert.equal((await owner.agent.delete(`${faqs(owner)}/${id}`).set('X-CSRF-Token', owner.csrf)).status, 204);
    assert.equal((await owner.agent.get(`${faqs(owner)}/${id}`)).status, 404);
    assert.equal(await t.prisma.faq_translations.count(), 0, 'translations deleted with it');
  });

  it('validates the input', async () => {
    const { owner } = await setup();
    const status = async (body) => (await post(owner, faqs(owner), { ...PRICES, ...body })).status;
    assert.equal(await status({ keywords: [] }), 422);
    assert.equal(await status({ keywords: ['👍'] }), 422, 'only emoji');
    assert.equal(await status({ translations: [] }), 422);
    assert.equal(await status({ translations: [PRICES.translations[0], PRICES.translations[0]] }), 422);
    assert.equal(await status({ translations: [{ language: 'de', question: 'x', answer: 'y' }] }), 422);
    assert.equal(await status({ matchType: 'regex' }), 422, 'no regex (ReDoS)');
    assert.equal(await status({ priority: 101 }), 422);
    assert.equal(await status({ accountId: 'not-a-uuid' }), 422);
    assert.equal((await post(owner, rules(owner), { keywords: ['x'], replies: [{ language: 'fr', body: 'y' }] })).status, 422, 'rule needs a name');
    assert.equal((await post(owner, rules(owner), { name: 'X', keywords: ['x'], actionType: 'show_menu', replies: [{ language: 'fr', body: 'y' }] })).status, 422, 'menus come in M11');
    assert.equal((await post(owner, rules(owner), { name: 'X', keywords: ['x'], replies: [] })).status, 422, 'a text reply needs a text');
  });

  it('agents read, only owners and admins write; other businesses and their numbers are refused', async () => {
    const { owner, gw } = await setup();
    const { body: faq } = await post(owner, faqs(owner), PRICES);

    const agentUser = await registerUser(t.app);
    await t.prisma.business_members.create({ data: { business_id: owner.businessId, user_id: agentUser.body.user.id, role: 'agent' } });
    const asAgent = { ...agentUser, businessId: owner.businessId };
    assert.equal((await asAgent.agent.get(faqs(asAgent))).body.items.length, 1);
    assert.equal((await post(asAgent, faqs(asAgent), PRICES)).status, 403);
    assert.equal((await asAgent.agent.delete(`${faqs(asAgent)}/${faq.id}`).set('X-CSRF-Token', asAgent.csrf)).status, 403);
    assert.equal((await post(asAgent, `/api/v1/businesses/${owner.businessId}/automation/test-match`, { text: 'prix' })).status, 403);

    // Another business: its own empty list, can't touch ours, can't use our number.
    assert.equal((await agentUser.agent.get(faqs(agentUser))).body.items.length, 0);
    assert.equal((await agentUser.agent.get(`${faqs(agentUser)}/${faq.id}`)).status, 404);
    const { id: foreign } = await connectedAccount(t, gw, { phone: '21698000009', owner: agentUser });
    assert.equal((await post(owner, faqs(owner), { ...PRICES, accountId: foreign })).status, 404);
    assert.equal((await owner.agent.get(`${faqs(owner)}?accountId=${foreign}`)).status, 404);
  });

  it('lists per number and warns about conflicting keywords', async () => {
    const { owner, numberA, numberB } = await setup();
    const shared = (await post(owner, faqs(owner), PRICES)).body;
    const onA = (await post(owner, faqs(owner), { ...PRICES, accountId: numberA, keywords: ['parking'] })).body;
    const onB = (await post(owner, faqs(owner), { ...PRICES, accountId: numberB, keywords: ['parking'] })).body;
    const twin = (await post(owner, faqs(owner), { ...PRICES, keywords: ['Tarif', 'horaires'] })).body;

    const all = (await owner.agent.get(faqs(owner))).body.items;
    assert.equal(all.length, 4);
    const forA = (await owner.agent.get(`${faqs(owner)}?accountId=${numberA}`)).body.items.map((i) => i.id);
    assert.deepEqual(forA.sort(), [shared.id, onA.id, twin.id].sort());

    const byId = Object.fromEntries(all.map((i) => [i.id, i]));
    assert.deepEqual(byId[shared.id].conflicts, [{ keyword: 'tarif', withIds: [twin.id] }]);
    assert.deepEqual(byId[onA.id].conflicts, [], 'same keyword on another number is fine');
    assert.deepEqual(byId[onB.id].conflicts, []);

    // A removed number's FAQs disappear from the lists.
    await owner.agent.delete(`/api/v1/businesses/${owner.businessId}/whatsapp/accounts/${numberB}`).set('X-CSRF-Token', owner.csrf);
    assert.equal((await owner.agent.get(faqs(owner))).body.items.length, 3);
  });
});

describe('test-match (dashboard tool)', () => {
  it('shows which item answers, in which language, and why the others lost', async () => {
    const { owner, numberA } = await setup();
    const url = `/api/v1/businesses/${owner.businessId}/automation/test-match`;
    const faq = (await post(owner, faqs(owner), PRICES)).body;
    const ownFaq = (await post(owner, faqs(owner), { ...PRICES, accountId: numberA, keywords: ['9adeh'], translations: [{ language: 'ar-TN', question: 'Prix A', answer: 'Numéro A: 35 DT' }] })).body;

    const fr = await post(owner, url, { text: 'Bonjour, quel est le prix ?' });
    assert.equal(fr.status, 200);
    assert.equal(fr.body.language, 'fr');
    assert.equal(fr.body.languageSource, 'detected');
    assert.equal(fr.body.winner.id, faq.id);
    assert.equal(fr.body.winner.kind, 'faq');
    assert.equal(fr.body.winner.keyword, 'prix');
    assert.equal(fr.body.winner.reply.text, 'Bonjour, un terrain coûte 40 DT/heure chez Padel Club.');

    // Arabizi and Arabic both match; on number A its own FAQ wins at equal priority.
    const arabizi = await post(owner, url, { text: 'aslema 9adeh?', accountId: numberA });
    assert.equal(arabizi.body.language, 'ar-TN');
    assert.equal(arabizi.body.winner.id, ownFaq.id);
    assert.deepEqual(arabizi.body.candidates.map((c) => [c.id, c.lostBecause]), [[ownFaq.id, null], [faq.id, 'number_specific_first']]);
    const arabic = await post(owner, url, { text: 'بقداش السوم؟' });
    assert.equal(arabic.body.winner.id, faq.id);
    assert.equal(arabic.body.winner.reply.text, 'التيران ب 40 دينار في الساعة.');

    // A keyword rule beats the FAQ; language chosen by hand.
    const rule = (await post(owner, rules(owner), { name: 'Promo', keywords: ['prix'], replies: [{ language: 'fr', body: 'Promo: -20% ce mois-ci !' }] })).body;
    const withRule = await post(owner, url, { text: 'prix', language: 'en' });
    assert.equal(withRule.body.languageSource, 'chosen');
    assert.equal(withRule.body.winner.id, rule.id);
    assert.deepEqual(withRule.body.winner.reply, { language: 'fr', fellBack: true, text: 'Promo: -20% ce mois-ci !' });
    assert.equal(withRule.body.candidates[1].lostBecause, 'rule_beats_faq');

    assert.equal((await post(owner, url, { text: 'merci' })).body.winner, null);
    assert.equal(await t.prisma.faq_items.count({ where: { hit_count: { gt: 0 } } }), 0, 'testing counts nothing');
  });
});

describe('answering customers (n8n)', () => {
  it('match → send with automation_ref counts one hit; the event says if replies are allowed', async () => {
    const { owner, numberA, numberB, write, gw } = await setup();
    const faq = (await post(owner, faqs(owner), PRICES)).body;
    const onlyB = (await post(owner, rules(owner), { name: 'Parking B', accountId: numberB, keywords: ['parking'], replies: [{ language: 'fr', body: 'Parking gratuit devant le club.' }] })).body;

    const r = await write(numberA, 'Bonsoir, quel est le prix ?');
    assert.equal(r.event.payload.flags.replies_allowed, true);
    const token = tokenFor(r);
    const match = await internal('post', '/automation/match', token).send({ text: r.message.body, language: 'fr' });
    assert.equal(match.status, 200);
    assert.equal(match.body.matched, true);
    assert.equal(match.body.kind, 'faq');
    assert.equal(match.body.id, faq.id);
    assert.equal(match.body.reply.text, 'Bonjour Sami, un terrain coûte 40 DT/heure chez Padel Club.');
    assert.equal(match.body.reply.fell_back, false);

    const send = (key) => internal('post', '/messages/send', token).set('Idempotency-Key', key)
      .send({ type: 'text', text: match.body.reply.text, automation_source: 'faq', automation_ref: faq.id });
    assert.equal((await send(`${r.event.id}:faq`)).status, 202);
    assert.equal((await send(`${r.event.id}:faq`)).status, 200, 'retry');
    assert.equal(gw.provider.sent.length, 1);
    const row = await t.prisma.faq_items.findFirst({ where: { id: faq.id } });
    assert.equal(row.hit_count, 1, 'a retry is not a second hit');
    assert.ok(row.last_hit_at);

    // The rule for number B doesn't answer on A, but does on B (in the customer's saved language).
    assert.equal((await internal('post', '/automation/match', token).send({ text: 'parking ?' })).body.matched, false);
    const onB = await write(numberB, 'parking ?', customer(2, 'Lina'));
    const viaB = await internal('post', '/automation/match', tokenFor(onB)).send({ text: 'parking ?' });
    assert.equal(viaB.body.kind, 'keyword');
    assert.equal(viaB.body.id, onlyB.id);
    assert.equal(viaB.body.action_type, 'reply_text');

    // GET /faqs: what the AI step will read later.
    const list = await internal('get', '/faqs?language=en', token);
    assert.deepEqual(list.body.faqs.map((f) => [f.question, f.language]), [['What are your prices?', 'en']]);
  });

  it('while closed, replies follow the "keep answering" setting of the number', async () => {
    const { owner, numberA, numberB, write } = await setup();
    const availability = `/api/v1/businesses/${owner.businessId}/availability`;
    await owner.agent.put(`${availability}/hours`).set('X-CSRF-Token', owner.csrf).send({ hoursEnabled: true, weekly: [], holidays: [] });
    const closed = await write(numberA, 'prix');
    assert.equal(closed.event.payload.flags.replies_allowed, true, 'default: keep answering');

    // Number B gets its own settings and stops answering while closed.
    await owner.agent.post(`${availability}/own?accountId=${numberB}`).set('X-CSRF-Token', owner.csrf).send({});
    const away = { manualAway: { on: false, until: null }, awayIntervalMinutes: 240, repliesWhenClosed: false, messages: [] };
    const saved = await owner.agent.put(`${availability}/away?accountId=${numberB}`).set('X-CSRF-Token', owner.csrf).send(away);
    assert.equal(saved.body.settings.repliesWhenClosed, false);
    assert.equal((await write(numberB, 'prix', customer(2))).event.payload.flags.replies_allowed, false);
    assert.equal((await write(numberA, 'prix', customer(3))).event.payload.flags.replies_allowed, true, 'A unchanged');
  });
});
