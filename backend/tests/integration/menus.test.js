// Chat menus: off by default, per WhatsApp number; n8n asks to show a list and
// the backend remembers which options the customer sees.
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { setupTestApp, uniqueEmail, STRONG_PASSWORD } from '../helpers/testApp.js';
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
const menuPath = (u, id, own = '') => `${base(u)}/chat-menu${own}${id ? `?accountId=${id}` : ''}`;
const send = (u, method, path, body = {}) => u.agent[method](path).set('X-CSRF-Token', u.csrf).send(body);
const option = (action, label, over = {}) => ({ id: randomUUID(), action, labels: { fr: label }, texts: {}, faqId: null, items: [], ...over });
const menu = (items, over = {}) => ({ enabled: true, keywords: ['menu'], showOnGreeting: true, showWhenLost: true, handoffWhenLost: true, header: { fr: 'Bonjour {{customer_name}} 👋' }, items, ...over });
const hours = option('reply', 'Horaires', { texts: { fr: 'De 8h à 23h' } });
const club = option('submenu', 'Le club', { items: [option('reply', 'Parking', { texts: { fr: 'Gratuit' } })] });
const save = async (u, body, id) => {
  const res = await send(u, 'put', menuPath(u, id), body);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
};
const says = (accountId, body) => inbound.storeIncoming(gatewayMessage(accountId, { customer: customer(1, 'Sami'), body }));
const show = (r, body = {}) => request(t.internalApp).post('/internal/v1/menu/show')
  .set('Authorization', `Bearer ${env.N8N_INTERNAL_API_KEY}`)
  .set('X-Context-Token', issueContextToken(env.CONTEXT_TOKEN_SECRET, { businessId: r.businessId, conversationId: r.conversation.id, customerId: r.customer.id, eventId: r.event.id }))
  .set('Idempotency-Key', `${r.event.id}:menu`)
  .send({ menu_id: 'main', language: 'fr', ...body });
const seen = async (r) => (await deliveredPayload(r.event)).settings.menu;
const sent = async () => (await t.prisma.messages.findMany({ where: { automation_source: 'menu' }, orderBy: { created_at: 'asc' } })).map((m) => m.body);

describe('chat menu settings', () => {
  it('off by default; a number can have its own; agents can look but not change', async () => {
    const { owner, id: shop } = await connectedAccount(t, gw);
    const { id: courts } = await connectedAccount(t, gw, { owner, phone: '21698000001' });
    const first = (await owner.agent.get(menuPath(owner))).body;
    assert.equal(first.settings.enabled, false);
    assert.deepEqual(first.settings.items, []);
    assert.ok(first.defaults.header.en);
    assert.deepEqual(await seen(await says(shop, 'menu')), { enabled: false });

    await send(owner, 'post', menuPath(owner, shop, '/own'));
    await save(owner, menu([hours]), shop);
    assert.equal((await seen(await says(shop, 'menu'))).enabled, true);
    assert.deepEqual(await seen(await says(courts, 'menu')), { enabled: false });
    assert.deepEqual((await owner.agent.get(menuPath(owner, courts))).body.scope, { accountId: courts, usesShared: true, hasOwn: false });

    await save(owner, menu([hours, club]));
    assert.deepEqual((await seen(await says(courts, 'x'))).menus.map((m) => m.options.length), [2, 1]);
    assert.deepEqual((await seen(await says(shop, 'x'))).menus.map((m) => m.options.length), [1]);
    assert.equal((await send(owner, 'delete', menuPath(owner, shop, '/own'))).body.settings.items.length, 2);

    const email = uniqueEmail('agent');
    await send(owner, 'post', `${base(owner)}/members`, { email, fullName: 'Leila', role: 'agent', password: STRONG_PASSWORD });
    const agent = request.agent(t.app);
    const login = await agent.post('/api/v1/auth/login').send({ email, password: STRONG_PASSWORD });
    const leila = { agent, csrf: login.body.csrfToken, businessId: owner.businessId };
    assert.equal((await agent.get(menuPath(leila))).status, 200);
    assert.equal((await send(leila, 'put', menuPath(leila), menu([hours]))).status, 403);
  });

  it('refuses a menu that can’t work', async () => {
    const { owner } = await connectedAccount(t, gw);
    const refused = async (items, over) => {
      const res = await send(owner, 'put', menuPath(owner), menu(items, over));
      assert.ok(res.status >= 400 && res.status < 500, `${res.status} ${JSON.stringify(res.body)}`);
      return res;
    };
    await refused([]);
    await save(owner, menu([], { enabled: false }));
    await refused(Array.from({ length: 10 }, () => option('handoff', 'x')));
    await refused([option('handoff', '')]);
    await refused([option('reply', 'x')]);
    await refused([option('submenu', 'x')]);
    await refused([hours, hours]);
    const deep = (n) => (n ? option('submenu', 'x', { items: [deep(n - 1)] }) : option('handoff', 'x'));
    await save(owner, menu([deep(2)]));
    await refused([deep(3)]);
    assert.equal((await refused([option('faq', 'x', { faqId: randomUUID() })])).body.error.code, 'MENU_FAQ_NOT_FOUND');
  });
});

