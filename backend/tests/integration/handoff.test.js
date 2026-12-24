// M12: human handoff and assignments. Agent replies stop the bot, the 409
// guard, resume, assign rules, the team (agent role), the automation's
// handoff (workflow 70), per-number handoff settings and auto-resume.
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { setupTestApp, registerUser, uniqueEmail, waitFor, STRONG_PASSWORD } from '../helpers/testApp.js';
import { connectedAccount, customer, deliveredPayload, gatewayMessage, inboundService, inboxBase } from '../helpers/whatsapp.js';
import { env } from '../../src/config/env.js';
import { issueContextToken } from '../../src/lib/contextToken.js';
import { resumeDueConversations } from '../../src/modules/handoff/handoff.service.js';

let t;
let inbound;
before(async () => { t = await setupTestApp(); inbound = inboundService(t); });
after(async () => { await t.close(); });
beforeEach(async () => { await t.reset(); });

const KEY = () => env.N8N_INTERNAL_API_KEY;
const tokenFor = (r) => issueContextToken(env.CONTEXT_TOKEN_SECRET, {
  businessId: r.businessId, conversationId: r.conversation.id, customerId: r.customer.id, eventId: r.event?.id ?? null,
});
const internal = (path, token, key) => {
  const req = request(t.internalApp).post(`/internal/v1${path}`).set('Authorization', `Bearer ${KEY()}`).set('X-Context-Token', token);
  if (key) req.set('Idempotency-Key', key);
  return req;
};
const autoSend = (token, key, text = 'Bot answer') => internal('/messages/send', token, key).send({ type: 'text', text, automation_source: 'faq' });

const post = (u, path, body = {}) => u.agent.post(path).set('X-CSRF-Token', u.csrf).send(body);
const patch = (u, path, body) => u.agent.patch(path).set('X-CSRF-Token', u.csrf).send(body);
const put = (u, path, body) => u.agent.put(path).set('X-CSRF-Token', u.csrf).send(body);
const conv = (u, r) => `${inboxBase(u)}/${r.conversation.id}`;
const membersPath = (u) => `/api/v1/businesses/${u.businessId}/members`;
const settingsPath = (u, accountId) => `/api/v1/businesses/${u.businessId}/handoff-settings${accountId ? `?accountId=${accountId}` : ''}`;

async function login(email, password = STRONG_PASSWORD) {
  const agent = request.agent(t.app);
  const res = await agent.post('/api/v1/auth/login').send({ email, password });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { agent, csrf: res.body.csrfToken };
}

// Owner adds a member with a new account; returns them logged in.
async function addMember(owner, role = 'agent', name = 'Agent One') {
  const email = uniqueEmail(role);
  const res = await post(owner, membersPath(owner), { email, fullName: name, role, password: STRONG_PASSWORD });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const session = await login(email);
  return { ...session, businessId: owner.businessId, memberId: res.body.member.id, email };
}

async function setup({ phone = '21698000000', who = customer(1, 'Sami'), gw: existingGw, owner } = {}) {
  const gw = existingGw ?? (await t.startFakeGateway());
  const { owner: o, id } = await connectedAccount(t, gw, { phone, owner });
  const r = await inbound.storeIncoming(gatewayMessage(id, { customer: who, body: 'Aslema' }));
  return { gw, owner: o, accountId: id, r, token: tokenFor(r) };
}
const row = (r) => t.prisma.conversations.findFirst({ where: { id: r.conversation.id } });
const ownerMember = async (u) => (await t.prisma.business_members.findFirst({ where: { business_id: u.businessId, role: 'owner' } })).id;

