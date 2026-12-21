// M8: welcome messages (once per customer on each number) and the customer's
// language list. Which step comes next (list, welcome, nothing) is decided in
// n8n from the webhook settings; the backend keeps the facts and the locks.
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { registerUser, setupTestApp } from '../helpers/testApp.js';
import { connectedAccount, customer, deliveredPayload, gatewayMessage, inboundService } from '../helpers/whatsapp.js';
import { env } from '../../src/config/env.js';
import { issueContextToken } from '../../src/lib/contextToken.js';

let t;
let inbound;
before(async () => { t = await setupTestApp(); inbound = inboundService(t); });
after(async () => { await t.close(); });
beforeEach(async () => { await t.reset(); });

const welcomeUrl = (u) => `/api/v1/businesses/${u.businessId}/welcome-messages`;
const KEY = () => env.N8N_INTERNAL_API_KEY;
const tokenFor = (r) => issueContextToken(env.CONTEXT_TOKEN_SECRET, {
  businessId: r.businessId, conversationId: r.conversation.id, customerId: r.customer.id, eventId: r.event?.id ?? null,
});
const internal = (method, path, token) => request(t.internalApp)[method](`/internal/v1${path}`)
  .set('Authorization', `Bearer ${KEY()}`).set('X-Context-Token', token);

async function saveWelcome(owner, items) {
  return owner.agent.put(welcomeUrl(owner)).set('X-CSRF-Token', owner.csrf).send({ items });
}

// A connected number for a business that uses Tunisian (default), French and English.
async function setup({ items } = {}) {
  const gw = await t.startFakeGateway();
  const { owner, id } = await connectedAccount(t, gw);
  await t.prisma.businesses.update({
    where: { id: owner.businessId },
    data: { name: 'Padel Club', default_language: 'ar-TN', enabled_languages: ['ar-TN', 'fr', 'en'] },
  });
  if (items !== null) {
    const res = await saveWelcome(owner, items ?? [
      { language: 'ar-TN', body: 'Aslema {{customer_name}} 👋 Merhbé bik fi {{business_name}}!', isEnabled: true },
      { language: 'fr', body: 'Bonjour {{customer_name}}, bienvenue chez {{business_name}} !', isEnabled: true },
    ]);
    assert.equal(res.status, 200);
  }
  const write = (body, who = customer(1, 'Sami'), extra = {}) => inbound.storeIncoming(gatewayMessage(id, { customer: who, body, ...extra }));
  return { gw, owner, accountId: id, write };
}

describe('welcome messages: dashboard API', () => {
  it('owners save all languages at once; agents can only read', async () => {
    const { owner } = await setup({ items: null });
    assert.deepEqual((await owner.agent.get(welcomeUrl(owner))).body, { items: [], askLanguage: true, languageMenuPreview: null });

    const saved = await saveWelcome(owner, [
      { language: 'fr', body: '  Bonjour !  ', isEnabled: true },
      { language: 'en', body: 'Hello!', isEnabled: false },
    ]);
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.body.items.map((i) => [i.language, i.body, i.isEnabled]), [['en', 'Hello!', false], ['fr', 'Bonjour !', true]]);

    // Leaving a language out deletes it.
    const again = await saveWelcome(owner, [{ language: 'fr', body: 'Salut', isEnabled: true }]);
    assert.deepEqual(again.body.items.map((i) => [i.language, i.body]), [['fr', 'Salut']]);

    const audit = await t.prisma.audit_logs.findFirst({ where: { business_id: owner.businessId, action: 'welcome_messages.updated' } });
    assert.ok(audit);

    const agentUser = await registerUser(t.app);
    await t.prisma.business_members.create({ data: { business_id: owner.businessId, user_id: agentUser.body.user.id, role: 'agent' } });
    assert.equal((await agentUser.agent.get(welcomeUrl(owner))).body.items.length, 1);
    const denied = await agentUser.agent.put(welcomeUrl(owner)).set('X-CSRF-Token', agentUser.csrf).send({ items: [] });
    assert.equal(denied.status, 403);

    // Another business can't read them.
    assert.equal((await agentUser.agent.get(welcomeUrl(agentUser))).body.items.length, 0);
  });

  it('validates the document', async () => {
    const { owner } = await setup({ items: null });
    const bad = async (items) => (await saveWelcome(owner, items)).status;
    assert.equal(await bad([{ language: 'de', body: 'Hallo', isEnabled: true }]), 422);
    assert.equal(await bad([{ language: 'fr', body: '   ', isEnabled: true }]), 422);
    assert.equal(await bad([{ language: 'fr', body: 'x'.repeat(1001), isEnabled: true }]), 422);
    assert.equal(await bad([{ language: 'fr', body: 'a', isEnabled: true }, { language: 'fr', body: 'b', isEnabled: true }]), 422);
  });
});

