// Spam protection: the bot goes quiet for a customer who sends too many
// messages, per WhatsApp number; every message is still stored.
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { setupTestApp, registerUser } from '../helpers/testApp.js';
import { connectedAccount, customer, deliveredPayload, gatewayMessage, inboxBase } from '../helpers/whatsapp.js';
import { env } from '../../src/config/env.js';
import { issueContextToken } from '../../src/lib/contextToken.js';
import { createLogger } from '../../src/lib/logger.js';
import { createInboundService } from '../../src/modules/messaging/inbound.service.js';
import { createOutboundService } from '../../src/modules/messaging/outbound.service.js';

let t;
let inbound;
before(async () => {
  t = await setupTestApp();
  inbound = createInboundService({
    broker: t.broker, logger: createLogger('test'), deliveryQueue: t.deliveryQueue,
    outbound: createOutboundService({ outboundQueue: t.outboundQueue, broker: t.broker }),
  });
});
after(async () => { await t.close(); });
beforeEach(async () => { await t.reset(); });

const LIMITS = { enabled: true, maxPerMinute: 3, maxPerHour: 10, pauseMinutes: 15, sendNotice: true, messages: {}, numberMaxPerMinute: 60 };
const path = (u, accountId, own = '') => `/api/v1/businesses/${u.businessId}/flood-settings${own}${accountId ? `?accountId=${accountId}` : ''}`;
const put = (u, accountId, body) => u.agent.put(path(u, accountId)).set('X-CSRF-Token', u.csrf).send({ ...LIMITS, ...body });
const post = (u, url, body = {}) => u.agent.post(url).set('X-CSRF-Token', u.csrf).send(body);
const conv = (u, r) => `${inboxBase(u)}/${r.conversation.id}`;
const ago = (seconds) => new Date(Date.now() - seconds * 1000).toISOString();

async function send(accountId, n, { who = customer(1, 'Sami'), at } = {}) {
  const out = [];
  for (let i = 0; i < n; i += 1) {
    out.push(await inbound.storeIncoming(gatewayMessage(accountId, { customer: who, body: `msg ${i}`, ...(at ? { timestamp: at(i) } : {}) })));
  }
  return out;
}
const reasons = (rs) => rs.map((r) => r.event.skip_reason);
const notices = () => t.prisma.messages.findMany({ where: { automation_source: 'flood' } });

async function setup(limits = {}) {
  const gw = await t.startFakeGateway();
  const { owner, id } = await connectedAccount(t, gw);
  assert.equal((await put(owner, null, limits)).status, 200);
  return { gw, owner, id };
}

