// WhatsApp connection flow, end to end, with the fake provider:
// API → commands queue → gateway (SessionManager) → events queue → API → DB + live stream.
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { setupTestApp, registerUser, waitFor } from '../helpers/testApp.js';
import { sessionDir } from '../../src/providers/authStore.js';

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
  it('an owner can create one account; a second one is refused', async () => {
    const owner = await registerUser(t.app);
    const account = await createAccount(owner);
    assert.equal(account.status, 'DISCONNECTED');
    assert.equal(account.label, 'Main number');
    const second = await owner.agent.post(`${base(owner.businessId)}/accounts`).set('X-CSRF-Token', owner.csrf).send({});
    assert.equal(second.status, 409);
    assert.equal(second.body.error.code, 'ACCOUNT_LIMIT_REACHED');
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