describe('handoff: agent replies stop the bot', () => {
  it('reply → human mode + assigned; automation gets 409; new messages are not sent to n8n; resume → bot again', async () => {
    const { gw, owner, accountId, r, token } = await setup();
    assert.equal((await autoSend(token, 'evt-a:faq')).status, 202, 'bot answers while in bot mode');

    const reply = await post(owner, `${conv(owner, r)}/messages`, { body: 'Hello, Amine here' }).set('Idempotency-Key', 'agent-reply-0001');
    assert.equal(reply.status, 201);
    let c = await row(r);
    assert.equal(c.handling_mode, 'human');
    assert.equal(c.handoff_reason, 'agent_replied');
    assert.equal(c.assigned_member_id, await ownerMember(owner));

    const blocked = await autoSend(token, 'evt-b:faq');
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error.code, 'CONVERSATION_IN_HUMAN_MODE');

    const next = await inbound.storeIncoming(gatewayMessage(accountId, { customer: customer(1, 'Sami'), body: 'merci' }));
    assert.equal(next.event.status, 'skipped');
    assert.equal(next.event.skip_reason, 'human_mode');

    const detail = await owner.agent.get(conv(owner, r));
    assert.equal(detail.body.conversation.handlingMode, 'human');
    assert.equal(detail.body.conversation.assigneeName, 'Test User');

    const resumed = await post(owner, `${conv(owner, r)}/resume-automation`);
    assert.equal(resumed.status, 200);
    assert.equal(resumed.body.conversation.handlingMode, 'bot');
    c = await row(r);
    assert.deepEqual(c.automation_state, {});
    assert.equal(c.assigned_member_id, await ownerMember(owner), 'the assignee stays for the record');
    assert.equal((await autoSend(token, 'evt-c:faq')).status, 202, 'bot answers again');
    const again = await inbound.storeIncoming(gatewayMessage(accountId, { customer: customer(1, 'Sami'), body: 'prix?' }));
    assert.equal(again.event.status, 'pending');

    const history = await owner.agent.get(`${conv(owner, r)}/history`);
    assert.deepEqual(history.body.items.map((h) => h.action), ['returned_to_bot', 'assigned', 'handoff_to_human']);
    assert.equal(history.body.items[2].note, 'agent_replied');
    assert.equal(history.body.items[1].memberName, 'Test User');
    await gw.stop();
  });

  it('take over without replying, twice is harmless; a resolved conversation must be reopened first', async () => {
    const { owner, r, token } = await setup();
    const first = await post(owner, `${conv(owner, r)}/handoff`, { reason: 'VIP customer' });
    assert.equal(first.status, 200);
    assert.equal(first.body.conversation.handlingMode, 'human');
    assert.equal(first.body.conversation.handoffReason, 'VIP customer');
    assert.equal((await post(owner, `${conv(owner, r)}/handoff`)).status, 200);
    assert.equal((await t.prisma.conversation_assignments.count({ where: { action: 'handoff_to_human' } })), 1);
    assert.equal((await autoSend(token, 'evt-d:faq')).status, 409);

    await post(owner, `${conv(owner, r)}/resume-automation`);
    await patch(owner, conv(owner, r), { status: 'resolved' });
    const resolved = await post(owner, `${conv(owner, r)}/handoff`);
    assert.equal(resolved.status, 409);
    assert.equal(resolved.body.error.code, 'CONVERSATION_RESOLVED');
    const statusLine = await t.prisma.conversation_assignments.findFirst({ where: { action: 'status_changed' } });
    assert.equal(statusLine.to_value, 'resolved');
  });
});

