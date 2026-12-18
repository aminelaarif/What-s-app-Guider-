// M6: the conversations inbox (list, search, thread, read, status, media, tenancy).
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp, registerUser, waitFor } from '../helpers/testApp.js';
import { connectedAccount, gatewayMessage, customer, inboundService, inboxBase } from '../helpers/whatsapp.js';

let t;
let inbound;
before(async () => { t = await setupTestApp(); inbound = inboundService(t); });
after(async () => { await t.close(); });
beforeEach(async () => { await t.reset(); });

const csrf = (u) => ({ 'X-CSRF-Token': u.csrf });
const at = (minutesAgo) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

describe('inbox list', () => {
  it('lists conversations newest first, with the customer and unread count', async () => {
    const gw = await t.startFakeGateway();
    const { owner, id } = await connectedAccount(t, gw);
    await inbound.storeIncoming(gatewayMessage(id, { customer: customer(1, 'Older'), body: 'first', timestamp: at(10) }));
    await inbound.storeIncoming(gatewayMessage(id, { customer: customer(2, 'Newer'), body: 'second', timestamp: at(1) }));

    const res = await owner.agent.get(inboxBase(owner));
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.items.map((c) => c.customer.name), ['Newer', 'Older']);
    assert.equal(res.body.items[0].unreadCount, 1);
    assert.equal(res.body.items[0].lastMessagePreview, 'second');
    assert.equal(res.body.unreadTotal, 2);
    assert.equal(res.body.nextCursor, null);
  });

  it('pages with a cursor without gaps or repeats', async () => {
    const gw = await t.startFakeGateway();
    const { owner, id } = await connectedAccount(t, gw);
    for (let i = 0; i < 7; i += 1) {
      await inbound.storeIncoming(gatewayMessage(id, { customer: customer(i), timestamp: at(i) }));
    }
    const seen = [];
    let cursor = null;
    do {
      const res = await owner.agent.get(inboxBase(owner)).query({ limit: 3, ...(cursor ? { cursor } : {}) });
      assert.equal(res.status, 200);
      seen.push(...res.body.items.map((c) => c.customer.name));
      cursor = res.body.nextCursor;
    } while (cursor);
    assert.deepEqual(seen, Array.from({ length: 7 }, (_, i) => `Customer ${i}`));
    const bad = await owner.agent.get(inboxBase(owner)).query({ cursor: 'not-a-cursor' });
    assert.equal(bad.status, 400);
  });

  it('filters by status and unread', async () => {
    const gw = await t.startFakeGateway();
    const { owner, id } = await connectedAccount(t, gw);
    const a = await inbound.storeIncoming(gatewayMessage(id, { customer: customer(1, 'Resolved one') }));
    const b = await inbound.storeIncoming(gatewayMessage(id, { customer: customer(2, 'Read one') }));
    await inbound.storeIncoming(gatewayMessage(id, { customer: customer(3, 'Unread one') }));
    await owner.agent.patch(`${inboxBase(owner)}/${a.conversation.id}`).set(csrf(owner)).send({ status: 'resolved' });
    await owner.agent.post(`${inboxBase(owner)}/${b.conversation.id}/read`).set(csrf(owner)).send({});

    const names = async (query) => (await owner.agent.get(inboxBase(owner)).query(query)).body.items.map((c) => c.customer.name).sort();
    assert.deepEqual(await names({}), ['Read one', 'Unread one']);
    assert.deepEqual(await names({ status: 'resolved' }), ['Resolved one']);
    assert.deepEqual(await names({ status: 'all' }), ['Read one', 'Resolved one', 'Unread one']);
    assert.deepEqual(await names({ unread: 'true' }), ['Unread one']);
  });

  it('searches by name, phone number and message text (Arabic too)', async () => {
    const gw = await t.startFakeGateway();
    const { owner, id } = await connectedAccount(t, gw);
    await inbound.storeIncoming(gatewayMessage(id, { customer: customer(11, 'Sami Ben Ali'), body: 'Bonjour' }));
    await inbound.storeIncoming(gatewayMessage(id, { customer: customer(22, 'Lina'), body: 'نحب نحجز ملعب غدوة' }));
    await inbound.storeIncoming(gatewayMessage(id, { customer: customer(33, 'Youssef'), body: 'prix 100% ?' }));

    const search = async (q) => (await owner.agent.get(inboxBase(owner)).query({ q })).body.items.map((c) => c.customer.name);
    assert.deepEqual(await search('ben ali'), ['Sami Ben Ali']);
    assert.deepEqual(await search('+216 5500 0022'), ['Lina'], 'spaces and + are ignored');
    assert.deepEqual(await search('ملعب'), ['Lina']);
    assert.deepEqual(await search('100%'), ['Youssef'], '% is searched literally');
    assert.deepEqual(await search('nobody'), []);
  });
});

