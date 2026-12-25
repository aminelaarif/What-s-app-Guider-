// Orders: off by default, per WhatsApp number; n8n asks for the details,
// places the order or cancels; the team confirms or rejects and the customer
// is told.
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { setupTestApp, registerUser, uniqueEmail, waitFor, STRONG_PASSWORD } from '../helpers/testApp.js';
import { connectedAccount, customer, deliveredPayload, gatewayMessage, inboundService } from '../helpers/whatsapp.js';
import { env } from '../../src/config/env.js';
import { issueContextToken } from '../../src/lib/contextToken.js';

let t;
let inbound;
let gw;
before(async () => { t = await setupTestApp(); inbound = inboundService(t); });
after(async () => { await t.close(); });
beforeEach(async () => { await gw?.stop(); await t.reset(); gw = await t.startFakeGateway(); });

const base = (u) => `/api/v1/businesses/${u.businessId}`;
const settingsPath = (u, id, own = '') => `${base(u)}/order-settings${own}${id ? `?accountId=${id}` : ''}`;
const send = (u, method, path, body = {}) => u.agent[method](path).set('X-CSRF-Token', u.csrf).send(body);
const empty = { ask: {}, ask_address: {}, received: {}, confirmed: {}, rejected: {} };
const enable = async (u, id, over = {}) => {
  if (id) await send(u, 'post', settingsPath(u, id, '/own'));
  const res = await send(u, 'put', settingsPath(u, id), { enabled: true, keywords: ['je veux commander'], messages: { ...empty, ...over } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
};
const says = (accountId, body, over = {}) => inbound.storeIncoming(gatewayMessage(accountId, { customer: customer(1, 'Sami'), body, ...over }));
const n8n = (r, path, body = {}) => request(t.internalApp).post(`/internal/v1${path}`)
  .set('Authorization', `Bearer ${env.N8N_INTERNAL_API_KEY}`)
  .set('X-Context-Token', issueContextToken(env.CONTEXT_TOKEN_SECRET, { businessId: r.businessId, conversationId: r.conversation.id, customerId: r.customer.id, eventId: r.event.id }))
  .set('Idempotency-Key', `${r.event.id}${path.replaceAll('/', ':')}`)
  .send(body);
const ordersSeen = async (r) => (await deliveredPayload(r.event)).settings.orders;
const botMessages = async () => (await t.prisma.messages.findMany({ where: { automation_source: 'order' }, orderBy: { created_at: 'asc' } })).map((m) => m.body);
const list = async (u, query = '') => (await u.agent.get(`${base(u)}/orders${query}`)).body;

// "I want pizza" → question → address → order. Returns { r, order }.
async function placed(accountId, over = {}) {
  await n8n(await says(accountId, 'je veux 2 pizzas', over), '/orders/ask', { language: 'fr', items: '2 pizzas' });
  const r = await says(accountId, '12 rue de Marseille', over);
  const res = await n8n(r, '/orders', { language: 'fr', address: '12 rue de Marseille' });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { r, order: res.body };
}

describe('order settings', () => {
  it('off by default; on for one number only; agents can look but not change', async () => {
    const { owner, id: shop } = await connectedAccount(t, gw);
    const { id: courts } = await connectedAccount(t, gw, { owner, phone: '21698000001' });
    const first = (await owner.agent.get(settingsPath(owner))).body;
    assert.equal(first.settings.enabled, false);
    assert.ok(first.settings.keywords.includes('veux commander'));
    assert.match(first.defaults.ask.en, /address/);
    assert.deepEqual(first.numbers.map((n) => n.enabled), [false, false]);
    const off = await ordersSeen(await says(shop, 'je veux 2 pizzas'));
    assert.deepEqual(Object.keys(off).sort(), ['enabled', 'keywords', 'keywords_normalized'], 'off: only the words that spot a buyer for the team');
    assert.equal(off.enabled, false);
    assert.ok(off.keywords_normalized.includes('veux commander'));

    const saved = await enable(owner, shop, { ask: { fr: ' Où habitez-vous {{customer_name}} ? ', en: '' } });
    assert.deepEqual(saved.settings.messages.ask, { fr: 'Où habitez-vous {{customer_name}} ?' });
    assert.deepEqual((await owner.agent.get(settingsPath(owner))).body.numbers.map((n) => [n.accountId === shop, n.enabled]).sort(), [[false, false], [true, true]]);
    await owner.agent.patch(base(owner)).set('X-CSRF-Token', owner.csrf).send({ enabledLanguages: ['fr', 'en'], defaultLanguage: 'fr' });
    const seen = await ordersSeen(await says(shop, 'je veux 2 pizzas'));
    assert.equal(seen.enabled, true);
    assert.equal(seen.awaiting_details, false);
    assert.equal(seen.texts.ask.fr, 'Où habitez-vous Sami ?');
    assert.equal(seen.texts.ask.en, 'Où habitez-vous Sami ?', 'no English text: the default language');
    assert.deepEqual(seen.keywords_normalized, ['je veux commander']);
    assert.equal((await ordersSeen(await says(courts, 'je veux 2 pizzas'))).enabled, false);

    const back = await send(owner, 'delete', settingsPath(owner, shop, '/own'));
    assert.equal(back.body.settings.enabled, false);

    const email = uniqueEmail('agent');
    await send(owner, 'post', `${base(owner)}/members`, { email, fullName: 'Leila', role: 'agent', password: STRONG_PASSWORD });
    const agent = request.agent(t.app);
    const login = await agent.post('/api/v1/auth/login').send({ email, password: STRONG_PASSWORD });
    const leila = { agent, csrf: login.body.csrfToken, businessId: owner.businessId };
    assert.equal((await agent.get(settingsPath(leila))).status, 200);
    assert.equal((await send(leila, 'put', settingsPath(leila), { enabled: true, keywords: [], messages: empty })).status, 403);
    await enable(owner);
    const { order } = await placed(shop);
    assert.equal((await send(leila, 'post', `${base(leila)}/orders/${order.order_id}/confirm`)).status, 200, 'an agent may confirm');
  });

  it('switched off: n8n is refused', async () => {
    const { id } = await connectedAccount(t, gw);
    const r = await says(id, 'je veux 2 pizzas');
    for (const path of ['/orders/ask', '/orders', '/orders/cancel']) {
      const res = await n8n(r, path);
      assert.deepEqual([res.status, res.body.error.code], [422, 'ORDERS_OFF'], path);
    }
  });
});

describe('collecting an order', () => {
  it('asks, waits, creates order #1 with the customer’s own words, and tells them', async () => {
    const { owner, id } = await connectedAccount(t, gw);
    await enable(owner, null, { ask: { fr: 'Où habitez-vous ?' } });
    const r1 = await says(id, 'je veux 2 pizzas');
    const ask = await n8n(r1, '/orders/ask', { language: 'fr', items: '2 pizzas' });
    assert.deepEqual([ask.status, ask.body.sent], [200, true]);
    assert.equal((await n8n(r1, '/orders/ask', { language: 'fr', items: '2 pizzas' })).body.duplicate, true);

    const r2 = await says(id, '12 rue de Marseille');
    const seen = await ordersSeen(r2);
    assert.deepEqual([seen.awaiting_details, seen.ask_count, seen.request], [true, 1, { items: '2 pizzas', address: null }]);
    const res = await n8n(r2, '/orders', { language: 'fr', address: '12 rue de Marseille' });
    assert.deepEqual([res.status, res.body.order_number, res.body.message_sent], [201, 1, true]);
    const again = await n8n(r2, '/orders', { language: 'fr', address: '12 rue de Marseille' });
    assert.deepEqual([again.status, again.body.order_number, again.body.duplicate], [200, 1, true]);

    assert.deepEqual(await botMessages(), ['Où habitez-vous ?', 'Merci ! Nous avons bien reçu votre commande n° 1. Nous vous écrirons ici dès qu’elle sera confirmée.']);
    const { items } = await list(owner);
    assert.equal(items.length, 1);
    const [o] = items;
    assert.deepEqual([o.status, o.items, o.address, o.customer.name, o.accountId, o.notice], ['new', '2 pizzas', '12 rue de Marseille', 'Sami', id, null]);
    assert.deepEqual(o.customerMessages.map((m) => m.text), ['je veux 2 pizzas', '12 rue de Marseille']);
    const after = await ordersSeen(await says(id, 'merci'));
    assert.deepEqual([after.awaiting_details, after.open_order.number], [false, 1]);
    await waitFor(async () => (await t.prisma.messages.count({ where: { automation_source: 'order', status: { in: ['sent', 'delivered', 'read'] } } })) === 2, { message: 'sent by the gateway' });
  });

  it('the product is known: asks only for the address, in the business’s words when it has some', async () => {
    const { owner, id } = await connectedAccount(t, gw);
    let n = 0;
    const asked = async (over, body) => {
      await enable(owner, null, over);
      const from = customer(10 + (n += 1), 'Sami');
      const r = await says(id, 'je veux 2 pizzas', { customer: from });
      assert.equal((await n8n(r, '/orders/ask', { language: 'fr', items: '2 pizzas', ...body })).status, 200);
      return (await botMessages()).at(-1);
    };
    assert.match(await asked({}, { only_address: true }), /^Parfait ! Envoyez-nous votre adresse/);
    assert.match(await asked({}, {}), /ce que vous souhaitez commander/);
    assert.equal(await asked({ ask: { fr: 'Où habitez-vous ?' } }, { only_address: true }), 'Où habitez-vous ?');
    assert.equal(await asked({ ask: { fr: 'Quoi, et où ?' }, ask_address: { fr: 'Et l’adresse ?' } }, { only_address: true }), 'Et l’adresse ?');
  });

  it('quick messages: one question, one order, nothing lost', async () => {
    const { owner, id } = await connectedAccount(t, gw);
    await enable(owner);
    const a = await says(id, 'je veux commander');
    const b = await says(id, '2 pizzas');
    await n8n(a, '/orders/ask', { language: 'fr' });
    assert.deepEqual((await n8n(b, '/orders/ask', { language: 'fr', items: '2 pizzas' })).body.reason, 'already_asked');
    const c = await says(id, 'Sousse');
    const d = await says(id, 'et un coca');
    assert.equal((await ordersSeen(c)).request.items, '2 pizzas');
    assert.equal((await n8n(c, '/orders', { language: 'fr', address: 'Sousse' })).body.created, true);
    const extra = await n8n(d, '/orders', { language: 'fr', items: 'un coca' });
    assert.deepEqual([extra.status, extra.body.created, extra.body.order_number], [200, false, 1]);
    const { items } = await list(owner);
    assert.equal(items.length, 1);
    assert.equal(items[0].items, '2 pizzas, un coca');
    assert.deepEqual(items[0].customerMessages.map((m) => m.text).slice(-2), ['Sousse', 'et un coca']);
    assert.match((await botMessages()).at(-1), /ajouté à votre commande n° 1/);
  });

  it('two orders at the same moment get two numbers', async () => {
    const { owner, id } = await connectedAccount(t, gw);
    await enable(owner);
    const rs = await Promise.all([1, 2, 3, 4].map((n) => says(id, 'x', { customer: customer(n) })));
    const res = await Promise.all(rs.map((r) => n8n(r, '/orders', { address: 'Sousse' })));
    assert.deepEqual(res.map((x) => x.body.order_number).sort(), [1, 2, 3, 4]);
  });

  it('adds to the open order, but starts a new one once it is confirmed', async () => {
    const { owner, id } = await connectedAccount(t, gw);
    await enable(owner);
    const { order } = await placed(id);
    const more = await n8n(await says(id, 'plutôt 3'), '/orders', { language: 'fr', items: '3 pizzas', update: true });
    assert.deepEqual([more.body.created, more.body.order_number], [false, 1]);
    assert.deepEqual((await list(owner)).items.map((o) => [o.items, o.address]), [['3 pizzas', '12 rue de Marseille']]);
    await send(owner, 'post', `${base(owner)}/orders/${order.order_id}/confirm`);
    const next = await n8n(await says(id, 'et un coca'), '/orders', { language: 'fr', items: 'coca', update: true });
    assert.deepEqual([next.body.created, next.body.order_number], [true, 2]);
  });

  it('cancel; a pin; stops waiting after a day; a person taking over ends it', async () => {
    const { owner, id } = await connectedAccount(t, gw);
    await enable(owner);
    const start = async () => n8n(await says(id, 'je veux commander'), '/orders/ask', { language: 'fr' });
    await start();
    const stop = await says(id, 'annuler');
    assert.equal((await n8n(stop, '/orders/cancel', { language: 'fr' })).body.cancelled, true);
    const notWaiting = await n8n(await says(id, 'annuler'), '/orders/cancel');
    assert.deepEqual([notWaiting.status, notWaiting.body.error.code], [409, 'ORDER_NOT_WAITING']);

    await start();
    const pin = await n8n(await says(id, '36.8,10.2', { type: 'location' }), '/orders', { latitude: 36.8, longitude: 10.2 });
    assert.equal(pin.status, 201);
    assert.deepEqual((await list(owner)).items[0].location, { latitude: 36.8, longitude: 10.2 });

    await start();
    const conv = (await t.prisma.conversations.findFirst()).id;
    await t.prisma.$executeRaw`UPDATE conversations SET automation_state = jsonb_set(automation_state, '{asked_at}', to_jsonb((now() - interval '25 hours')::text))`;
    assert.equal((await ordersSeen(await says(id, 'Sousse'))).awaiting_details, false);
    await start();
    await send(owner, 'post', `${base(owner)}/conversations/${conv}/handoff`);
    assert.deepEqual((await t.prisma.conversations.findFirst()).automation_state, {});
  });

  it('number offline: the question waits (503), an order is saved without its message', async () => {
    const { owner, id } = await connectedAccount(t, gw);
    await enable(owner);
    const r = await says(id, '2 pizzas à Sousse');
    await t.prisma.whatsapp_sessions.updateMany({ data: { status: 'DISCONNECTED' } });
    const ask = await n8n(r, '/orders/ask', {});
    assert.deepEqual([ask.status, ask.body.error.code], [503, 'WHATSAPP_NOT_CONNECTED']);
    const place = await n8n(r, '/orders', { items: '2 pizzas', address: 'Sousse' });
    assert.deepEqual([place.status, place.body.message_sent], [201, false]);
    await t.prisma.whatsapp_sessions.updateMany({ data: { status: 'CONNECTED' } });
    assert.equal((await n8n(r, '/orders', { items: '2 pizzas', address: 'Sousse' })).body.duplicate, true);
    assert.deepEqual(await botMessages(), [], 'a retry sends no empty message');
    assert.equal((await list(owner)).items.length, 1);
  });
});

describe('confirm and reject', () => {
  it('confirm tells the customer once, in their language, even while a person has the chat, and the bot stays off', async () => {
    const { owner, id } = await connectedAccount(t, gw);
    await enable(owner, null, { confirmed: { fr: 'Commande {{order_number}} confirmée, {{customer_name}} !' } });
    const { r, order } = await placed(id);
    await send(owner, 'post', `${base(owner)}/conversations/${r.conversation.id}/handoff`);
    const path = `${base(owner)}/orders/${order.order_id}`;
    assert.deepEqual((await owner.agent.get(`${path}/message?status=confirmed`)).body, { text: 'Commande 1 confirmée, Sami !', language: 'fr' });
    const both = await Promise.all([send(owner, 'post', `${path}/confirm`), send(owner, 'post', `${path}/confirm`)]);
    assert.ok(both.some((x) => x.status === 200), JSON.stringify(both.map((x) => x.body)));
    assert.equal((await botMessages()).filter((m) => m === 'Commande 1 confirmée, Sami !').length, 1);
    const [o] = (await list(owner, '?status=confirmed')).items;
    assert.deepEqual([o.status, o.decidedByName, o.notice.conversationId], ['confirmed', 'Test User', r.conversation.id]);
    assert.equal((await t.prisma.conversations.findFirst()).handling_mode, 'human');
    const late = await send(owner, 'post', `${path}/reject`, {});
    assert.deepEqual([late.status, late.body.error.code], [409, 'ORDER_ALREADY_DECIDED']);
    assert.equal(await t.prisma.audit_logs.count({ where: { action: 'order.confirmed' } }), 1);
  });

  it('reject sends the reason, also when the business’s text has no place for it', async () => {
    const { owner, id } = await connectedAccount(t, gw);
    await enable(owner);
    const a = await placed(id);
    await send(owner, 'post', `${base(owner)}/orders/${a.order.order_id}/reject`, { reason: 'Rupture de stock' });
    assert.equal((await botMessages()).at(-1), 'Désolé, nous ne pouvons pas accepter votre commande n° 1.\nRupture de stock');
    const b = await placed(id);
    await send(owner, 'post', `${base(owner)}/orders/${b.order.order_id}/reject`);
    assert.equal((await botMessages()).at(-1), 'Désolé, nous ne pouvons pas accepter votre commande n° 2.');
    await enable(owner, null, { rejected: { fr: 'Pas possible.' } });
    const c = await placed(id);
    await send(owner, 'post', `${base(owner)}/orders/${c.order.order_id}/reject`, { reason: 'Trop loin' });
    assert.equal((await botMessages()).at(-1), 'Pas possible.\nTrop loin');
  });

  it('number offline: nothing changes, the order stays new; resolved chat: writes in the customer’s open one', async () => {
    const { owner, id } = await connectedAccount(t, gw);
    await enable(owner);
    const { r, order } = await placed(id);
    const path = `${base(owner)}/orders/${order.order_id}/confirm`;
    await t.prisma.whatsapp_sessions.updateMany({ data: { status: 'DISCONNECTED' } });
    assert.equal((await send(owner, 'post', path)).body.error.code, 'WHATSAPP_NOT_CONNECTED');
    assert.equal((await list(owner)).items[0].status, 'new');
    await t.prisma.whatsapp_sessions.updateMany({ data: { status: 'CONNECTED' } });
    await send(owner, 'patch', `${base(owner)}/conversations/${r.conversation.id}`, { status: 'resolved' });
    const next = await says(id, 'alors ?');
    assert.notEqual(next.conversation.id, r.conversation.id);
    const ok = await send(owner, 'post', path);
    assert.equal(ok.body.order.notice.conversationId, next.conversation.id);
  });

  it('list per number and status, pages, counts; another business sees nothing', async () => {
    const { owner, id: shop } = await connectedAccount(t, gw);
    const { id: courts } = await connectedAccount(t, gw, { owner, phone: '21698000001' });
    await enable(owner);
    const a = await placed(shop);
    await placed(shop, { customer: customer(2) });
    await placed(courts, { customer: customer(3) });
    await send(owner, 'post', `${base(owner)}/orders/${a.order.order_id}/confirm`);
    assert.deepEqual((await list(owner, `?accountId=${shop}`)).items.map((o) => o.number), [2, 1]);
    assert.deepEqual((await list(owner, `?accountId=${shop}&status=new`)).items.map((o) => o.number), [2]);
    const page = await list(owner, '?limit=2');
    assert.deepEqual(page.items.map((o) => o.number), [3, 2]);
    assert.deepEqual((await list(owner, `?limit=2&cursor=${page.nextCursor}`)).items.map((o) => o.number), [1]);
    const counts = (await owner.agent.get(`${base(owner)}/orders/counts`)).body;
    assert.deepEqual(counts.all, { new: 2, confirmed: 1, rejected: 0 });
    assert.deepEqual(counts.byNumber[courts], { new: 1, confirmed: 0, rejected: 0 });

    const other = await registerUser(t.app);
    assert.equal((await send(other, 'post', `${base(other)}/orders/${a.order.order_id}/confirm`)).status, 404);
    assert.equal((await other.agent.get(`${base(owner)}/orders`)).status, 404);
    assert.deepEqual((await list(other)).items, []);
  });
});
