// M9: opening hours, holidays and away messages, per WhatsApp number.
// Schedules here are "closed every day" or "no hours" so the tests don't
// depend on the time they run at; the clock maths is in tests/unit/hoursCalc.test.js.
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

const base = (u) => `/api/v1/businesses/${u.businessId}/availability`;
const scoped = (u, path, accountId) => `${base(u)}${path}${accountId ? `?accountId=${accountId}` : ''}`;
const tokenFor = (r) => issueContextToken(env.CONTEXT_TOKEN_SECRET, {
  businessId: r.businessId, conversationId: r.conversation.id, customerId: r.customer.id, eventId: r.event?.id ?? null,
});
const internal = (method, path, token) => request(t.internalApp)[method](`/internal/v1${path}`)
  .set('Authorization', `Bearer ${env.N8N_INTERNAL_API_KEY}`).set('X-Context-Token', token);

const CLOSED_ALL_WEEK = { hoursEnabled: true, weekly: [], holidays: [] };
const NO_HOURS = { hoursEnabled: false, weekly: [], holidays: [] };
const AWAY_TEXTS = {
  manualAway: { on: false, until: null },
  awayIntervalMinutes: 240,
  messages: [
    { kind: 'out_of_hours', language: 'fr', body: 'Bonjour {{customer_name}}, {{business_name}} est fermé.', isEnabled: true },
    { kind: 'manual_away', language: 'fr', body: 'Nous sommes absents jusqu’à {{away_until}}.', isEnabled: true },
  ],
};

const put = (u, path, body, accountId) => u.agent.put(scoped(u, path, accountId)).set('X-CSRF-Token', u.csrf).send(body);

// One business with two connected numbers.
async function setup() {
  const gw = await t.startFakeGateway();
  const a = await connectedAccount(t, gw, { phone: '21698000001' });
  const b = await connectedAccount(t, gw, { phone: '21698000002', owner: a.owner });
  await t.prisma.businesses.update({
    where: { id: a.owner.businessId },
    data: { name: 'Padel Club', default_language: 'fr', enabled_languages: ['fr', 'en'] },
  });
  const write = (accountId, body = 'Bonjour', who = customer(1, 'Sami')) => inbound.storeIncoming(gatewayMessage(accountId, { customer: who, body }));
  return { gw, owner: a.owner, numberA: a.id, numberB: b.id, write };
}