describe('spam protection: the pause', () => {
  it('over the limit: messages are stored but skipped, one notice, shown in the inbox; other customers are not affected', async () => {
    const { owner, id } = await setup();
    const rs = await send(id, 6);
    assert.deepEqual(reasons(rs), [null, null, null, 'flood_paused', 'flood_paused', 'flood_paused']);
    assert.ok(rs.every((r) => r.status === 'stored'));
    assert.equal(await t.prisma.messages.count({ where: { direction: 'inbound' } }), 6);

    const sent = await notices();
    assert.equal(sent.length, 1);
    assert.match(sent[0].body, /We got your messages|reçu vos messages|وصل/);

    const dto = (await owner.agent.get(conv(owner, rs[0]))).body.conversation;
    assert.ok(new Date(dto.botPausedUntil) > new Date(Date.now() + 14 * 60_000));
    assert.equal(dto.handlingMode, 'bot');
    const history = (await owner.agent.get(`${conv(owner, rs[0])}/history`)).body.items;
    assert.deepEqual(history.map((h) => h.action), ['bot_paused']);

    const other = await send(id, 1, { who: customer(2, 'Leila') });
    assert.deepEqual(reasons(other), [null]);
  });

  it('two messages at the same time start one pause and send one notice', async () => {
    const { id } = await setup();
    await send(id, 3);
    const rs = await Promise.all([send(id, 1), send(id, 1), send(id, 1)]);
    assert.deepEqual(reasons(rs.flat()), ['flood_paused', 'flood_paused', 'flood_paused']);
    assert.equal((await notices()).length, 1);
    assert.equal(await t.prisma.conversation_assignments.count({ where: { action: 'bot_paused' } }), 1);
  });

  it('a duplicate delivery of the same message does not count twice', async () => {
    const { id } = await setup();
    const m = gatewayMessage(id, { customer: customer(1) });
    for (let i = 0; i < 6; i += 1) await inbound.storeIncoming(m);
    assert.deepEqual(reasons(await send(id, 2, { who: customer(1) })), [null, null]);
  });

  it('the hourly limit stops slow spam; old messages caught up after an outage are not a flood', async () => {
    const { id } = await setup();
    // 8 messages, 5 minutes apart, all arriving now.
    const spread = await send(id, 8, { at: (i) => ago((8 - i) * 300) });
    assert.ok(spread.every((r) => r.event.skip_reason === null));
    const more = await send(id, 3, { at: (i) => ago(200 - i * 65) });
    assert.deepEqual(reasons(more), [null, null, 'flood_paused']);
  });

  it('pause over: the bot answers and counting starts again; still flooding extends the pause', async () => {
    const { id } = await setup();
    const [first] = await send(id, 4);
    const where = { id: first.conversation.id };
    // One minute left: more flooding pushes the end back to 15 minutes.
    await t.prisma.conversations.update({ where, data: { bot_paused_until: new Date(Date.now() + 60_000) } });
    await send(id, 1);
    const extended = await t.prisma.conversations.findUnique({ where });
    assert.ok(extended.bot_paused_until > new Date(Date.now() + 14 * 60_000));
    assert.equal((await notices()).length, 1, 'no second notice');

    const over = new Date();
    await new Promise((r) => setTimeout(r, 5));
    await t.prisma.conversations.update({ where, data: { bot_paused_until: over, flood_counted_from: over } });
    assert.deepEqual(reasons(await send(id, 4)), [null, null, null, 'flood_paused']);
  });

  it('"Let the bot answer" ends the pause and starts counting again; another business gets 404', async () => {
    const { owner, id } = await setup();
    const rs = await send(id, 4);
    const stranger = await registerUser(t.app);
    assert.equal((await post(stranger, `${conv(stranger, rs[0])}/unpause-bot`)).status, 404);
    const res = await post(owner, `${conv(owner, rs[0])}/unpause-bot`);
    assert.equal(res.status, 200);
    assert.equal(res.body.conversation.botPausedUntil, null);
    assert.deepEqual(reasons(await send(id, 1)), [null]);
    const history = (await owner.agent.get(`${conv(owner, rs[0])}/history`)).body.items;
    assert.deepEqual(history.map((h) => h.action), ['bot_unpaused', 'bot_paused']);
    assert.equal((await post(owner, `${conv(owner, rs[0])}/unpause-bot`)).status, 200, 'twice is harmless');
  });

  it('a busy chat with a person is never paused, and does not count after "Hand back to the bot"', async () => {
    const { owner, id } = await setup();
    const [first] = await send(id, 1);
    await post(owner, `${conv(owner, first)}/handoff`);
    assert.ok(reasons(await send(id, 8)).every((r) => r === 'human_mode'));
    await post(owner, `${conv(owner, first)}/resume-automation`);
    assert.deepEqual(reasons(await send(id, 1)), [null]);
  });

  it('own text and no notice', async () => {
    const { owner, id } = await setup({ messages: { en: 'Slow down please', fr: 'Doucement', ar: 'مهلا', 'ar-TN': 'بالشوية' } });
    await send(id, 4);
    assert.ok(['Slow down please', 'Doucement', 'مهلا', 'بالشوية'].includes((await notices())[0].body));
    await put(owner, null, { sendNotice: false });
    assert.deepEqual(reasons(await send(id, 4, { who: customer(2) })).at(-1), 'flood_paused');
    assert.equal((await notices()).length, 1);
  });

  it('switched off: nothing is limited; number offline: paused without a notice', async () => {
    const { owner, id } = await setup({ enabled: false });
    assert.ok(reasons(await send(id, 6)).every((r) => r === null));
    await put(owner, null, {});
    await t.prisma.whatsapp_sessions.updateMany({ where: { whatsapp_account_id: id }, data: { status: 'DISCONNECTED' } });
    assert.equal(reasons(await send(id, 4, { who: customer(2) })).at(-1), 'flood_paused');
    assert.equal((await notices()).length, 0);
  });
});