describe('handoff: team and agent role', () => {
  it('owner adds an agent; the agent works in the inbox but not in settings', async () => {
    const { owner, r } = await setup();
    const agent = await addMember(owner, 'agent', 'Leila');

    const list = await owner.agent.get(membersPath(owner));
    assert.deepEqual(list.body.items.map((m) => m.role), ['owner', 'agent']);
    assert.equal(list.body.items[1].name, 'Leila');
    assert.equal((await agent.agent.get(membersPath(owner))).status, 200, 'agents see the team (to assign)');

    assert.equal((await agent.agent.get(inboxBase(owner))).status, 200);
    assert.equal((await patch(agent, `/api/v1/businesses/${owner.businessId}`, { name: 'Hacked' })).status, 403);
    assert.equal((await put(agent, settingsPath(owner), { sendMessage: false, messages: {}, autoResumeHours: null })).status, 403);
    assert.equal((await post(agent, membersPath(owner), { email: uniqueEmail(), fullName: 'X Y', role: 'agent', password: STRONG_PASSWORD })).status, 403);

    // The agent replies: they get the conversation.
    await post(agent, `${conv(owner, r)}/messages`, { body: 'Leila here' }).set('Idempotency-Key', 'agent-reply-0002');
    assert.equal((await row(r)).assigned_member_id, agent.memberId);

    // Agents can only take conversations for themselves or let go of their own.
    const ownerId = await ownerMember(owner);
    assert.equal((await post(agent, `${conv(owner, r)}/assign`, { memberId: ownerId })).status, 403);
    assert.equal((await post(agent, `${conv(owner, r)}/assign`, { memberId: null })).status, 200);
    assert.equal((await post(agent, `${conv(owner, r)}/assign`, { memberId: agent.memberId })).status, 200);
    // The owner can assign anyone.
    const toOwner = await post(owner, `${conv(owner, r)}/assign`, { memberId: ownerId });
    assert.equal(toOwner.status, 200);
    assert.equal(toOwner.body.conversation.assignedMemberId, ownerId);
    assert.equal((await post(agent, `${conv(owner, r)}/assign`, { memberId: null })).status, 403, "can't unassign someone else");
  });

  it('roles: admins manage agents only, nobody changes the owner or themselves', async () => {
    const { owner } = await setup();
    const admin = await addMember(owner, 'admin', 'Admin Person');
    const agent = await addMember(owner, 'agent', 'Agent Person');
    const ownerId = await ownerMember(owner);

    assert.equal((await post(admin, membersPath(owner), { email: uniqueEmail(), fullName: 'New Admin', role: 'admin', password: STRONG_PASSWORD })).status, 403);
    assert.equal((await post(admin, membersPath(owner), { email: uniqueEmail(), fullName: 'New Agent', role: 'agent', password: STRONG_PASSWORD })).status, 201);
    assert.equal((await patch(admin, `${membersPath(owner)}/${agent.memberId}`, { role: 'admin' })).status, 403, 'admin cannot promote');
    assert.equal((await patch(admin, `${membersPath(owner)}/${ownerId}`, { isActive: false })).status, 403);
    assert.equal((await patch(owner, `${membersPath(owner)}/${ownerId}`, { role: 'agent' })).status, 403, 'not yourself');
    assert.equal((await patch(owner, `${membersPath(owner)}/${agent.memberId}`, { role: 'admin' })).status, 200);

    // Weak password and duplicates are refused.
    const weak = await post(owner, membersPath(owner), { email: uniqueEmail(), fullName: 'Weak', role: 'agent', password: 'short' });
    assert.equal(weak.status, 422);
    const dup = await post(owner, membersPath(owner), { email: agent.email, role: 'agent' });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error.code, 'ALREADY_MEMBER');
  });

  it('an existing account joins without a new password; removing a member frees their conversations and their access', async () => {
    const { gw, owner, r } = await setup();
    const other = await registerUser(t.app, { businessName: 'Their own club' });
    const added = await post(owner, membersPath(owner), { email: other.payload.email, role: 'agent' });
    assert.equal(added.status, 201);
    assert.equal(added.body.newAccount, false);
    const memberId = added.body.member.id;

    await post(owner, `${conv(owner, r)}/assign`, { memberId });
    assert.equal((await row(r)).assigned_member_id, memberId);
    assert.equal((await other.agent.get(inboxBase(owner))).status, 200);

    assert.equal((await patch(owner, `${membersPath(owner)}/${memberId}`, { isActive: false })).status, 200);
    assert.equal((await row(r)).assigned_member_id, null, 'back to unassigned');
    assert.equal((await other.agent.get(inboxBase(owner))).status, 404, 'no access any more');
    assert.equal((await post(owner, `${conv(owner, r)}/assign`, { memberId })).status, 422, 'a removed member cannot be assigned');

    // Brought back: same member row.
    const back = await post(owner, membersPath(owner), { email: other.payload.email, role: 'agent' });
    assert.equal(back.status, 201);
    assert.equal(back.body.member.id, memberId);
    await gw.stop();
  });

  it("a member of another business can't be assigned, and conversations stay separate", async () => {
    const a = await setup({ phone: '21698000001' });
    const b = await setup({ phone: '21698000002', who: customer(2, 'Other'), gw: a.gw });
    const bOwner = await ownerMember(b.owner);
    assert.equal((await post(a.owner, `${conv(a.owner, a.r)}/assign`, { memberId: bOwner })).status, 422);
    assert.equal((await post(a.owner, `${inboxBase(a.owner)}/${b.r.conversation.id}/handoff`)).status, 404);
    assert.equal((await post(a.owner, `${inboxBase(a.owner)}/${b.r.conversation.id}/resume-automation`)).status, 404);
    assert.equal((await a.owner.agent.get(`${inboxBase(a.owner)}/${b.r.conversation.id}/history`)).status, 404);
  });
});