describe('availability: dashboard API', () => {
  it('starts with no opening hours (always open); owners save, agents read', async () => {
    const { owner } = await setup();
    const first = await owner.agent.get(base(owner));
    assert.equal(first.status, 200);
    assert.deepEqual(first.body.scope, { accountId: null, usesShared: false, hasOwn: false });
    assert.equal(first.body.timezone, 'Africa/Tunis');
    assert.equal(first.body.settings.hoursEnabled, false);
    assert.equal(first.body.status.state, 'always_open');
    assert.ok(first.body.examples.fr.opens_at.startsWith('demain à'), 'preview example');

    const week = {
      hoursEnabled: true,
      weekly: [{ day: 1, opens: '09:00', closes: '13:00' }, { day: 1, opens: '15:00', closes: '19:00' }, { day: 6, opens: '18:00', closes: '02:00' }],
      holidays: [{ name: 'Eid', startsOn: '2027-03-20', endsOn: '2027-03-22' }, { name: 'Ramadan evening', startsOn: '2027-02-20', endsOn: '2027-02-20', opens: '20:00', closes: '23:30' }],
    };
    const saved = await put(owner, '/hours', week);
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.body.settings.weekly, week.weekly);
    assert.deepEqual(saved.body.settings.holidays, [
      { name: 'Ramadan evening', startsOn: '2027-02-20', endsOn: '2027-02-20', opens: '20:00', closes: '23:30' },
      { name: 'Eid', startsOn: '2027-03-20', endsOn: '2027-03-22', opens: null, closes: null },
    ]);
    assert.ok(['open', 'closed', 'holiday'].includes(saved.body.status.state));
    assert.ok(await t.prisma.audit_logs.findFirst({ where: { business_id: owner.businessId, action: 'availability.hours_updated' } }));

    const agentUser = await registerUser(t.app);
    await t.prisma.business_members.create({ data: { business_id: owner.businessId, user_id: agentUser.body.user.id, role: 'agent' } });
    const asAgent = { ...agentUser, businessId: owner.businessId };
    assert.equal((await asAgent.agent.get(base(asAgent))).body.settings.weekly.length, 3);
    assert.equal((await put(asAgent, '/hours', NO_HOURS)).status, 403);
    assert.equal((await put(asAgent, '/away', AWAY_TEXTS)).status, 403);
    // Another business sees its own (empty) settings.
    assert.equal((await agentUser.agent.get(base(agentUser))).body.settings.weekly.length, 0);
  });

  it('validates hours and away texts', async () => {
    const { owner } = await setup();
    const hours = async (body) => (await put(owner, '/hours', { ...NO_HOURS, ...body })).status;
    assert.equal(await hours({ weekly: [{ day: 7, opens: '09:00', closes: '10:00' }] }), 422);
    assert.equal(await hours({ weekly: [{ day: 1, opens: '9:00', closes: '10:00' }] }), 422);
    assert.equal(await hours({ weekly: [{ day: 1, opens: '10:00', closes: '10:00' }] }), 422);
    assert.equal(await hours({ weekly: [{ day: 1, opens: '09:00', closes: '13:00' }, { day: 1, opens: '12:00', closes: '18:00' }] }), 422, 'overlap');
    assert.equal(await hours({ holidays: [{ name: 'X', startsOn: '2027-01-02', endsOn: '2027-01-01' }] }), 422);
    assert.equal(await hours({ holidays: [{ name: 'X', startsOn: '2027-01-01', endsOn: '2027-01-01', opens: '10:00' }] }), 422);
    assert.equal(await hours({ holidays: [{ name: ' ', startsOn: '2027-01-01', endsOn: '2027-01-01' }] }), 422);
    assert.equal(await hours({ weekly: [{ day: 1, opens: '09:00', closes: '13:00' }, { day: 1, opens: '13:00', closes: '18:00' }] }), 200, 'touching is fine');

    const away = async (body) => (await put(owner, '/away', { ...AWAY_TEXTS, ...body })).status;
    assert.equal(await away({ awayIntervalMinutes: 5 }), 422);
    assert.equal(await away({ messages: [{ kind: 'lunch', language: 'fr', body: 'x', isEnabled: true }] }), 422);
    assert.equal(await away({ messages: [AWAY_TEXTS.messages[0], AWAY_TEXTS.messages[0]] }), 422);
    assert.equal(await away({ manualAway: { on: true, until: 'tomorrow' } }), 422);
    assert.equal(await away({}), 200);
  });
});

