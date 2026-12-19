// WhatsApp connection flow, end to end, with the fake provider:
// API → commands queue → gateway (SessionManager) → events queue → API → DB + live stream.
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { setupTestApp, registerUser, waitFor } from '../helpers/testApp.js';
import { sessionDir } from '../../src/providers/authStore.js';
import { env } from '../../src/config/env.js';

let t;
before(async () => { t = await setupTestApp(); });
after(async () => { await t.close(); });
beforeEach(async () => { await t.reset(); });

const base = (businessId) => `/api/v1/businesses/${businessId}/whatsapp`;

async function createAccount(user) {
  const res = await user.agent.post(`${base(user.businessId)}/accounts`).set('X-CSRF-Token', user.csrf).send({});
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.account;
}

const sessionStatus = async (accountId) =>
  (await t.prisma.whatsapp_sessions.findFirst({ where: { whatsapp_account_id: accountId } }))?.status;

const waitForStatus = (accountId, status) =>
  waitFor(async () => (await sessionStatus(accountId)) === status, { message: `status ${status}` });

async function addMember(businessId, role) {
  const u = await registerUser(t.app, { businessName: `${role} own business` });
  await t.prisma.business_members.create({ data: { business_id: businessId, user_id: u.body.user.id, role } });
  return u;
}

// Opens the SSE stream with the user's cookie and collects events.
async function openStream(user) {
  const server = t.app.listen(0);
  const { port } = server.address();
  const controller = new AbortController();
  const res = await fetch(`http://127.0.0.1:${port}/api/v1/businesses/${user.businessId}/stream`, {
    headers: { cookie: user.cookie }, signal: controller.signal,
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/event-stream/);
  const events = [];
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          const event = block.match(/^event: (.+)$/m)?.[1];
          const data = block.match(/^data: (.+)$/m)?.[1];
          if (event) events.push({ event, data: JSON.parse(data) });
        }
      }
    } catch { /* aborted */ }
  })();
  // Wait until the broker has registered this connection.
  await waitFor(() => t.broker.connectionCount() > 0, { message: 'stream registered' });
  return { events, close: () => { controller.abort(); server.close(); } };
}

describe('WhatsApp accounts', () => {
  it('an owner can add several numbers, up to the limit', async () => {
    const owner = await registerUser(t.app);
    const first = await createAccount(owner);
    assert.equal(first.status, 'DISCONNECTED');
    assert.equal(first.label, 'Main number');
    const shop = await owner.agent.post(`${base(owner.businessId)}/accounts`).set('X-CSRF-Token', owner.csrf).send({ label: 'Shop' });
    assert.equal(shop.status, 201);
    assert.equal(shop.body.account.label, 'Shop');
    for (let i = 3; i <= env.WA_MAX_NUMBERS_PER_BUSINESS; i += 1) await createAccount(owner);
    const tooMany = await owner.agent.post(`${base(owner.businessId)}/accounts`).set('X-CSRF-Token', owner.csrf).send({});
    assert.equal(tooMany.status, 409);
    assert.equal(tooMany.body.error.code, 'ACCOUNT_LIMIT_REACHED');
    const list = await owner.agent.get(`${base(owner.businessId)}/accounts`);
    assert.equal(list.body.items.length, env.WA_MAX_NUMBERS_PER_BUSINESS);
    assert.deepEqual(list.body.items.slice(0, 2).map((a) => a.label), ['Main number', 'Shop'], 'oldest first');
  });

  it('an owner can rename a number; agents cannot', async () => {
    const owner = await registerUser(t.app);
    const account = await createAccount(owner);
    const url = `${base(owner.businessId)}/accounts/${account.id}`;
    const res = await owner.agent.patch(url).set('X-CSRF-Token', owner.csrf).send({ label: '  Support  ' });
    assert.equal(res.status, 200);
    assert.equal(res.body.account.label, 'Support');
    assert.equal((await owner.agent.patch(url).set('X-CSRF-Token', owner.csrf).send({ label: '' })).status, 422);
    const agent = await addMember(owner.businessId, 'agent');
    assert.equal((await agent.agent.patch(url).set('X-CSRF-Token', agent.csrf).send({ label: 'Nope' })).status, 403);
  });

  it('removing a number hides it, frees a slot, and keeps it out of other businesses', async () => {
    const owner = await registerUser(t.app);
    const account = await createAccount(owner);
    const other = await registerUser(t.app);
    const url = (u) => `${base(u.businessId)}/accounts/${account.id}`;
    assert.equal((await other.agent.delete(url(other)).set('X-CSRF-Token', other.csrf)).status, 404);
    const agent = await addMember(owner.businessId, 'agent');
    assert.equal((await agent.agent.delete(url(owner)).set('X-CSRF-Token', agent.csrf)).status, 403);

    assert.equal((await owner.agent.delete(url(owner)).set('X-CSRF-Token', owner.csrf)).status, 204);
    assert.equal((await owner.agent.get(`${base(owner.businessId)}/accounts`)).body.items.length, 0);
    assert.equal((await owner.agent.post(`${url(owner)}/connect`).set('X-CSRF-Token', owner.csrf).send({})).status, 404);
    const row = await t.prisma.whatsapp_accounts.findFirst({ where: { id: account.id } });
    assert.ok(row.deleted_at, 'row kept, marked deleted');
    assert.equal(row.desired_state, 'disconnected');
    const actions = (await t.prisma.audit_logs.findMany({ where: { business_id: owner.businessId } })).map((r) => r.action);
    assert.ok(actions.includes('whatsapp.account_delete'));
  });

  it('agents can see the status but cannot connect or see the QR', async () => {
    const owner = await registerUser(t.app);
    const account = await createAccount(owner);
    const agent = await addMember(owner.businessId, 'agent');
    assert.equal((await agent.agent.get(`${base(owner.businessId)}/accounts`)).status, 200);
    const connect = await agent.agent.post(`${base(owner.businessId)}/accounts/${account.id}/connect`).set('X-CSRF-Token', agent.csrf).send({});
    assert.equal(connect.status, 403);
    assert.equal((await agent.agent.get(`${base(owner.businessId)}/accounts/${account.id}/qr`)).status, 403);
  });

  it('another business cannot see or control the account', async () => {
    const owner = await registerUser(t.app);
    const account = await createAccount(owner);
    const other = await registerUser(t.app);
    assert.equal((await other.agent.get(`${base(owner.businessId)}/accounts`)).status, 404);
    // Using their own business id with someone else's account id doesn't work either.
    const res = await other.agent.post(`${base(other.businessId)}/accounts/${account.id}/connect`).set('X-CSRF-Token', other.csrf).send({});
    assert.equal(res.status, 404);
  });
});

