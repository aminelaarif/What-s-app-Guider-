// M5: messages from the gateway are stored once, in the right business,
// with the right customer and conversation. Uses the fake provider.
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp, registerUser, waitFor } from '../helpers/testApp.js';
import { createInboundService } from '../../src/modules/messaging/inbound.service.js';
import { createLogger } from '../../src/lib/logger.js';

let t;
let service;
before(async () => {
  t = await setupTestApp();
  service = createInboundService({ broker: t.broker, logger: createLogger('test') });
});
after(async () => { await t.close(); });
beforeEach(async () => { await t.reset(); });

const base = (u) => `/api/v1/businesses/${u.businessId}/whatsapp`;
const sessionStatus = async (id) => (await t.prisma.whatsapp_sessions.findFirst({ where: { whatsapp_account_id: id } }))?.status;
const messages = (accountId) => t.prisma.messages.findMany({ where: { whatsapp_account_id: accountId }, orderBy: { provider_timestamp: 'asc' } });
const conversations = (businessId) => t.prisma.conversations.findMany({ where: { business_id: businessId }, orderBy: { created_at: 'asc' } });

async function connectedAccount(gw, phone = '21698000000') {
  const owner = await registerUser(t.app);
  const created = await owner.agent.post(`${base(owner)}/accounts`).set('X-CSRF-Token', owner.csrf).send({});
  const id = created.body.account.id;
  await owner.agent.post(`${base(owner)}/accounts/${id}/connect`).set('X-CSRF-Token', owner.csrf).send({});
  await waitFor(async () => (await sessionStatus(id)) === 'QR_PENDING', { message: 'QR' });
  await gw.provider.simulateScan(id, phone);
  await waitFor(async () => (await sessionStatus(id)) === 'CONNECTED', { message: 'connected' });
  return { owner, id };
}

// A message as the gateway sends it (after normalization).
function gatewayMessage(accountId, overrides = {}) {
  return {
    accountId,
    providerMessageId: `false_21655123456@c.us_${Math.random().toString(16).slice(2)}`,
    direction: 'inbound',
    senderType: 'customer',
    customer: { waId: '21655123456@c.us', phone: '+21655123456', profileName: 'Sami' },
    type: 'text',
    body: 'Aslema',
    media: null,
    quotedProviderMessageId: null,
    timestamp: new Date().toISOString(),
    ...overrides,
  };
}

describe('receiving a message', () => {
  it('creates the customer, opens a conversation and stores the message', async () => {
    const gw = await t.startFakeGateway();
    const { owner, id } = await connectedAccount(gw);

    gw.provider.simulateIncoming(id, { from: '21655123456', body: 'Aslema, 9adeh soum terrain?', profileName: 'Sami' });
    const [msg] = await waitFor(async () => { const rows = await messages(id); return rows.length ? rows : null; }, { message: 'message stored' });

    assert.equal(msg.business_id, owner.businessId);
    assert.equal(msg.direction, 'inbound');
    assert.equal(msg.sender_type, 'customer');
    assert.equal(msg.status, 'received');
    assert.equal(msg.body, 'Aslema, 9adeh soum terrain?');

    const customer = await t.prisma.customers.findFirst({ where: { business_id: owner.businessId } });
    assert.equal(customer.wa_id, '21655123456@c.us');
    assert.equal(customer.phone_number, '+21655123456');
    assert.equal(customer.profile_name, 'Sami');

    const [conv] = await conversations(owner.businessId);
    assert.equal(conv.customer_id, customer.id);
    assert.equal(conv.status, 'open');
    assert.equal(conv.handling_mode, 'bot');
    assert.equal(conv.unread_count, 1);
    assert.equal(conv.last_message_preview, 'Aslema, 9adeh soum terrain?');
    assert.ok(conv.last_inbound_at);
  });

  it('adds later messages to the same conversation and counts them as unread', async () => {
    const gw = await t.startFakeGateway();
    const { owner, id } = await connectedAccount(gw);
    gw.provider.simulateIncoming(id, { body: 'one' });
    gw.provider.simulateIncoming(id, { body: 'two' });
    gw.provider.simulateIncoming(id, { body: 'three', type: 'image' });
    await waitFor(async () => (await messages(id)).length === 3, { message: '3 messages' });

    const convs = await conversations(owner.businessId);
    assert.equal(convs.length, 1);
    assert.equal(convs[0].unread_count, 3);
    assert.equal((await t.prisma.customers.findMany({ where: { business_id: owner.businessId } })).length, 1);
    const image = (await messages(id)).find((m) => m.type === 'image');
    assert.equal(image.media.mimetype, 'image/png');
  });

  it('stores a reply typed on the business phone as outbound and resets unread', async () => {
    const gw = await t.startFakeGateway();
    const { owner, id } = await connectedAccount(gw);
    gw.provider.simulateIncoming(id, { from: '21655123456', body: 'hello' });
    await waitFor(async () => (await messages(id)).length === 1, { message: 'inbound' });
    // A second later, so the reply is the newest message.
    gw.provider.simulatePhoneReply(id, { to: '21655123456', body: 'Ahla bik', timestamp: Math.floor(Date.now() / 1000) + 1 });
    await waitFor(async () => (await messages(id)).length === 2, { message: 'phone reply' });

    const reply = (await messages(id)).find((m) => m.direction === 'outbound');
    assert.equal(reply.sender_type, 'phone');
    assert.equal(reply.status, 'sent');
    const [conv] = await conversations(owner.businessId);
    assert.equal(conv.unread_count, 0);
    assert.equal(conv.last_message_preview, 'Ahla bik');
    const customer = await t.prisma.customers.findFirst({ where: { business_id: owner.businessId } });
    assert.equal(customer.profile_name, 'Test customer', 'the reply does not overwrite the customer name');
  });
});