describe('handoff: inbox filters', () => {
  it('filters by who answers and who has it, with counts', async () => {
    const gw = await t.startFakeGateway();
    const { owner, id } = await connectedAccount(t, gw);
    const agent = await addMember(owner);
    const rs = [];
    for (let i = 1; i <= 3; i++) rs.push(await inbound.storeIncoming(gatewayMessage(id, { customer: customer(i), body: 'hi' })));
    await post(owner, `${conv(owner, rs[0])}/handoff`, { assignToMe: false }); // needs a person
    await post(agent, `${conv(owner, rs[1])}/handoff`); // the agent's

    const ids = async (u, qs) => (await u.agent.get(`${inboxBase(owner)}?${qs}`)).body.items.map((c) => c.id).sort();
    assert.deepEqual(await ids(owner, 'mode=human'), [rs[0].conversation.id, rs[1].conversation.id].sort());
    assert.deepEqual(await ids(owner, 'mode=human&assigned=none'), [rs[0].conversation.id]);
    assert.deepEqual(await ids(agent, 'assigned=me'), [rs[1].conversation.id]);
    assert.deepEqual(await ids(owner, 'mode=bot'), [rs[2].conversation.id]);
    assert.deepEqual(await ids(owner, `assigned=${agent.memberId}`), [rs[1].conversation.id]);
    assert.equal((await owner.agent.get(`${inboxBase(owner)}?assigned=someone`)).status, 422);

    const counts = (await agent.agent.get(inboxBase(owner))).body.counts;
    assert.deepEqual(counts, { needsPerson: 1, human: 2, mine: 1, spammers: 0 });
    await gw.stop();
  });
});