describe('showing the menu', () => {
  it('sends the list and remembers what the customer sees', async () => {
    const { owner, id } = await connectedAccount(t, gw);
    await save(owner, menu([hours, club]));
    const r = await says(id, 'menu');
    assert.equal((await seen(r)).shown, null);
    const res = await show(r);
    assert.ok(res.status < 300, JSON.stringify(res.body));
    const again = await show(r);
    assert.equal(again.body.duplicate, true);
    const bodies = await sent();
    assert.equal(bodies.length, 1);
    assert.match(bodies[0], /^Bonjour Sami 👋\n1️⃣ Horaires\n2️⃣ Le club\n/);

    const next = await seen(await says(id, '2'));
    assert.deepEqual(next.shown, { menu_id: 'main', options: [hours.id, club.id], language: 'fr', is_last: true, lost_count: 0 });
    // Reordered since: "2" is still what the customer saw.
    await save(owner, menu([club, hours]));
    assert.deepEqual((await seen(await says(id, '2'))).shown.options, [hours.id, club.id]);

    await show(await says(id, '2'), { menu_id: club.id });
    assert.match((await sent()).at(-1), /^Le club\n1️⃣ Parking\n0️⃣ /);
  });

  it('counts the messages in a row it could not place', async () => {
    const { owner, id } = await connectedAccount(t, gw);
    await save(owner, menu([hours]));
    await show(await says(id, 'blabla'), { lost: true });
    await show(await says(id, 'bloblo'), { lost: true });
    assert.equal((await seen(await says(id, 'x'))).shown.lost_count, 2);
    await show(await says(id, 'menu'));
    assert.equal((await seen(await says(id, 'x'))).shown.lost_count, 0);
  });

  it('two quick messages get one menu; switched off is refused', async () => {
    const { owner, id } = await connectedAccount(t, gw);
    await save(owner, menu([hours]));
    const a = await says(id, 'menu');
    const b = await says(id, 'menu');
    assert.ok((await show(a)).status < 300);
    assert.equal((await show(b)).body.error.code, 'MENU_ALREADY_SHOWN');
    await save(owner, menu([hours], { enabled: false }));
    assert.equal((await show(await says(id, 'menu'))).body.error.code, 'MENU_OFF');
    assert.equal((await sent()).length, 1);
  });

  it('leaves out an option whose FAQ is gone', async () => {
    const { owner, id } = await connectedAccount(t, gw);
    const made = await send(owner, 'post', `${base(owner)}/faqs`, { keywords: ['prix'], translations: [{ language: 'en', question: 'Price?', answer: '40 TND' }] });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const faqId = (made.body.faq ?? made.body.item ?? made.body).id;
    await save(owner, menu([option('faq', 'Tarifs', { faqId }), hours]));
    assert.equal((await seen(await says(id, 'x'))).menus[0].options[0].faq_id, faqId);
    await send(owner, 'delete', `${base(owner)}/faqs/${faqId}`);
    assert.deepEqual((await seen(await says(id, 'x'))).menus[0].options.map((o) => o.id), [hours.id]);
  });
});