const welcomeOf = async (r) => (await deliveredPayload(r.event)).settings.welcome;

describe('welcome messages: the facts n8n gets', () => {
  it('first message: not welcomed, every text filled; after the welcome is sent: welcomed', async () => {
    const { gw, write } = await setup();
    const first = await write('Bonjour, combien coûte le terrain ?');
    assert.equal(first.event.payload.customer.is_new, true);
    const w = await welcomeOf(first);
    assert.equal(w.welcomed, false);
    assert.equal(w.ask_language, true);
    assert.deepEqual(w.menu_options, ['ar-TN', 'fr']);
    assert.equal(w.awaiting_language_choice, false);
    assert.equal(w.max_asks, 2);
    assert.deepEqual(w.texts, { 'ar-TN': 'Aslema Sami 👋 Merhbé bik fi Padel Club!', fr: 'Bonjour Sami, bienvenue chez Padel Club !' });

    const sent = await internal('post', '/messages/send', tokenFor(first)).set('Idempotency-Key', `${first.event.id}:welcome`)
      .send({ type: 'text', text: w.texts.fr, automation_source: 'welcome' });
    assert.equal(sent.status, 202);
    const c = await t.prisma.customers.findFirst({ where: { id: first.customer.id } });
    assert.ok(c.welcomed_at, 'sending the welcome marks the customer');
    assert.equal(gw.provider.sent.length, 1);
    assert.equal((await welcomeOf(await write('Merci'))).welcomed, true);
  });

  it('a welcome is sent only once, even when two events ask for it', async () => {
    const { write } = await setup();
    const a = await write('Aslema');
    const b = await write('9adeh?');
    assert.equal((await welcomeOf(a)).welcomed, false);

    const sendWelcome = (r, key) => internal('post', '/messages/send', tokenFor(r)).set('Idempotency-Key', key)
      .send({ type: 'text', text: 'Aslema!', automation_source: 'welcome' });
    assert.equal((await sendWelcome(a, `${a.event.id}:welcome`)).status, 202);
    const retry = await sendWelcome(a, `${a.event.id}:welcome`);
    assert.equal(retry.status, 200, 'a retry with the same key is a duplicate, not a conflict');
    assert.equal(retry.body.duplicate, true);
    const other = await sendWelcome(b, `${b.event.id}:welcome`);
    assert.equal(other.status, 409);
    assert.equal(other.body.error.code, 'ALREADY_WELCOMED');
    assert.equal(await t.prisma.messages.count({ where: { automation_source: 'welcome' } }), 1);
  });

  it('no texts when none is switched on; a customer the business wrote to first is welcomed already', async () => {
    const { owner, write, accountId } = await setup({ items: [{ language: 'fr', body: 'Bonjour', isEnabled: false }] });
    assert.deepEqual((await welcomeOf(await write('Aslema'))).texts, {}, 'all welcome texts are off');

    await saveWelcome(owner, [{ language: 'fr', body: 'Bonjour', isEnabled: true }]);
    const who = customer(2, 'Lina');
    await inbound.storeIncoming(gatewayMessage(accountId, { customer: who, direction: 'outbound', senderType: 'phone', body: 'Hello Lina' }));
    assert.equal((await welcomeOf(await write('Thanks!', who))).welcomed, true);
    assert.equal((await welcomeOf(await write('Hi', customer(3, 'New')))).welcomed, false);
  });

  it('each WhatsApp number welcomes the same person once', async () => {
    const { gw, owner, write } = await setup();
    const shop = await write('Aslema');
    await t.prisma.customers.updateMany({ where: { id: shop.customer.id }, data: { welcomed_at: new Date() } });
    const { id: supportId } = await connectedAccount(t, gw, { phone: '21698000099', owner });
    const support = await inbound.storeIncoming(gatewayMessage(supportId, { customer: customer(1, 'Sami'), body: 'Aslema' }));
    assert.notEqual(support.customer.id, shop.customer.id);
    assert.equal((await welcomeOf(support)).welcomed, false);
  });

  it('no name → the placeholder leaves no gap; the switch for the list is passed on', async () => {
    const { owner, write } = await setup();
    const r = await write('hello', { waId: '21655000099@c.us', phone: '+21655000099', profileName: null });
    assert.equal((await welcomeOf(r)).texts['ar-TN'], 'Aslema 👋 Merhbé bik fi Padel Club!');
    await owner.agent.put(welcomeUrl(owner)).set('X-CSRF-Token', owner.csrf).send({
      items: [{ language: 'ar-TN', body: 'Aslema', isEnabled: true }, { language: 'fr', body: 'Bonjour', isEnabled: true }],
      askLanguage: false,
    });
    assert.equal((await welcomeOf(await write('Hi', customer(3, 'New')))).ask_language, false);
  });
});