describe('spam protection: per WhatsApp number', () => {
  it('own limits on one number, shared ones on the other; the same person is counted per number', async () => {
    const { gw, owner, id: a } = await setup();
    const { id: b } = await connectedAccount(t, gw, { phone: '21698000001', owner });
    assert.equal((await post(owner, path(owner, b, '/own'))).status, 201);
    assert.equal((await put(owner, b, { maxPerMinute: 5 })).status, 200);

    assert.equal(reasons(await send(a, 4)).at(-1), 'flood_paused');
    assert.deepEqual(reasons(await send(b, 6)), [null, null, null, null, null, 'flood_paused']);

    const all = (await owner.agent.get(path(owner))).body;
    assert.deepEqual(all.numbers.map((n) => [n.usesShared, n.settings.maxPerMinute]), [[true, 3], [false, 5]]);
    const back = await owner.agent.delete(path(owner, b, '/own')).set('X-CSRF-Token', owner.csrf);
    assert.equal(back.body.settings.maxPerMinute, 3);
    assert.equal(back.body.scope.usesShared, true);
  });

  it('whole number over its limit: AI is off for the extra messages, on that number only; paused spam does not count', async () => {
    const { gw, owner, id: a } = await setup({ numberMaxPerMinute: 10 });
    const { id: b } = await connectedAccount(t, gw, { phone: '21698000001', owner });
    await send(a, 20, { who: customer(50) }); // 3 forwarded, 17 paused
    const events = [];
    for (let i = 1; i <= 8; i += 1) events.push((await send(a, 1, { who: customer(i) }))[0].event);
    const ai = await Promise.all(events.map(async (e) => (await deliveredPayload(e)).settings.ai.enabled));
    assert.deepEqual(ai, [true, true, true, true, true, true, true, false]);
    const [onB] = await send(b, 1);
    assert.equal((await deliveredPayload(onB.event)).settings.ai.enabled, true);
  });

  it("the bot's reply cap is per number: a busy number does not block the others", async () => {
    const { gw, owner, id: a } = await setup();
    const { id: b } = await connectedAccount(t, gw, { phone: '21698000001', owner });
    const reply = (r, key) => request(t.internalApp).post('/internal/v1/messages/send')
      .set('Authorization', `Bearer ${env.N8N_INTERNAL_API_KEY}`)
      .set('X-Context-Token', issueContextToken(env.CONTEXT_TOKEN_SECRET, {
        businessId: r.businessId, conversationId: r.conversation.id, customerId: r.customer.id, eventId: r.event.id,
      }))
      .set('Idempotency-Key', key)
      .send({ type: 'text', text: 'hi', automation_source: 'faq' });
    let last;
    for (let c = 1; c <= 13; c += 1) {
      const [r] = await send(a, 1, { who: customer(c) });
      for (let i = 0; i < 5; i += 1) last = await reply(r, `flood-test-${c}-${i}`);
    }
    assert.equal(last.status, 429, '65 replies in a minute on one number');
    const [onB] = await send(b, 1);
    assert.equal((await reply(onB, 'flood-test-other')).status, 202);
  });
});