describe('connect → QR → scan → connected → logout', () => {
  it('runs the whole flow and pushes live updates', async () => {
    const gw = await t.startFakeGateway();
    const owner = await registerUser(t.app);
    const account = await createAccount(owner);
    const stream = await openStream(owner);
    const url = `${base(owner.businessId)}/accounts/${account.id}`;

    const res = await owner.agent.post(`${url}/connect`).set('X-CSRF-Token', owner.csrf).send({});
    assert.equal(res.status, 202);
    await waitForStatus(account.id, 'QR_PENDING');

    const qr = await owner.agent.get(`${url}/qr`);
    assert.equal(qr.status, 200);
    assert.match(qr.body.qrDataUrl, /^data:image\/png;base64,/);

    await waitFor(() => stream.events.find((e) => e.event === 'whatsapp.qr'), { message: 'qr event' });
    const qrEvent = stream.events.find((e) => e.event === 'whatsapp.qr');
    assert.equal(qrEvent.data.accountId, account.id);
    assert.equal(qrEvent.data.isTestMode, true);

    const scan = await owner.agent.post(`${url}/dev/simulate-scan`).set('X-CSRF-Token', owner.csrf).send({});
    assert.equal(scan.status, 202);
    await waitForStatus(account.id, 'CONNECTED');
    await waitFor(() => stream.events.find((e) => e.event === 'whatsapp.status' && e.data.status === 'CONNECTED'), { message: 'connected event' });

    const list = await owner.agent.get(`${base(owner.businessId)}/accounts`);
    assert.equal(list.body.items[0].status, 'CONNECTED');
    assert.equal(list.body.items[0].phoneNumber, '+21698000000');
    await fs.access(sessionDir(gw.authDir, account.id)); // session folder exists

    const logout = await owner.agent.post(`${url}/logout`).set('X-CSRF-Token', owner.csrf).send({});
    assert.equal(logout.status, 202);
    await waitForStatus(account.id, 'DISCONNECTED');
    await assert.rejects(fs.access(sessionDir(gw.authDir, account.id)), 'session folder deleted');
    const row = await t.prisma.whatsapp_accounts.findFirst({ where: { id: account.id } });
    assert.equal(row.desired_state, 'disconnected');
    assert.equal(gw.manager.size, 0, 'client stopped');

    const actions = (await t.prisma.audit_logs.findMany({ where: { business_id: owner.businessId }, orderBy: { id: 'asc' } })).map((r) => r.action);
    assert.ok(actions.includes('whatsapp.connect'));
    assert.ok(actions.includes('whatsapp.logout'));
    const history = await t.prisma.whatsapp_connection_events.findMany({ where: { whatsapp_account_id: account.id } });
    assert.ok(history.length >= 4);
    assert.ok(history.every((h) => !JSON.stringify(h.meta ?? {}).includes('FAKE-QR')), 'QR never stored in the database');

    stream.close();
  });

  it('connects two numbers of the same business at once, each with its own phone', async () => {
    const gw = await t.startFakeGateway();
    const owner = await registerUser(t.app);
    const a = await createAccount(owner);
    const b = await createAccount(owner);
    for (const acc of [a, b]) {
      const url = `${base(owner.businessId)}/accounts/${acc.id}`;
      await owner.agent.post(`${url}/connect`).set('X-CSRF-Token', owner.csrf).send({});
      await waitForStatus(acc.id, 'QR_PENDING');
      await owner.agent.post(`${url}/dev/simulate-scan`).set('X-CSRF-Token', owner.csrf).send({});
      await waitForStatus(acc.id, 'CONNECTED');
    }
    const list = (await owner.agent.get(`${base(owner.businessId)}/accounts`)).body.items;
    assert.deepEqual(list.map((x) => x.phoneNumber), ['+21698000000', '+21698000001']);
    assert.equal(gw.manager.size, 2);

    // Removing a connected number unlinks it in the gateway; the other keeps running.
    const stream = await openStream(owner);
    assert.equal((await owner.agent.delete(`${base(owner.businessId)}/accounts/${a.id}`).set('X-CSRF-Token', owner.csrf)).status, 204);
    await waitFor(() => gw.manager.size === 1, { message: 'removed client stopped' });
    await assert.rejects(fs.access(sessionDir(gw.authDir, a.id)), 'session folder deleted');
    await waitFor(() => stream.events.find((e) => e.event === 'whatsapp.removed' && e.data.id === a.id), { message: 'removed event' });
    assert.equal(await sessionStatus(b.id), 'CONNECTED');
    stream.close();

    // The same phone can now be connected again as a new number.
    const again = await createAccount(owner);
    await owner.agent.post(`${base(owner.businessId)}/accounts/${again.id}/connect`).set('X-CSRF-Token', owner.csrf).send({});
    await waitForStatus(again.id, 'QR_PENDING');
    await owner.agent.post(`${base(owner.businessId)}/accounts/${again.id}/dev/simulate-scan`).set('X-CSRF-Token', owner.csrf).send({});
    await waitForStatus(again.id, 'CONNECTED');
  });

  it('never starts two clients for the same account', async () => {
    const gw = await t.startFakeGateway();
    const owner = await registerUser(t.app);
    const account = await createAccount(owner);
    const url = `${base(owner.businessId)}/accounts/${account.id}/connect`;
    await Promise.all([1, 2, 3].map(() => owner.agent.post(url).set('X-CSRF-Token', owner.csrf).send({})));
    await waitForStatus(account.id, 'QR_PENDING');
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(gw.manager.size, 1);
    assert.equal(gw.provider.clients.size, 1);
  });

  it('sends QR codes only to owners and admins', async () => {
    await t.startFakeGateway();
    const owner = await registerUser(t.app);
    const account = await createAccount(owner);
    const agent = await addMember(owner.businessId, 'agent');
    const agentStream = await openStream({ ...agent, businessId: owner.businessId });
    await owner.agent.post(`${base(owner.businessId)}/accounts/${account.id}/connect`).set('X-CSRF-Token', owner.csrf).send({});
    await waitFor(() => agentStream.events.find((e) => e.event === 'whatsapp.status' && e.data.status === 'QR_PENDING'), { message: 'status for agent' });
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(agentStream.events.filter((e) => e.event === 'whatsapp.qr').length, 0);
    agentStream.close();
  });

  it('expires the QR after too many unscanned refreshes and stops the client', async () => {
    const gw = await t.startFakeGateway({ maxQrRefreshes: 2, qrIntervalMs: 50 });
    const owner = await registerUser(t.app);
    const account = await createAccount(owner);
    await owner.agent.post(`${base(owner.businessId)}/accounts/${account.id}/connect`).set('X-CSRF-Token', owner.csrf).send({});
    await waitForStatus(account.id, 'QR_EXPIRED');
    await waitFor(() => gw.manager.size === 0, { message: 'client removed' });
    const row = await t.prisma.whatsapp_accounts.findFirst({ where: { id: account.id } });
    assert.equal(row.desired_state, 'disconnected');

    // "Generate new QR" starts again.
    const refresh = await owner.agent.post(`${base(owner.businessId)}/accounts/${account.id}/qr/refresh`).set('X-CSRF-Token', owner.csrf).send({});
    assert.equal(refresh.status, 202);
    await waitForStatus(account.id, 'QR_PENDING');
  });

  it('refuses a phone number that is already connected to another business', async () => {
    await t.startFakeGateway();
    const a = await registerUser(t.app);
    const b = await registerUser(t.app);
    const accA = await createAccount(a);
    const accB = await createAccount(b);
    for (const [u, acc] of [[a, accA], [b, accB]]) {
      await u.agent.post(`${base(u.businessId)}/accounts/${acc.id}/connect`).set('X-CSRF-Token', u.csrf).send({});
      await waitForStatus(acc.id, 'QR_PENDING');
      await u.agent.post(`${base(u.businessId)}/accounts/${acc.id}/dev/simulate-scan`).set('X-CSRF-Token', u.csrf).send({});
    }
    await waitForStatus(accA.id, 'CONNECTED');
    await waitFor(async () => {
      const s = await t.prisma.whatsapp_sessions.findFirst({ where: { whatsapp_account_id: accB.id } });
      return s.last_error_code === 'PHONE_IN_USE' || (s.status === 'DISCONNECTED' && s.last_error_code === 'PHONE_IN_USE');
    }, { message: 'PHONE_IN_USE' });
  });
});