describe('duplicates and races', () => {
  it('stores a message delivered twice only once', async () => {
    const gw = await t.startFakeGateway();
    const { owner, id } = await connectedAccount(gw);
    const m = gatewayMessage(id);

    const first = await service.storeIncoming(m);
    const second = await service.storeIncoming(m);
    assert.equal(first.status, 'stored');
    assert.equal(first.isNewCustomer, true);
    assert.equal(second.status, 'duplicate');

    assert.equal((await messages(id)).length, 1);
    const [conv] = await conversations(owner.businessId);
    assert.equal(conv.unread_count, 1, 'the duplicate did not count as unread');
  });

  it('the same message from the gateway twice is stored once (queue + database)', async () => {
    const gw = await t.startFakeGateway();
    const { id } = await connectedAccount(gw);
    gw.provider.simulateIncoming(id, { id: 'SAMEID', body: 'hi' });
    gw.provider.simulateIncoming(id, { id: 'SAMEID', body: 'hi' });
    await waitFor(async () => (await messages(id)).length === 1, { message: 'stored' });
    await new Promise((r) => setTimeout(r, 300));
    assert.equal((await messages(id)).length, 1);
  });

  it('two first messages at the same time create one customer and one conversation', async () => {
    const gw = await t.startFakeGateway();
    const { owner, id } = await connectedAccount(gw);
    const results = await Promise.all(Array.from({ length: 5 }, () => service.storeIncoming(gatewayMessage(id))));
    assert.ok(results.every((r) => r.status === 'stored'));
    assert.equal(results.filter((r) => r.isNewCustomer).length, 1, 'exactly one message created the customer');
    assert.equal((await t.prisma.customers.findMany({ where: { business_id: owner.businessId } })).length, 1);
    const convs = await conversations(owner.businessId);
    assert.equal(convs.length, 1);
    assert.equal(convs[0].unread_count, 5);
  });

  it('an older message arriving late does not replace the preview', async () => {
    const gw = await t.startFakeGateway();
    const { owner, id } = await connectedAccount(gw);
    const now = Date.now();
    await service.storeIncoming(gatewayMessage(id, { body: 'newest', timestamp: new Date(now).toISOString() }));
    await service.storeIncoming(gatewayMessage(id, { body: 'older', timestamp: new Date(now - 60_000).toISOString() }));
    const [conv] = await conversations(owner.businessId);
    assert.equal(conv.last_message_preview, 'newest');
    assert.equal(conv.unread_count, 2);
  });
});

