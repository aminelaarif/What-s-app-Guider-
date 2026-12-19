// M4: restore, reconnect, unlink, watchdog, reconcile, history.
// Everything runs with the fake provider and short timers.
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setupTestApp, registerUser, waitFor } from '../helpers/testApp.js';
import { sessionDir } from '../../src/providers/authStore.js';

let t;
before(async () => { t = await setupTestApp(); });
after(async () => { await t.close(); });
beforeEach(async () => { await t.reset(); });

const FAST = { backoffScheduleMs: [30, 30, 30], reconnectMaxAttempts: 3 };
const base = (u) => `/api/v1/businesses/${u.businessId}/whatsapp`;
const session = (id) => t.prisma.whatsapp_sessions.findFirst({ where: { whatsapp_account_id: id } });
const account = (id) => t.prisma.whatsapp_accounts.findFirst({ where: { id } });
const waitForStatus = (id, status, timeoutMs = 5000) =>
  waitFor(async () => (await session(id))?.status === status, { message: `status ${status}`, timeoutMs });
const history = async (id) => (await t.prisma.whatsapp_connection_events.findMany({ where: { whatsapp_account_id: id }, orderBy: { id: 'asc' } }));

// Registers a business, creates its account, connects and scans with the fake phone.
async function connectedAccount(gw, phone = '21698000000') {
  const owner = await registerUser(t.app);
  const created = await owner.agent.post(`${base(owner)}/accounts`).set('X-CSRF-Token', owner.csrf).send({});
  const id = created.body.account.id;
  await owner.agent.post(`${base(owner)}/accounts/${id}/connect`).set('X-CSRF-Token', owner.csrf).send({});
  await waitForStatus(id, 'QR_PENDING');
  await gw.provider.simulateScan(id, phone);
  await waitForStatus(id, 'CONNECTED');
  return { owner, id };
}

async function tmpAuthDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'wa-shared-'));
}

describe('restore after a gateway restart', () => {
  it('reconnects saved sessions without a QR', async () => {
    const authDir = await tmpAuthDir();
    const gw1 = await t.startFakeGateway({ authDir, workerId: 'gw-1' });
    const { id } = await connectedAccount(gw1);

    await gw1.stop();
    await waitForStatus(id, 'RECONNECTING'); // shown while the gateway is down
    const before = (await history(id)).length;

    const gw2 = await t.startFakeGateway({ authDir, workerId: 'gw-2' });
    await gw2.manager.restore();
    await waitForStatus(id, 'CONNECTED');
    const after = (await history(id)).slice(before);
    assert.ok(!after.some((e) => e.event === 'qr'), 'no QR needed');
    assert.equal((await account(id)).desired_state, 'connected');
    await fs.rm(authDir, { recursive: true, force: true });
  });

  it('marks the account when there is no saved session to restore', async () => {
    const gw = await t.startFakeGateway();
    const owner = await registerUser(t.app);
    const created = await owner.agent.post(`${base(owner)}/accounts`).set('X-CSRF-Token', owner.csrf).send({});
    const id = created.body.account.id;
    await t.prisma.whatsapp_accounts.updateMany({ where: { id }, data: { desired_state: 'connected' } });
    await gw.manager.restore();
    await waitForStatus(id, 'QR_EXPIRED');
    assert.equal((await account(id)).desired_state, 'disconnected');
    assert.equal(gw.manager.size, 0);
  });

  it('asks for a new QR when WhatsApp rejects the saved session', async () => {
    const authDir = await tmpAuthDir();
    const gw1 = await t.startFakeGateway({ authDir, workerId: 'gw-1' });
    const { id } = await connectedAccount(gw1);
    await gw1.stop();

    const gw2 = await t.startFakeGateway({ authDir, workerId: 'gw-2' });
    gw2.provider.behaviour.rejectSavedSession = true;
    await gw2.manager.restore();
    await waitForStatus(id, 'AUTH_FAILED');
    assert.equal((await account(id)).desired_state, 'disconnected');
    await assert.rejects(fs.access(sessionDir(authDir, id)), 'rejected session deleted');
    await fs.rm(authDir, { recursive: true, force: true });
  });
});

describe('automatic reconnection', () => {
  it('reconnects after the connection drops', async () => {
    const gw = await t.startFakeGateway({ options: FAST });
    const { id } = await connectedAccount(gw);
    gw.provider.simulateDisconnect(id);
    await waitFor(async () => (await history(id)).some((e) => e.to_status === 'RECONNECTING'), { message: 'reconnecting' });
    await waitForStatus(id, 'CONNECTED');
    const s = await session(id);
    assert.ok(s.last_disconnected_at, 'disconnect time recorded');
  });

  it('gives up after the maximum attempts and shows an error', async () => {
    const gw = await t.startFakeGateway({ options: FAST });
    const { id, owner } = await connectedAccount(gw);
    gw.provider.behaviour.failStarts = true;
    gw.provider.simulateDisconnect(id);
    await waitForStatus(id, 'FAILED');
    const s = await session(id);
    assert.equal(s.last_error_code, 'RECONNECT_FAILED');
    assert.match(s.last_error_message, /3 attempts/);
    const attempts = (await history(id)).filter((e) => e.to_status === 'RECONNECTING').length;
    assert.equal(attempts, 3);
    // Still wanted: the reconcile loop will keep retrying every 15 minutes.
    assert.equal((await account(id)).desired_state, 'connected');
    const list = await owner.agent.get(`${base(owner)}/accounts`);
    assert.equal(list.body.items[0].reconnectAttempts, 3);
  });

  it('does not reconnect after the device is unlinked from the phone', async () => {
    const gw = await t.startFakeGateway({ options: FAST });
    const { id } = await connectedAccount(gw);
    await gw.provider.simulateUnlink(id);
    await waitForStatus(id, 'LOGGED_OUT');
    await new Promise((r) => setTimeout(r, 200));
    assert.equal((await session(id)).status, 'LOGGED_OUT', 'no retries');
    assert.equal((await account(id)).desired_state, 'disconnected');
    assert.equal(gw.manager.size, 0);
  });

  it('stops retrying if the user disconnects meanwhile', async () => {
    const gw = await t.startFakeGateway({ options: { ...FAST, backoffScheduleMs: [300] } });
    const { id, owner } = await connectedAccount(gw);
    gw.provider.simulateDisconnect(id);
    await waitForStatus(id, 'RECONNECTING');
    await owner.agent.post(`${base(owner)}/accounts/${id}/logout`).set('X-CSRF-Token', owner.csrf).send({});
    await waitForStatus(id, 'DISCONNECTED');
    await new Promise((r) => setTimeout(r, 500));
    assert.equal((await session(id)).status, 'DISCONNECTED');
    assert.equal(gw.manager.size, 0);
  });
});

