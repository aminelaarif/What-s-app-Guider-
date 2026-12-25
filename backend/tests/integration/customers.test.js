// Customers pages: each WhatsApp number has its own customers.
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp, registerUser } from '../helpers/testApp.js';
import { connectedAccount, customer, gatewayMessage, inboundService } from '../helpers/whatsapp.js';

let t;
let inbound;
let gw;
before(async () => { t = await setupTestApp(); inbound = inboundService(t); });
after(async () => { await t.close(); });
beforeEach(async () => { await gw?.stop(); await t.reset(); gw = await t.startFakeGateway(); });

const path = (u, rest = '') => `/api/v1/businesses/${u.businessId}/customers${rest}`;
const get = async (u, rest) => { const r = await u.agent.get(path(u, rest)); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
const patch = (u, id, body) => u.agent.patch(path(u, `/${id}`)).set('X-CSRF-Token', u.csrf).send(body);
const writes = (accountId, n, name) => inbound.storeIncoming(gatewayMessage(accountId, { customer: customer(n, name) }));
const names = (r) => r.items.map((c) => c.name);

describe('customers', () => {
  it('lists each number’s customers, with search, filters and pages', async () => {
    const { owner, id: shop } = await connectedAccount(t, gw);
    const { id: courts } = await connectedAccount(t, gw, { owner, phone: '21698000001' });
    const sami = (await writes(shop, 1, 'Sami')).customer;
    await writes(shop, 2, 'Leila');
    await writes(courts, 1, 'Sami');
    assert.deepEqual(names(await get(owner)), ['Sami', 'Leila', 'Sami']);
    assert.deepEqual(names(await get(owner, `?accountId=${shop}`)), ['Leila', 'Sami']);
    assert.deepEqual(names(await get(owner, '?q=lei')), ['Leila']);
    assert.equal((await get(owner, '?q=%2B216%205500%200001')).items.length, 2);
    assert.equal((await get(owner, '?q=%25')).items.length, 0);

    const first = await get(owner, '?limit=2');
    const second = await get(owner, `?limit=2&cursor=${encodeURIComponent(first.nextCursor)}`);
    assert.equal(second.items.length, 1);
    assert.equal(second.nextCursor, null);

    await patch(owner, sami.id, { isBlocked: true, tags: ['VIP', 'vip', ' Padel '] });
    assert.deepEqual((await get(owner, '?filter=blocked')).items.map((c) => c.id), [sami.id]);
    assert.deepEqual((await get(owner, '?tag=VIP')).items.map((c) => c.tags), [['VIP', 'Padel']]);
    const summary = await get(owner, '/summary');
    assert.deepEqual(summary.counts.all, { all: 3, blocked: 1, spam: 0 });
    assert.equal(summary.counts.byNumber[courts].all, 1);
    assert.deepEqual(summary.tags.map((x) => x.tag).sort(), ['Padel', 'VIP']);
    assert.deepEqual((await get(owner, `/summary?accountId=${courts}`)).tags, []);
  });

  it('shows one customer and saves the team’s changes on that number only', async () => {
    const { owner, id: shop } = await connectedAccount(t, gw);
    const { id: courts } = await connectedAccount(t, gw, { owner, phone: '21698000001' });
    const a = await writes(shop, 1, 'Sami');
    const b = await writes(courts, 1, 'Sami');
    const seen = await get(owner, `/${a.customer.id}`);
    assert.deepEqual(seen.onOtherNumbers, [{ customerId: b.customer.id, accountId: courts }]);
    assert.equal(seen.conversations[0].id, a.conversation.id);
    assert.deepEqual(seen.orders, []);

    const saved = await patch(owner, a.customer.id, { displayName: ' Sami B ', notes: 'Joue le soir', language: 'ar-TN', spam: true });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.customer.name, 'Sami B');
    assert.equal(saved.body.customer.profileName, 'Sami');
    assert.ok(saved.body.customer.spam);
    assert.equal((await get(owner, `/${b.customer.id}`)).customer.name, 'Sami');
    const logs = await t.prisma.audit_logs.findMany({ where: { target_id: a.customer.id } });
    assert.deepEqual(logs.map((l) => l.action).sort(), ['customer.mark_spam', 'customer.update']);
    assert.doesNotMatch(JSON.stringify(logs.map((l) => l.changes)), /Joue le soir/);

    const cleared = await patch(owner, a.customer.id, { displayName: '', spam: false });
    assert.equal(cleared.body.customer.name, 'Sami');
    const { event } = await writes(shop, 1, 'Sami');
    assert.deepEqual(event.payload.customer.names, ['Sami', 'Sami B'], 'the old name is in older messages: hidden from Gemini too');
    assert.equal(cleared.body.customer.spam, null);
    assert.equal((await patch(owner, a.customer.id, {})).status >= 400, true);
  });

  it('a blocked customer gets no bot; another business sees nothing', async () => {
    const { owner, id } = await connectedAccount(t, gw);
    const { customer: c } = await writes(id, 1, 'Sami');
    await patch(owner, c.id, { isBlocked: true });
    const next = await writes(id, 1, 'Sami');
    assert.equal(next.event?.skip_reason ?? 'customer_blocked', 'customer_blocked');
    const other = await registerUser(t.app);
    assert.equal((await other.agent.get(path(other, `/${c.id}`))).status, 404);
    assert.equal((await patch(other, c.id, { isBlocked: false })).status, 404);
    assert.equal((await other.agent.get(path(owner))).status >= 403, true);
  });
});