describe('handoff: the automation hands over (workflow 70)', () => {
  const handoff = (token, key, body) => internal('/conversation/handoff', token, key).send(body);

  it("while the number is away, it says when a person answers instead of \"shortly\"", async () => {
    const { owner, r, token } = await setup();
    const away = (manualAway, accountId) => put(owner, `/api/v1/businesses/${owner.businessId}/availability/away${accountId ? `?accountId=${accountId}` : ''}`, {
      manualAway, repliesWhenClosed: true, awayIntervalMinutes: 240, messages: [],
    });
    const textFor = async (key) => {
      const res = await handoff(token, key, { reason: 'keyword', language: 'en' });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      await post(owner, `${conv(owner, r)}/resume-automation`);
      return (await t.prisma.messages.findFirst({ where: { id: res.body.message_id } })).body;
    };
    assert.equal((await away({ on: true, until: new Date(Date.now() + 2 * 3600_000).toISOString() })).status, 200);
    assert.match(await textFor('evt-1:handoff'), /team is away.* when we’re back, (today|tomorrow) at \d\d:\d\d\.$/);
    await away({ on: true, until: null });
    assert.match(await textFor('evt-2:handoff'), /as soon as we’re back\.$/);
    // Per number: this one is not away, whatever the shared settings say.
    await away({ on: false, until: null }, r.conversation.whatsapp_account_id);
    assert.match(await textFor('evt-3:handoff'), /shortly/);
  });

  it('sends the confirmation in the customer language and switches, once', async () => {
    const { owner, r, token } = await setup();
    await t.prisma.customers.updateMany({ where: { id: r.customer.id }, data: { language: 'fr' } });
    assert.equal((await handoff(token, null, { reason: 'keyword' })).status, 400, 'needs an Idempotency-Key');

    const res = await handoff(token, 'evt-h:handoff', { reason: 'keyword:Talk to someone' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.handed_off, true);
    assert.equal(res.body.message_sent, true);
    const msg = await t.prisma.messages.findFirst({ where: { id: res.body.message_id } });
    assert.equal(msg.automation_source, 'handoff');
    assert.match(msg.body, /Un membre de notre équipe/);
    const c = await row(r);
    assert.equal(c.handling_mode, 'human');
    assert.equal(c.handoff_reason, 'keyword:Talk to someone');
    assert.equal(c.assigned_member_id, null, 'waits for someone to take it');
    const line = await t.prisma.conversation_assignments.findFirst({ where: { action: 'handoff_to_human' } });
    assert.equal(line.actor_type, 'automation');

    const retry = await handoff(token, 'evt-h:handoff', { reason: 'keyword:Talk to someone' });
    assert.equal(retry.body.duplicate, true);
    assert.equal(retry.body.message_id, res.body.message_id);
    const second = await handoff(token, 'evt-i:handoff', { reason: 'keyword' });
    assert.equal(second.body.already_human, true);
    assert.equal(await t.prisma.messages.count({ where: { automation_source: 'handoff' } }), 1);

    const listed = await owner.agent.get(`${inboxBase(owner)}?mode=human&assigned=none`);
    assert.equal(listed.body.items.length, 1);
  });

  it('a handoff keyword rule: n8n gets it with action handoff; its own text is sent and counted', async () => {
    const { owner, accountId, r, token } = await setup();
    const rule = await post(owner, `/api/v1/businesses/${owner.businessId}/keyword-rules`, {
      name: 'Talk to someone', keywords: ['employee', 'موظف', 'conseiller'], actionType: 'handoff',
      replies: [{ language: 'ar-TN', body: 'باهي {{customer_name}}، واحد من الفريق باش يجاوبك.' }],
    });
    assert.equal(rule.status, 201, JSON.stringify(rule.body));
    const silent = await post(owner, `/api/v1/businesses/${owner.businessId}/keyword-rules`, {
      name: 'Agent please', keywords: ['agent'], actionType: 'handoff', replies: [], accountId,
    });
    assert.equal(silent.status, 201, 'a handoff rule needs no text');

    const { settings } = await deliveredPayload(r.event);
    const inSettings = settings.keyword_rules.find((x) => x.id === rule.body.id);
    assert.equal(inSettings.action, 'handoff');
    assert.deepEqual(inSettings.replies, { 'ar-TN': 'باهي Sami، واحد من الفريق باش يجاوبك.' });
    assert.equal(settings.keyword_rules.find((x) => x.id === silent.body.id).own_number, true);

    const res = await handoff(token, 'evt-j:handoff', { reason: 'keyword:Talk to someone', rule_id: rule.body.id, language: 'ar-TN' });
    const msg = await t.prisma.messages.findFirst({ where: { id: res.body.message_id } });
    assert.equal(msg.body, 'باهي Sami، واحد من الفريق باش يجاوبك.');
    assert.equal((await t.prisma.keyword_rules.findFirst({ where: { id: rule.body.id } })).hit_count, 1);

    // The rule without text: the number's handoff text is used.
    await post(owner, `${conv(owner, r)}/resume-automation`);
    const res2 = await handoff(token, 'evt-k:handoff', { reason: 'keyword:Agent please', rule_id: silent.body.id, language: 'en' });
    const msg2 = await t.prisma.messages.findFirst({ where: { id: res2.body.message_id } });
    assert.match(msg2.body, /A member of our team/);
  });

  it('per-number handoff settings: own text, shared text, no message', async () => {
    const gw = await t.startFakeGateway();
    const shop = await setup({ phone: '21698000001', gw });
    const courts = await setup({ phone: '21698000002', who: customer(2, 'Nour'), gw, owner: shop.owner });
    const owner = shop.owner;

    let res = await put(owner, settingsPath(owner), { sendMessage: true, messages: { 'ar-TN': 'Shared TN text', fr: 'Texte partagé' }, autoResumeHours: null });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.numbers.length, 2);
    assert.ok(res.body.numbers.every((n) => n.usesShared));

    res = await post(owner, `/api/v1/businesses/${owner.businessId}/handoff-settings/own?accountId=${courts.accountId}`);
    assert.equal(res.status, 201);
    assert.equal(res.body.settings.messages.fr, 'Texte partagé', 'own settings start as a copy');
    res = await put(owner, settingsPath(owner, courts.accountId), { sendMessage: true, messages: { 'ar-TN': 'Courts TN text' }, autoResumeHours: 2 });
    assert.equal(res.body.scope.hasOwn, true);
    assert.equal(res.body.settings.autoResumeHours, 2);

    const sent = async (s, key) => {
      const out = await handoff(s.token, key, { reason: 'test', language: 'ar-TN' });
      return out.body.message_id ? (await t.prisma.messages.findFirst({ where: { id: out.body.message_id } })).body : null;
    };
    assert.equal(await sent(shop, 'evt-l:handoff'), 'Shared TN text');
    assert.equal(await sent(courts, 'evt-m:handoff'), 'Courts TN text');
    const courtsRow = await row(courts.r);
    assert.ok(courtsRow.bot_resume_at > new Date(Date.now() + 110 * 60_000), 'auto-resume in 2 h on this number only');
    assert.equal((await row(shop.r)).bot_resume_at, null);

    // Shared settings: no message. The shop's next handoff switches silently.
    await put(owner, settingsPath(owner), { sendMessage: false, messages: {}, autoResumeHours: null });
    await post(owner, `${conv(owner, shop.r)}/resume-automation`);
    const silent = await handoff(shop.token, 'evt-n:handoff', { reason: 'test' });
    assert.equal(silent.body.handed_off, true);
    assert.equal(silent.body.message_sent, false);
    assert.equal((await row(shop.r)).handling_mode, 'human');

    // Back to shared: the number's own row is gone.
    await owner.agent.delete(`/api/v1/businesses/${owner.businessId}/handoff-settings/own?accountId=${courts.accountId}`).set('X-CSRF-Token', owner.csrf);
    const after = await owner.agent.get(settingsPath(owner, courts.accountId));
    assert.equal(after.body.scope.usesShared, true);
    assert.equal(after.body.settings.sendMessage, false);
    // Validation.
    assert.equal((await put(owner, settingsPath(owner), { sendMessage: true, messages: {}, autoResumeHours: 500 })).status, 422);
    assert.equal((await put(owner, settingsPath(owner), { sendMessage: true, messages: { xx: 'a' }, autoResumeHours: null })).status, 422);
    await gw.stop();
  });

  it('offline number: still hands over, without a message', async () => {
    const { gw, accountId, r, token } = await setup();
    await gw.provider.simulateUnlink(accountId);
    await waitFor(async () => (await t.prisma.whatsapp_sessions.findFirst({ where: { whatsapp_account_id: accountId } })).status === 'LOGGED_OUT', { message: 'logged out' });
    const res = await handoff(token, 'evt-o:handoff', { reason: 'test' });
    assert.equal(res.body.handed_off, true);
    assert.equal(res.body.message_sent, false);
    assert.equal(res.body.note, 'whatsapp_not_connected');
    assert.equal((await row(r)).handling_mode, 'human');
  });
});