describe('thread', () => {
  it('returns messages newest first, page by page, with the agent name on replies', async () => {
    const gw = await t.startFakeGateway();
    const { owner, id } = await connectedAccount(t, gw);
    let conversationId;
    for (let i = 0; i < 5; i += 1) {
      const r = await inbound.storeIncoming(gatewayMessage(id, { body: `m${i}`, timestamp: at(10 - i) }));
      conversationId = r.conversation.id;
    }
    const sent = await owner.agent.post(`${inboxBase(owner)}/${conversationId}/messages`).set(csrf(owner)).send({ body: 'reply' });
    assert.equal(sent.status, 201);
    assert.equal(sent.body.message.senderName, 'Test User');

    const first = await owner.agent.get(`${inboxBase(owner)}/${conversationId}/messages`).query({ limit: 4 });
    assert.deepEqual(first.body.items.map((m) => m.body), ['reply', 'm4', 'm3', 'm2']);
    const second = await owner.agent.get(`${inboxBase(owner)}/${conversationId}/messages`).query({ limit: 4, cursor: first.body.nextCursor });
    assert.deepEqual(second.body.items.map((m) => m.body), ['m1', 'm0']);
    assert.equal(second.body.nextCursor, null);
  });

  it('mark as read resets unread for everyone', async () => {
    const gw = await t.startFakeGateway();
    const { owner, id } = await connectedAccount(t, gw);
    const r = await inbound.storeIncoming(gatewayMessage(id));
    await inbound.storeIncoming(gatewayMessage(id));
    const res = await owner.agent.post(`${inboxBase(owner)}/${r.conversation.id}/read`).set(csrf(owner)).send({});
    assert.equal(res.status, 200);
    assert.equal(res.body.conversation.unreadCount, 0);
    assert.equal((await owner.agent.get(inboxBase(owner))).body.unreadTotal, 0);
  });

  it('changes status, and refuses to reopen when the customer has a newer open conversation', async () => {
    const gw = await t.startFakeGateway();
    const { owner, id } = await connectedAccount(t, gw);
    const first = await inbound.storeIncoming(gatewayMessage(id));
    const url = `${inboxBase(owner)}/${first.conversation.id}`;
    assert.equal((await owner.agent.patch(url).set(csrf(owner)).send({ status: 'pending' })).body.conversation.status, 'pending');
    const resolved = await owner.agent.patch(url).set(csrf(owner)).send({ status: 'resolved' });
    assert.ok(resolved.body.conversation.resolvedAt);
    await inbound.storeIncoming(gatewayMessage(id)); // opens a new conversation
    const reopen = await owner.agent.patch(url).set(csrf(owner)).send({ status: 'open' });
    assert.equal(reopen.status, 409);
    assert.equal(reopen.body.error.code, 'ALREADY_OPEN');
    const invalid = await owner.agent.patch(url).set(csrf(owner)).send({ status: 'deleted' });
    assert.equal(invalid.status, 422);
  });

  it('lets agents read and reply too', async () => {
    const gw = await t.startFakeGateway();
    const { owner, id } = await connectedAccount(t, gw);
    const agent = await registerUser(t.app);
    const membership = await t.prisma.business_members.findFirst({ where: { business_id: agent.businessId } });
    await t.prisma.business_members.create({ data: { business_id: owner.businessId, user_id: membership.user_id, role: 'agent' } });
    const r = await inbound.storeIncoming(gatewayMessage(id));
    const list = await agent.agent.get(inboxBase(owner));
    assert.equal(list.status, 200);
    assert.equal(list.body.items.length, 1);
    const reply = await agent.agent.post(`${inboxBase(owner)}/${r.conversation.id}/messages`).set(csrf(agent)).send({ body: 'Ahla' });
    assert.equal(reply.status, 201);
  });
});