describe('watchdog', () => {
  it('restarts a client that stops responding, without a QR', async () => {
    const gw = await t.startFakeGateway();
    const { id } = await connectedAccount(gw);
    gw.provider.simulateHang(id);
    await gw.manager.watchdogTick(); // 1st failed check
    await gw.manager.watchdogTick(); // 2nd → restart
    await waitFor(async () => (await history(id)).some((e) => e.reason === 'WATCHDOG_NOT_RESPONDING'), { message: 'watchdog restart' });
    await waitForStatus(id, 'CONNECTED');
    assert.ok(!(await history(id)).slice(-3).some((e) => e.event === 'qr'));
  });

  it('restarts a client that uses too much memory', async () => {
    const gw = await t.startFakeGateway({ options: { maxMemoryMb: 500 } });
    const { id } = await connectedAccount(gw);
    gw.provider.simulateMemory(id, 900);
    await gw.manager.watchdogTick(); // 1st check over the limit: only a warning
    await gw.manager.watchdogTick(); // 2nd
    assert.ok(!(await history(id)).some((e) => e.reason === 'MEMORY_LIMIT'), 'no restart on a short spike');
    await gw.manager.watchdogTick(); // 3rd in a row → restart
    await waitFor(async () => (await history(id)).some((e) => e.reason === 'MEMORY_LIMIT'), { message: 'memory restart' });
    await waitForStatus(id, 'CONNECTED');
  });

  it('records "last active" on healthy checks without adding history rows', async () => {
    const gw = await t.startFakeGateway();
    const { id } = await connectedAccount(gw);
    const rowsBefore = (await history(id)).length;
    const seenBefore = (await session(id)).last_seen_at;
    await new Promise((r) => setTimeout(r, 20));
    await gw.manager.watchdogTick();
    await waitFor(async () => (await session(id)).last_seen_at > seenBefore, { message: 'last_seen updated' });
    assert.equal((await history(id)).length, rowsBefore);
  });
});

describe('reconcile loop', () => {
  it('starts a client that should be running and stops one that should not', async () => {
    const authDir = await tmpAuthDir();
    const gw1 = await t.startFakeGateway({ authDir, workerId: 'gw-1' });
    const { id } = await connectedAccount(gw1);
    await gw1.stop();

    const gw2 = await t.startFakeGateway({ authDir, workerId: 'gw-2' });
    await gw2.manager.reconcile(); // nothing running yet, but it's wanted
    await waitForStatus(id, 'CONNECTED');

    await t.prisma.whatsapp_accounts.updateMany({ where: { id }, data: { desired_state: 'disconnected' } });
    await gw2.manager.reconcile();
    await waitForStatus(id, 'DISCONNECTED');
    assert.equal(gw2.manager.size, 0);
    await fs.access(sessionDir(authDir, id)); // stopping keeps the session
    await fs.rm(authDir, { recursive: true, force: true });
  });

  it('two gateways never run the same account', async () => {
    const authDir = await tmpAuthDir();
    const gw1 = await t.startFakeGateway({ authDir, workerId: 'gw-1' });
    const { id } = await connectedAccount(gw1);
    const gw2 = await t.startFakeGateway({ authDir, workerId: 'gw-2' });
    await Promise.all([gw1.manager.reconcile(), gw2.manager.reconcile(), gw2.manager.restore()]);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(gw1.manager.size + gw2.manager.size, 1);
    assert.equal((await session(id)).status, 'CONNECTED');
    await fs.rm(authDir, { recursive: true, force: true });
  });
});

describe('connection history API', () => {
  it('paginates newest first and is limited to the business', async () => {
    const gw = await t.startFakeGateway({ options: FAST });
    const { id, owner } = await connectedAccount(gw);
    gw.provider.simulateDisconnect(id);
    await waitForStatus(id, 'CONNECTED');
    await waitFor(async () => (await history(id)).length >= 6, { message: 'history rows' });

    const page1 = await owner.agent.get(`${base(owner)}/accounts/${id}/events?limit=3`);
    assert.equal(page1.status, 200);
    assert.equal(page1.body.items.length, 3);
    assert.ok(page1.body.nextCursor);
    assert.ok(Number(page1.body.items[0].id) > Number(page1.body.items[2].id), 'newest first');
    const page2 = await owner.agent.get(`${base(owner)}/accounts/${id}/events?limit=3&cursor=${page1.body.nextCursor}`);
    assert.ok(page2.body.items.every((e) => Number(e.id) < Number(page1.body.nextCursor)));

    const other = await registerUser(t.app);
    assert.equal((await other.agent.get(`${base(owner)}/accounts/${id}/events`)).status, 404);
    assert.equal((await other.agent.get(`${base(other)}/accounts/${id}/events`)).status, 404);
  });
});