describe('handoff: auto-resume', () => {
  it('gives conversations back to the bot when nobody answered in time; a reply pushes the time back', async () => {
    const { owner, r, token } = await setup();
    await put(owner, settingsPath(owner), { sendMessage: true, messages: {}, autoResumeHours: 1 });
    await post(owner, `${conv(owner, r)}/handoff`);
    let c = await row(r);
    assert.ok(c.bot_resume_at > new Date(Date.now() + 55 * 60_000));

    await t.prisma.conversations.updateMany({ where: { id: r.conversation.id }, data: { bot_resume_at: new Date(Date.now() - 60_000) } });
    await post(owner, `${conv(owner, r)}/messages`, { body: 'still here' }).set('Idempotency-Key', 'agent-reply-0003');
    c = await row(r);
    assert.ok(c.bot_resume_at > new Date(Date.now() + 55 * 60_000), 'a reply restarts the clock');
    assert.equal(await resumeDueConversations(t.broker), 0);

    await t.prisma.conversations.updateMany({ where: { id: r.conversation.id }, data: { bot_resume_at: new Date(Date.now() - 60_000) } });
    assert.equal(await resumeDueConversations(t.broker), 1);
    c = await row(r);
    assert.equal(c.handling_mode, 'bot');
    assert.equal(c.bot_resume_at, null);
    const line = await t.prisma.conversation_assignments.findFirst({ where: { action: 'returned_to_bot' } });
    assert.equal(line.actor_type, 'system');
    assert.equal(line.note, 'auto_resume');
    assert.equal((await autoSend(token, 'evt-p:faq')).status, 202);
  });
});