describe('conversations', () => {
  it('a message after "resolved" opens a new conversation', async () => {
    const gw = await t.startFakeGateway();
    const { owner, id } = await connectedAccount(gw);
    await service.storeIncoming(gatewayMessage(id));
    await t.prisma.conversations.updateMany({ where: { business_id: owner.businessId }, data: { status: 'resolved', resolved_at: new Date() } });
    const next = await service.storeIncoming(gatewayMessage(id));
    assert.equal(next.openedConversation, true);
    assert.equal(next.isNewCustomer, false);
    const convs = await conversations(owner.businessId);
    assert.equal(convs.length, 2);
    assert.equal(convs.filter((c) => c.status === 'open').length, 1);
  });

  it('shows a placeholder preview for media without a caption', async () => {
    const gw = await t.startFakeGateway();
    const { owner, id } = await connectedAccount(gw);
    await service.storeIncoming(gatewayMessage(id, { type: 'audio', body: null, media: { mimetype: 'audio/ogg', filename: null, size: 1200 } }));
    const [conv] = await conversations(owner.businessId);
    assert.equal(conv.last_message_preview, '[audio]');
  });
});

describe('safety', () => {
  it('drops messages for unknown accounts and invalid data', async () => {
    assert.equal((await service.storeIncoming(gatewayMessage('7d3e4f60-1b2c-4d5e-8f9a-0b1c2d3e4f50'))).status, 'unknown_account');
    assert.equal((await service.storeIncoming({ accountId: 'nope' })).status, 'invalid');
    assert.equal((await t.prisma.messages.findMany()).length, 0);
  });

  it('ignores "message yourself" on the business phone', async () => {
    const gw = await t.startFakeGateway();
    const { id } = await connectedAccount(gw, '21698000000');
    const r = await service.storeIncoming(gatewayMessage(id, { customer: { waId: '21698000000@c.us', phone: '+21698000000', profileName: null } }));
    assert.equal(r.status, 'self_chat');
  });

  it('keeps the same customer number separate between businesses', async () => {
    const gw = await t.startFakeGateway();
    const a = await connectedAccount(gw, '21698000001');
    const b = await connectedAccount(gw, '21698000002');
    await service.storeIncoming(gatewayMessage(a.id));
    await service.storeIncoming(gatewayMessage(b.id));
    const customers = await t.prisma.customers.findMany({ where: { wa_id: '21655123456@c.us' } });
    assert.equal(customers.length, 2);
    assert.notEqual(customers[0].business_id, customers[1].business_id);
    const aMessages = await t.prisma.messages.findMany({ where: { business_id: a.owner.businessId } });
    assert.equal(aMessages.length, 1);
    assert.equal(aMessages[0].whatsapp_account_id, a.id);
  });

  it('the database refuses a message pointing at another business\'s conversation', async () => {
    const gw = await t.startFakeGateway();
    const a = await connectedAccount(gw, '21698000001');
    const b = await connectedAccount(gw, '21698000002');
    const stored = await service.storeIncoming(gatewayMessage(a.id));
    await assert.rejects(
      t.prisma.messages.create({ data: {
        business_id: b.owner.businessId, conversation_id: stored.conversation.id, whatsapp_account_id: b.id,
        direction: 'inbound', sender_type: 'customer', type: 'text', status: 'received', provider_timestamp: new Date(),
      } }),
      /foreign key/i,
    );
  });
});

describe('catch-up after the gateway was offline', () => {
  it('stores messages received while disconnected once the account reconnects', async () => {
    const gw = await t.startFakeGateway({ options: { backoffScheduleMs: [30, 30, 30] } });
    const { id } = await connectedAccount(gw);
    await gw.provider.simulateDisconnect(id);
    gw.provider.queueOfflineMessage(id, { body: 'sent while you were offline' });
    await waitFor(async () => (await messages(id)).length === 1, { message: 'caught-up message', timeoutMs: 15000 });
  });
});