describe('language list before the welcome', () => {
  it('the list is recorded: the next event says a choice is awaited, with the options', async () => {
    const { gw, write } = await setup();
    const first = await write('Aslema');
    const token = tokenFor(first);
    const menu = await internal('post', '/language-menu', token).send({});
    assert.equal(menu.status, 200);
    assert.equal(menu.body.send, true);
    assert.deepEqual(menu.body.options, ['ar-TN', 'fr']);
    assert.equal(menu.body.text, '👋 Padel Club\nعسلامة · Bonjour\nاختار اللغة · Choisissez votre langue\n1️⃣ تونسي\n2️⃣ Français');
    // Same event again (n8n retry): same list, nothing changes.
    assert.equal((await internal('post', '/language-menu', token).send({})).body.text, menu.body.text);

    const choice = await write('2️⃣');
    const w = await welcomeOf(choice);
    assert.equal(w.awaiting_language_choice, true);
    assert.deepEqual(w.asked_options, ['ar-TN', 'fr']);
    assert.equal(w.ask_count, 1);

    // Sending the welcome clears the "waiting for a choice" state.
    const sent = await internal('post', '/messages/send', tokenFor(choice)).set('Idempotency-Key', `${choice.event.id}:welcome`)
      .send({ type: 'text', text: 'Bonjour !', automation_source: 'welcome' });
    assert.equal(sent.status, 202);
    const conv = await t.prisma.conversations.findFirst({ where: { id: choice.conversation.id } });
    assert.deepEqual(conv.automation_state, {});
    assert.equal((await welcomeOf(await write('2'))).awaiting_language_choice, false, 'no list pending any more');
    assert.equal(gw.provider.sent.length, 1);
  });

  it('asking again counts the asks and says so in the text', async () => {
    const { write } = await setup();
    const first = await write('Aslema');
    await internal('post', '/language-menu', tokenFor(first)).send({});
    const unclear = await write('ok');
    const again = await internal('post', '/language-menu', tokenFor(unclear)).send({});
    assert.equal(again.body.send, true);
    assert.match(again.body.text, /ابعث النومرو برك · Répondez avec le numéro/);
    assert.equal((await welcomeOf(await write('5'))).ask_count, 2);
  });

  it('two quick first messages get one list', async () => {
    const { write } = await setup();
    const a = await write('Aslema');
    const b = await write('9adeh?');
    assert.equal((await internal('post', '/language-menu', tokenFor(a)).send({})).body.send, true);
    const second = await internal('post', '/language-menu', tokenFor(b)).send({});
    assert.deepEqual(second.body, { send: false, reason: 'already_asked' });
  });

  it('no list with a welcome in only one language', async () => {
    const { owner, write } = await setup({ items: [{ language: 'fr', body: 'Bonjour', isEnabled: true }] });
    const r = await write('Aslema');
    assert.deepEqual((await welcomeOf(r)).menu_options, ['fr']);
    assert.deepEqual((await internal('post', '/language-menu', tokenFor(r)).send({})).body, { send: false, reason: 'not_enough_languages' });
    assert.equal((await owner.agent.get(welcomeUrl(owner))).body.languageMenuPreview, null);
  });
});