describe('spam protection: marked spammers', () => {
  const list = async (u, accountId) => (await u.agent.get(`/api/v1/businesses/${u.businessId}/flood-settings/spammers${accountId ? `?accountId=${accountId}` : ''}`)).body.items;
  const inbox = async (u, query) => (await u.agent.get(`${inboxBase(u)}?${query}`)).body;

  it('a flood marks the customer on that number only; the list and the inbox filter show them', async () => {
    const { gw, owner, id: a } = await setup();
    const { id: b } = await connectedAccount(t, gw, { phone: '21698000001', owner });
    const [spam] = await send(a, 5);
    await send(a, 1, { who: customer(2, 'Leila') });
    await send(b, 1); // the same person, quiet on the other number

    const all = await list(owner);
    assert.deepEqual(all.map((s) => [s.name, s.accountId, s.source, s.floodCount, s.conversationId]), [['Sami', a, 'auto', 1, spam.conversation.id]]);
    assert.ok(all[0].lastFloodAt);
    assert.equal((await list(owner, a)).length, 1);
    assert.equal((await list(owner, b)).length, 0);

    const filtered = await inbox(owner, 'spam=true');
    assert.deepEqual(filtered.items.map((c) => c.id), [spam.conversation.id]);
    assert.equal(filtered.items[0].customer.spam.source, 'auto');
    assert.equal(filtered.counts.spammers, 1);
    assert.equal((await inbox(owner, `accountId=${b}`)).counts.spammers, 0);
    assert.equal((await inbox(owner, 'status=open')).items.length, 3);
  });

  it('unmark, mark by hand, and marked again by the next flood; the bot still answers a marked customer', async () => {
    const { owner, id } = await setup();
    const [r] = await send(id, 4);
    const spam = (value) => post(owner, `${conv(owner, r)}/spam`, { spam: value });
    assert.equal((await spam(false)).body.conversation.customer.spam, null);
    assert.equal((await list(owner)).length, 0);

    await post(owner, `${conv(owner, r)}/unpause-bot`);
    assert.equal((await spam(true)).body.conversation.customer.spam.source, 'member');
    assert.equal((await spam(true)).status, 200, 'twice is harmless');
    await new Promise((x) => setTimeout(x, 5));
    assert.deepEqual(reasons(await send(id, 1)), [null], 'only a label');

    await spam(false);
    await send(id, 4);
    const [again] = await list(owner);
    assert.deepEqual([again.source, again.floodCount], ['auto', 2]);
    const history = (await owner.agent.get(`${conv(owner, r)}/history`)).body.items;
    assert.deepEqual(history.map((h) => h.action), ['bot_paused', 'unmarked_spam', 'marked_spam', 'bot_unpaused', 'unmarked_spam', 'bot_paused']);
  });

  it('another business sees and changes nothing', async () => {
    const { id } = await setup();
    const [r] = await send(id, 4);
    const stranger = await registerUser(t.app);
    assert.equal((await list(stranger)).length, 0);
    assert.equal((await post(stranger, `${conv(stranger, r)}/spam`, { spam: false })).status, 404);
  });
});

describe('spam protection: settings', () => {
  it('defaults, validation, and access', async () => {
    const owner = await registerUser(t.app);
    const res = await owner.agent.get(path(owner));
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.settings, { enabled: true, maxPerMinute: 10, maxPerHour: 60, pauseMinutes: 15, sendNotice: true, messages: {}, numberMaxPerMinute: 60 });
    assert.ok(res.body.defaults.fr);
    for (const bad of [{ maxPerMinute: 2 }, { maxPerMinute: 50, maxPerHour: 20 }, { pauseMinutes: 0 }, { extra: 1 }]) {
      assert.equal((await put(owner, null, bad)).status, 422, JSON.stringify(bad));
    }
    const stranger = await registerUser(t.app);
    assert.equal((await stranger.agent.get(path(owner))).status, 404);
  });
});
