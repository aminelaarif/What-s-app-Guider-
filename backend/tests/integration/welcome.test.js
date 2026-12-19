// M8: welcome messages (once per customer on each number) and the customer's
// reply language (Customer Identification).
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

describe('welcome messages: who needs one', () => {
  it('first message → needs_welcome; after the welcome is sent → no more', async () => {
    const { gw, write } = await setup();
    const first = await write('Bonjour, combien coûte le terrain ?');
    assert.equal(first.event.payload.flags.needs_welcome, true);
    assert.equal(first.event.payload.customer.is_new, true);
    assert.equal(first.event.payload.message.detected_language, 'fr');
    assert.equal(first.event.payload.message.language_request, null);

    const token = tokenFor(first);
    const welcome = await internal('get', '/welcome?language=fr', token);
    assert.equal(welcome.status, 200);
    assert.deepEqual(welcome.body, { language: 'fr', text: 'Bonjour Sami, bienvenue chez Padel Club !', already_welcomed: false });

    const sent = await internal('post', '/messages/send', token).set('Idempotency-Key', `${first.event.id}:welcome`)
      .send({ type: 'text', text: welcome.body.text, automation_source: 'welcome' });
    assert.equal(sent.status, 202);
    const c = await t.prisma.customers.findFirst({ where: { id: first.customer.id } });
    assert.ok(c.welcomed_at, 'sending the welcome marks the customer');
    assert.equal(gw.provider.sent.length, 1);

    const second = await write('Merci');
    assert.equal(second.event.payload.flags.needs_welcome, false);
  });

  it('a welcome is sent only once, even when two events ask for it', async () => {
    const { write } = await setup();
    const a = await write('Aslema');
    const b = await write('9adeh?');
    // Both arrived before any welcome went out, so both say "needs welcome".
    assert.equal(a.event.payload.flags.needs_welcome, true);
    assert.equal(b.event.payload.flags.needs_welcome, true);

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

  it('no welcome when none is switched on, or when the business wrote first', async () => {
    const { owner, write, accountId } = await setup({ items: [{ language: 'fr', body: 'Bonjour', isEnabled: false }] });
    assert.equal((await write('Aslema')).event.payload.flags.needs_welcome, false, 'all welcome texts are off');

    await saveWelcome(owner, [{ language: 'fr', body: 'Bonjour', isEnabled: true }]);
    // The business typed first on its phone: the customer is created already welcomed.
    const who = customer(2, 'Lina');
    await inbound.storeIncoming(gatewayMessage(accountId, { customer: who, direction: 'outbound', senderType: 'phone', body: 'Hello Lina' }));
    assert.equal((await write('Thanks!', who)).event.payload.flags.needs_welcome, false);
    // A brand-new customer does get it.
    assert.equal((await write('Hi', customer(3, 'New'))).event.payload.flags.needs_welcome, true);
  });

  it('each WhatsApp number welcomes the same person once', async () => {
    const { gw, owner, write } = await setup();
    const shop = await write('Aslema');
    await t.prisma.customers.updateMany({ where: { id: shop.customer.id }, data: { welcomed_at: new Date() } });
    const { id: supportId } = await connectedAccount(t, gw, { phone: '21698000099', owner });
    const support = await inbound.storeIncoming(gatewayMessage(supportId, { customer: customer(1, 'Sami'), body: 'Aslema' }));
    assert.notEqual(support.customer.id, shop.customer.id);
    assert.equal(support.event.payload.flags.needs_welcome, true);
  });
});

describe('welcome text and language choice (internal API)', () => {
  it('picks the language: asked → saved → default; fills the name or leaves it out', async () => {
    const { write } = await setup();
    const r = await write('hello', { waId: '21655000099@c.us', phone: '+21655000099', profileName: null });
    const token = tokenFor(r);
    // English has no text: the default (Tunisian) is used; no name → no gap.
    const en = await internal('get', '/welcome?language=en', token);
    assert.equal(en.body.language, 'ar-TN');
    assert.equal(en.body.text, 'Aslema 👋 Merhbé bik fi Padel Club!');
    // Without ?language, the customer's saved language is used.
    await t.prisma.customers.updateMany({ where: { id: r.customer.id }, data: { language: 'fr' } });
    assert.equal((await internal('get', '/welcome', token)).body.language, 'fr');
  });

  it('404 when the business has no welcome switched on', async () => {
    const { write } = await setup({ items: null });
    const res = await internal('get', '/welcome', tokenFor(await write('Aslema')));
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'NO_WELCOME_MESSAGE');
  });

  it('saves the reply language; a guess never overwrites a choice', async () => {
    const { write } = await setup();
    const r = await write('français');
    assert.equal(r.event.payload.message.language_request, 'fr');
    const token = tokenFor(r);
    const lang = (body) => internal('post', '/customer/language', token).send(body);

    const chosen = await lang({ language: 'fr' });
    assert.equal(chosen.status, 200);
    assert.equal(chosen.body.saved, true);
    assert.match(chosen.body.confirmation_text, /français/);

    const guess = await lang({ language: 'en', only_if_empty: true });
    assert.deepEqual([guess.body.saved, guess.body.language], [false, 'fr']);
    assert.equal((await t.prisma.customers.findFirst({ where: { id: r.customer.id } })).language, 'fr');

    // The next event shows the saved language.
    assert.equal((await write('ok')).event.payload.customer.language, 'fr');

    const notOffered = await lang({ language: 'ar' });
    assert.equal(notOffered.status, 422);
    assert.equal(notOffered.body.error.code, 'LANGUAGE_NOT_ENABLED');
    assert.equal((await lang({ language: 'de' })).status, 422);
  });
});

describe('language list before the welcome', () => {
  it('first message → numbered list; "2" → welcome in that language', async () => {
    const { gw, write } = await setup();
    const first = await write('Aslema');
    assert.equal(first.event.payload.flags.welcome_step, 'ask_language');

    const token = tokenFor(first);
    const menu = await internal('post', '/language-menu', token).send({});
    assert.equal(menu.status, 200);
    assert.equal(menu.body.send, true);
    assert.deepEqual(menu.body.options, ['ar-TN', 'fr']);
    assert.equal(menu.body.text, '👋 Padel Club\nعسلامة · Bonjour\nاختار اللغة · Choisissez votre langue\n1️⃣ تونسي\n2️⃣ Français');
    // Same event again (n8n retry): same list, nothing changes.
    assert.equal((await internal('post', '/language-menu', token).send({})).body.text, menu.body.text);

    const choice = await write('2️⃣');
    assert.equal(choice.event.payload.message.language_choice, 'fr');
    assert.equal(choice.event.payload.flags.welcome_step, 'welcome');

    // Sending the welcome clears the "waiting for a choice" state.
    const sent = await internal('post', '/messages/send', tokenFor(choice)).set('Idempotency-Key', `${choice.event.id}:welcome`)
      .send({ type: 'text', text: 'Bonjour !', automation_source: 'welcome' });
    assert.equal(sent.status, 202);
    const conv = await t.prisma.conversations.findFirst({ where: { id: choice.conversation.id } });
    assert.deepEqual(conv.automation_state, {});
    const after = await write('2');
    assert.equal(after.event.payload.message.language_choice, null, 'no list pending any more');
    assert.equal(after.event.payload.flags.welcome_step, 'none');
    assert.equal(gw.provider.sent.length, 1);
  });

  it('unclear answer → asks once more, then welcomes anyway', async () => {
    const { write } = await setup();
    const first = await write('Aslema');
    await internal('post', '/language-menu', tokenFor(first)).send({});

    const unclear = await write('ok');
    assert.equal(unclear.event.payload.message.language_choice, null);
    assert.equal(unclear.event.payload.flags.welcome_step, 'ask_language');
    const again = await internal('post', '/language-menu', tokenFor(unclear)).send({});
    assert.equal(again.body.send, true);
    assert.match(again.body.text, /ابعث النومرو برك · Répondez avec le numéro/);

    const stillUnclear = await write('5');
    assert.equal(stillUnclear.event.payload.message.language_choice, null, 'there is no 5th language');
    assert.equal(stillUnclear.event.payload.flags.welcome_step, 'welcome', "don't ask forever");
  });

  it('two quick first messages get one list', async () => {
    const { write } = await setup();
    const a = await write('Aslema');
    const b = await write('9adeh?');
    assert.equal((await internal('post', '/language-menu', tokenFor(a)).send({})).body.send, true);
    const second = await internal('post', '/language-menu', tokenFor(b)).send({});
    assert.deepEqual(second.body, { send: false, reason: 'already_asked' });
  });

  it('no list when the customer names a language, has one saved, or the switch is off', async () => {
    const { owner, write } = await setup();
    assert.equal((await write('français')).event.payload.flags.welcome_step, 'welcome');

    const who = customer(2, 'Lina');
    const r = await write('Aslema', who);
    await t.prisma.customers.updateMany({ where: { id: r.customer.id }, data: { language: 'fr' } });
    assert.equal((await write('Aslema', who)).event.payload.flags.welcome_step, 'welcome');

    const off = await owner.agent.put(welcomeUrl(owner)).set('X-CSRF-Token', owner.csrf).send({
      items: [{ language: 'ar-TN', body: 'Aslema', isEnabled: true }, { language: 'fr', body: 'Bonjour', isEnabled: true }],
      askLanguage: false,
    });
    assert.equal(off.body.askLanguage, false);
    assert.equal((await write('Hi', customer(3, 'New'))).event.payload.flags.welcome_step, 'welcome');
  });

  it('no list with a welcome in only one language', async () => {
    const { owner, write } = await setup({ items: [{ language: 'fr', body: 'Bonjour', isEnabled: true }] });
    assert.equal((await write('Aslema')).event.payload.flags.welcome_step, 'welcome');
    assert.equal((await owner.agent.get(welcomeUrl(owner))).body.languageMenuPreview, null);
  });
});