describe('media', () => {
  it('serves a downloaded photo to members, with safe headers', async () => {
    const gw = await t.startFakeGateway();
    const { owner, id } = await connectedAccount(t, gw);
    gw.provider.simulateIncoming(id, { type: 'image', body: 'Look' });
    const msg = await waitFor(() => t.prisma.messages.findFirst({ where: { whatsapp_account_id: id, type: 'image' } }), { message: 'image stored' });
    assert.equal(msg.media.downloadStatus, 'stored');

    const thread = await owner.agent.get(`${inboxBase(owner)}/${msg.conversation_id}/messages`);
    const dto = thread.body.items[0];
    assert.equal(dto.media.downloadStatus, 'stored');
    assert.equal(dto.media.storageKey, undefined, 'storage keys never leave the API');

    const file = await owner.agent.get(`${inboxBase(owner)}/${msg.conversation_id}/messages/${msg.id}/media`).buffer(true);
    assert.equal(file.status, 200);
    assert.equal(file.headers['content-type'], 'image/png');
    assert.match(file.headers['content-disposition'], /^inline/);
    assert.equal(file.headers['x-content-type-options'], 'nosniff');
    assert.ok(file.body.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])));
  });

  it('serves non-media files as downloads only', async () => {
    const gw = await t.startFakeGateway();
    const { owner, id } = await connectedAccount(t, gw);
    gw.provider.simulateIncoming(id, { type: 'image' });
    const msg = await waitFor(() => t.prisma.messages.findFirst({ where: { whatsapp_account_id: id, type: 'image' } }), { message: 'image' });
    await t.prisma.messages.updateMany({ where: { id: msg.id }, data: { media: { ...msg.media, mimetype: 'text/html', filename: '../evil".html' } } });
    const file = await owner.agent.get(`${inboxBase(owner)}/${msg.conversation_id}/messages/${msg.id}/media`);
    assert.equal(file.headers['content-type'], 'application/octet-stream');
    assert.match(file.headers['content-disposition'], /^attachment; filename\*=UTF-8''\.\._evil_\.html$/);
  });

  it('says when a file was not downloaded', async () => {
    const gw = await t.startFakeGateway();
    const { owner, id } = await connectedAccount(t, gw);
    const r = await inbound.storeIncoming(gatewayMessage(id, { type: 'video', body: null, media: { mimetype: 'video/mp4', filename: null, size: 90_000_000, downloadStatus: 'too_large' } }));
    const res = await owner.agent.get(`${inboxBase(owner)}/${r.conversation.id}/messages/${r.message.id}/media`);
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'MEDIA_NOT_AVAILABLE');
  });
});

describe('tenant isolation', () => {
  it('another business gets 404 for conversations, messages and media', async () => {
    const gw = await t.startFakeGateway();
    const { owner, id } = await connectedAccount(t, gw);
    gw.provider.simulateIncoming(id, { type: 'image' });
    const msg = await waitFor(() => t.prisma.messages.findFirst({ where: { whatsapp_account_id: id } }), { message: 'message' });
    const stranger = await registerUser(t.app);
    const own = inboxBase(stranger);
    const paths = [
      `${own}/${msg.conversation_id}`,
      `${own}/${msg.conversation_id}/messages`,
      `${own}/${msg.conversation_id}/messages/${msg.id}/media`,
    ];
    for (const path of paths) assert.equal((await stranger.agent.get(path)).status, 404, path);
    assert.equal((await stranger.agent.post(`${own}/${msg.conversation_id}/read`).set(csrf(stranger)).send({})).status, 404);
    assert.equal((await stranger.agent.post(`${own}/${msg.conversation_id}/messages`).set(csrf(stranger)).send({ body: 'x' })).status, 404);
    assert.equal((await stranger.agent.get(inboxBase(owner))).status, 404, 'not a member of that business');
    assert.equal((await stranger.agent.get(own)).body.items.length, 0);
  });
});