describe('availability: per WhatsApp number', () => {
  it('numbers follow the shared settings until one gets its own', async () => {
    const { owner, numberA, numberB } = await setup();
    await put(owner, '/hours', CLOSED_ALL_WEEK);
    await put(owner, '/away', AWAY_TEXTS);

    const a = await owner.agent.get(scoped(owner, '', numberA));
    assert.deepEqual(a.body.scope, { accountId: numberA, usesShared: true, hasOwn: false });
    assert.equal(a.body.status.state, 'closed');

    // B gets its own settings: a copy of the shared ones…
    const own = await owner.agent.post(scoped(owner, '/own', numberB)).set('X-CSRF-Token', owner.csrf).send({});
    assert.equal(own.status, 201);
    assert.deepEqual(own.body.scope, { accountId: numberB, usesShared: false, hasOwn: true });
    assert.equal(own.body.settings.hoursEnabled, true);
    assert.equal(own.body.settings.awayMessages.length, 2, 'away texts copied');
    // …then changed: B has no opening hours (always open). A is unchanged.
    assert.equal((await put(owner, '/hours', NO_HOURS, numberB)).body.status.state, 'always_open');
    assert.equal((await owner.agent.get(scoped(owner, '', numberA))).body.status.state, 'closed');

    const numbers = await owner.agent.get(`${base(owner)}/numbers`);
    assert.equal(numbers.status, 200);
    assert.equal(numbers.body.shared.status.state, 'closed');
    const byId = Object.fromEntries(numbers.body.numbers.map((n) => [n.accountId, n]));
    assert.deepEqual([byId[numberA].usesShared, byId[numberA].status.state], [true, 'closed']);
    assert.deepEqual([byId[numberB].usesShared, byId[numberB].status.state], [false, 'always_open']);

    // Saving without ?accountId edits the shared settings, not B's own.
    await put(owner, '/hours', { ...CLOSED_ALL_WEEK, holidays: [{ name: 'Eid', startsOn: '2027-03-20', endsOn: '2027-03-20' }] });
    assert.equal((await owner.agent.get(scoped(owner, '', numberB))).body.settings.holidays.length, 0);

    // Back to the shared settings: B's own rows are gone.
    const removed = await owner.agent.delete(scoped(owner, '/own', numberB)).set('X-CSRF-Token', owner.csrf);
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body.scope, { accountId: numberB, usesShared: true, hasOwn: false });
    assert.equal(removed.body.status.state, 'closed');
    assert.equal(await t.prisma.availability_profiles.count({ where: { business_id: owner.businessId } }), 1);
  });

  it('a number from another business is refused', async () => {
    const { owner, gw } = await setup();
    const other = await registerUser(t.app);
    const { id: foreign } = await connectedAccount(t, gw, { phone: '21698000009', owner: other });
    assert.equal((await owner.agent.get(scoped(owner, '', foreign))).status, 404);
    assert.equal((await put(owner, '/hours', NO_HOURS, foreign)).status, 404);
    assert.equal((await owner.agent.post(scoped(owner, '/own', foreign)).set('X-CSRF-Token', owner.csrf).send({})).status, 404);
    assert.equal((await owner.agent.delete(`${base(owner)}/own`).set('X-CSRF-Token', owner.csrf)).status, 422, 'accountId is required');
  });

  it('the event to n8n carries the hours of the number the customer wrote to', async () => {
    const { owner, numberA, numberB, write } = await setup();
    await put(owner, '/hours', CLOSED_ALL_WEEK);
    await put(owner, '/away', AWAY_TEXTS);
    await owner.agent.post(scoped(owner, '/own', numberB)).set('X-CSRF-Token', owner.csrf).send({});
    await put(owner, '/hours', NO_HOURS, numberB);

    const toA = (await deliveredPayload((await write(numberA)).event)).settings;
    assert.equal(toA.hours.state, 'closed');
    assert.equal(toA.hours.uses_shared_settings, true);
    assert.equal(toA.hours.is_open, false);
    assert.equal(toA.away.kind, 'out_of_hours');
    assert.equal(toA.away.recently_sent, false);
    assert.deepEqual(toA.away.texts, { fr: 'Bonjour Sami, Padel Club est fermé.' });

    const toB = (await deliveredPayload((await write(numberB)).event)).settings;
    assert.equal(toB.hours.state, 'always_open');
    assert.equal(toB.hours.uses_shared_settings, false);
    assert.equal(toB.hours.is_open, true);
    assert.equal(toB.away.kind, null);
    assert.deepEqual(toB.away.texts, {});
  });
});