describe('overview numbers', () => {
  it('counts customers, open conversations and unread messages for members only', async () => {
    const gw = await t.startFakeGateway();
    const { owner, id } = await connectedAccount(gw);
    await service.storeIncoming(gatewayMessage(id));
    await service.storeIncoming(gatewayMessage(id));
    await service.storeIncoming(gatewayMessage(id, { customer: { waId: '21655999999@c.us', phone: '+21655999999', profileName: 'Lina' } }));

    const res = await owner.agent.get(`/api/v1/businesses/${owner.businessId}/overview`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      customers: 2, openConversations: 2, unreadMessages: 3,
      byNumber: [{ accountId: id, openConversations: 2, unreadMessages: 3 }],
    });

    const stranger = await registerUser(t.app);
    const denied = await stranger.agent.get(`/api/v1/businesses/${owner.businessId}/overview`);
    assert.equal(denied.status, 404);
    const own = await stranger.agent.get(`/api/v1/businesses/${stranger.businessId}/overview`);
    assert.deepEqual(own.body, { customers: 0, openConversations: 0, unreadMessages: 0, byNumber: [] });
  });

  it('the dev endpoint simulates a customer message (fake provider only)', async () => {
    const gw = await t.startFakeGateway();
    const { owner, id } = await connectedAccount(gw);
    const res = await owner.agent
      .post(`${base(owner)}/accounts/${id}/dev/simulate-message`)
      .set('X-CSRF-Token', owner.csrf)
      .send({ body: 'Bonjour' });
    assert.equal(res.status, 202);
    const [msg] = await waitFor(async () => { const rows = await messages(id); return rows.length ? rows : null; }, { message: 'simulated' });
    assert.equal(msg.body, 'Bonjour');
  });
});

describe('several WhatsApp numbers', () => {
  it('each number has its own customers, conversations and overview numbers', async () => {
    const owner = await registerUser(t.app);
    const create = async (label) =>
      (await owner.agent.post(`${base(owner)}/accounts`).set('X-CSRF-Token', owner.csrf).send({ label })).body.account.id;
    const main = await create('Main');
    const shop = await create('Shop');

    // The same person writes to both numbers, and someone else only to Shop.
    assert.equal((await service.storeIncoming(gatewayMessage(main, { body: 'Hello main' }))).status, 'stored');
    assert.equal((await service.storeIncoming(gatewayMessage(shop, { body: 'Hello shop' }))).status, 'stored');
    await service.storeIncoming(gatewayMessage(shop, {
      customer: { waId: '21622987654@c.us', phone: '+21622987654', profileName: 'Lina' },
    }));

    const customers = await t.prisma.customers.findMany({ where: { business_id: owner.businessId } });
    assert.equal(customers.length, 3, 'Sami is a customer of each number');
    const sami = customers.filter((c) => c.wa_id === '21655123456@c.us');
    assert.deepEqual(sami.map((c) => c.whatsapp_account_id).sort(), [main, shop].sort());
    const convs = await conversations(owner.businessId);
    assert.ok(convs.every((c) => customers.find((cu) => cu.id === c.customer_id).whatsapp_account_id === c.whatsapp_account_id));

    const inbox = (accountId) => owner.agent.get(`/api/v1/businesses/${owner.businessId}/conversations${accountId ? `?accountId=${accountId}` : ''}`);
    assert.equal((await inbox()).body.items.length, 3);
    const mainInbox = (await inbox(main)).body.items;
    assert.deepEqual(mainInbox.map((c) => c.lastMessagePreview), ['Hello main']);
    assert.equal((await inbox(shop)).body.items.length, 2);

    const overview = async (accountId) =>
      (await owner.agent.get(`/api/v1/businesses/${owner.businessId}/overview${accountId ? `?accountId=${accountId}` : ''}`)).body;
    const byNumber = [
      { accountId: main, openConversations: 1, unreadMessages: 1 },
      { accountId: shop, openConversations: 2, unreadMessages: 2 },
    ].sort((a, b) => a.accountId.localeCompare(b.accountId));
    const sorted = (body) => ({ ...body, byNumber: body.byNumber.sort((a, b) => a.accountId.localeCompare(b.accountId)) });
    assert.deepEqual(sorted(await overview()), { customers: 3, openConversations: 3, unreadMessages: 3, byNumber });
    assert.deepEqual(sorted(await overview(main)), { customers: 1, openConversations: 1, unreadMessages: 1, byNumber });
    assert.deepEqual(sorted(await overview(shop)), { customers: 2, openConversations: 2, unreadMessages: 2, byNumber });

    // A number of another business never shows this business's chats.
    const stranger = await registerUser(t.app);
    const foreign = (await stranger.agent.post(`${base(stranger)}/accounts`).set('X-CSRF-Token', stranger.csrf).send({ label: 'Other' })).body.account.id;
    assert.equal((await inbox(foreign)).body.items.length, 0);
    assert.equal((await owner.agent.get(`/api/v1/businesses/${owner.businessId}/overview?accountId=nope`)).status, 422);
  });
});