describe('availability: sending the away message (n8n)', () => {
  it('sends the text once per conversation in the interval', async () => {
    const { owner, numberA, write, gw } = await setup();
    await put(owner, '/hours', CLOSED_ALL_WEEK);
    await put(owner, '/away', AWAY_TEXTS);

    const first = await write(numberA, 'Bonjour, vous êtes ouverts ?');
    const away = (await deliveredPayload(first.event)).settings.away;
    const { assistant_note: note, assistant_note_answering: answering, ...rest } = away;
    assert.deepEqual(rest, { kind: 'out_of_hours', interval_minutes: 240, recently_sent: false, texts: { fr: 'Bonjour Sami, Padel Club est fermé.' } });
    assert.match(note.fr, /assistant automatique.*\?$/);
    assert.match(answering.fr, /assistant automatique[^?]*$/, 'no question when an answer follows');

    const send = (r, key) => internal('post', '/messages/send', tokenFor(r)).set('Idempotency-Key', key)
      .send({ type: 'text', text: 'Fermé', automation_source: 'away' });
    assert.equal((await send(first, `${first.event.id}:away`)).status, 202);
    assert.equal(gw.provider.sent.length, 1);
    const conv = await t.prisma.conversations.findFirst({ where: { id: first.conversation.id } });
    assert.ok(conv.last_away_sent_at, 'remembered on the conversation');
    const retry = await send(first, `${first.event.id}:away`);
    assert.equal(retry.status, 200, 'same key = duplicate, not a conflict');
    assert.equal(retry.body.duplicate, true);

    // The next message: no second away message within 4 hours.
    const second = await write(numberA, 'Allô ?');
    assert.equal((await deliveredPayload(second.event)).settings.away.recently_sent, true);
    const again = await send(second, `${second.event.id}:away`);
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, 'AWAY_ALREADY_SENT');

    // 5 hours later it can go out again.
    await t.prisma.conversations.update({ where: { id: first.conversation.id }, data: { last_away_sent_at: new Date(Date.now() - 5 * 3600_000) } });
    const later = await write(numberA, 'Re-bonjour');
    assert.equal((await deliveredPayload(later.event)).settings.away.recently_sent, false);
    assert.equal((await send(later, `${later.event.id}:away`)).status, 202);
    assert.equal(await t.prisma.messages.count({ where: { automation_source: 'away' } }), 2);
  });

  it('switching "I’m away" on again, or closing, sends again; saving the page does not', async () => {
    const { owner, numberA, numberB, write } = await setup();
    const setAway = (on, accountId) => put(owner, '/away', { ...AWAY_TEXTS, manualAway: { on, until: null } }, accountId);
    // One customer message: what n8n is told, then what the backend accepts.
    const message = async (accountId = numberA) => {
      const r = await write(accountId);
      const { recently_sent: recent } = (await deliveredPayload(r.event)).settings.away;
      const { status } = await internal('post', '/messages/send', tokenFor(r)).set('Idempotency-Key', `${r.event.id}:away`)
        .send({ type: 'text', text: 'Absent', automation_source: 'away' });
      assert.equal(status, recent ? 409 : 202, 'the webhook and the send check agree');
      return !recent;
    };
    await setAway(true);
    assert.equal(await message(), true);
    assert.equal(await message(), false);
    await setAway(true);
    assert.equal(await message(), false, 'saved again, still the same absence');
    await setAway(false);
    await setAway(true);
    assert.equal(await message(), true, 'a new absence');
    assert.equal(await message(), false);
    await setAway(false);
    await put(owner, '/hours', CLOSED_ALL_WEEK);
    assert.equal(await message(), true, 'the closed message is another message');
    assert.equal(await message(), false);
    // Per number: B goes away on its own, A is not affected.
    await setAway(true, numberB);
    assert.equal(await message(numberB), true);
    assert.equal(await message(numberA), false);
  });

  it('manual away pauses the hours; one written text covers away and closed', async () => {
    const { owner, numberA, write } = await setup();
    const until = new Date(Date.now() + 2 * 3600_000).toISOString();
    const saved = await put(owner, '/away', { ...AWAY_TEXTS, manualAway: { on: true, until } });
    assert.equal(saved.body.status.state, 'away');
    assert.equal(saved.body.status.awayKind, 'manual_away');

    const r = await write(numberA);
    const settings = (await deliveredPayload(r.event)).settings;
    assert.equal(settings.hours.state, 'away');
    assert.equal(settings.away.kind, 'manual_away');
    assert.match(settings.away.texts.fr, /^Nous sommes absents jusqu’à aujourd’hui à \d\d:\d\d\.$|^Nous sommes absents jusqu’à demain à \d\d:\d\d\.$/);

    assert.equal(settings.hours.is_open, false, 'one status: away is not open');
    assert.match(settings.hours.back_at.fr, /^(aujourd’hui|demain) à \d\d:\d\d$/, 'when the team is back, in words');
    assert.equal((await owner.agent.get(base(owner))).body.assistantNote.fr, settings.away.assistant_note.fr, 'the page shows the line the bot adds');

    // Only the closed message written: it is used while away too.
    const [closedText, awayText] = AWAY_TEXTS.messages;
    const saveAway = (messages) => put(owner, '/away', { ...AWAY_TEXTS, manualAway: { on: true, until }, messages });
    const textsFor = async (n) => (await deliveredPayload((await write(numberA, 'Hello?', customer(n, 'Lina'))).event)).settings.away;
    await saveAway([closedText]);
    const other = await textsFor(2);
    assert.equal(other.kind, 'manual_away');
    assert.equal(other.texts.fr, 'Bonjour Lina, Padel Club est fermé.');
    // Written but switched off: off means off.
    await saveAway([closedText, { ...awayText, isEnabled: false }]);
    assert.deepEqual((await textsFor(3)).texts, {});
    await saveAway([]);
    assert.deepEqual((await textsFor(4)).texts, {}, 'n8n has nothing to send');

    // And the away message while closed.
    await put(owner, '/hours', CLOSED_ALL_WEEK);
    await put(owner, '/away', { ...AWAY_TEXTS, messages: [awayText] });
    const closed = await textsFor(5);
    assert.equal(closed.kind, 'out_of_hours');
    assert.equal(closed.texts.fr, 'Nous sommes absents jusqu’à.');
  });
});
