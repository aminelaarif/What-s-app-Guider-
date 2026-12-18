// The most important tests in M1: one business must never see or change
// another business's data, and roles must be enforced by the backend.
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { setupTestApp, registerUser } from '../helpers/testApp.js';

let t;
before(async () => { t = await setupTestApp(); });
after(async () => { await t.close(); });
beforeEach(async () => { await t.reset(); });

describe('tenant isolation', () => {
  it('a user cannot read another business (404, not 403)', async () => {
    const a = await registerUser(t.app, { businessName: 'Business A' });
    const b = await registerUser(t.app, { businessName: 'Business B' });

    const res = await b.agent.get(`/api/v1/businesses/${a.businessId}`);
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'NOT_FOUND');
  });

  it('a user cannot edit another business', async () => {
    const a = await registerUser(t.app, { businessName: 'Business A' });
    const b = await registerUser(t.app, { businessName: 'Business B' });

    const res = await b.agent
      .patch(`/api/v1/businesses/${a.businessId}`)
      .set('X-CSRF-Token', b.csrf)
      .send({ name: 'Hacked' });
    assert.equal(res.status, 404);
    const row = await t.prisma.businesses.findFirst({ where: { id: a.businessId } });
    assert.equal(row.name, 'Business A');
  });

  it('lists only the businesses the user belongs to', async () => {
    const a = await registerUser(t.app, { businessName: 'Business A' });
    await registerUser(t.app, { businessName: 'Business B' });
    const res = await a.agent.get('/api/v1/businesses');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.items.map((i) => i.business.name), ['Business A']);
  });

  it('returns 404 for malformed and unknown business IDs', async () => {
    const a = await registerUser(t.app);
    assert.equal((await a.agent.get('/api/v1/businesses/not-a-uuid')).status, 404);
    assert.equal((await a.agent.get('/api/v1/businesses/00000000-0000-4000-8000-000000000000')).status, 404);
  });

  it('requires login for business routes', async () => {
    const a = await registerUser(t.app);
    assert.equal((await request(t.app).get(`/api/v1/businesses/${a.businessId}`)).status, 401);
  });
});

describe('roles', () => {
  async function addAgent(businessId) {
    const agentUser = await registerUser(t.app, { businessName: 'Agent own business' });
    await t.prisma.business_members.create({ data: { business_id: businessId, user_id: agentUser.body.user.id, role: 'agent' } });
    return agentUser;
  }

  it('an agent can view the business but not change its settings (403)', async () => {
    const owner = await registerUser(t.app, { businessName: 'Business A' });
    const agent = await addAgent(owner.businessId);

    const view = await agent.agent.get(`/api/v1/businesses/${owner.businessId}`);
    assert.equal(view.status, 200);
    assert.equal(view.body.role, 'agent');

    const edit = await agent.agent
      .patch(`/api/v1/businesses/${owner.businessId}`)
      .set('X-CSRF-Token', agent.csrf)
      .send({ name: 'Renamed by agent' });
    assert.equal(edit.status, 403);
    assert.equal(edit.body.error.code, 'FORBIDDEN');
  });

  it('a deactivated member loses access', async () => {
    const owner = await registerUser(t.app);
    const agent = await addAgent(owner.businessId);
    await t.prisma.business_members.updateMany({ where: { business_id: owner.businessId, user_id: agent.body.user.id }, data: { is_active: false } });
    assert.equal((await agent.agent.get(`/api/v1/businesses/${owner.businessId}`)).status, 404);
  });
});

describe('business settings', () => {
  it('the owner can update settings, and it is audited', async () => {
    const owner = await registerUser(t.app);
    const res = await owner.agent
      .patch(`/api/v1/businesses/${owner.businessId}`)
      .set('X-CSRF-Token', owner.csrf)
      .send({ name: 'Padel Club Lac 2', timezone: 'Europe/Paris', defaultLanguage: 'fr', enabledLanguages: ['fr', 'ar-TN'] });
    assert.equal(res.status, 200);
    assert.equal(res.body.business.name, 'Padel Club Lac 2');
    assert.equal(res.body.business.defaultLanguage, 'fr');

    const log = await t.prisma.audit_logs.findFirst({ where: { action: 'business.update' } });
    assert.equal(log.business_id, owner.businessId);
    assert.equal(log.changes.after.name, 'Padel Club Lac 2');
  });

  it('requires the CSRF token', async () => {
    const owner = await registerUser(t.app);
    const res = await owner.agent.patch(`/api/v1/businesses/${owner.businessId}`).send({ name: 'No token' });
    assert.equal(res.status, 403);
  });

  it('validates timezone, languages and unknown fields', async () => {
    const owner = await registerUser(t.app);
    const patch = (body) =>
      owner.agent.patch(`/api/v1/businesses/${owner.businessId}`).set('X-CSRF-Token', owner.csrf).send(body);

    assert.equal((await patch({ timezone: 'Mars/Olympus' })).status, 422);
    assert.equal((await patch({ defaultLanguage: 'de' })).status, 422);
    assert.equal((await patch({ defaultLanguage: 'en', enabledLanguages: ['fr'] })).status, 422);
    assert.equal((await patch({ plan: 'enterprise' })).status, 422, 'plan cannot be changed by the client');
  });

  it('a user can create a second business and becomes its owner', async () => {
    const owner = await registerUser(t.app);
    const res = await owner.agent
      .post('/api/v1/businesses')
      .set('X-CSRF-Token', owner.csrf)
      .send({ name: 'مطعم الياسمين', defaultLanguage: 'ar' });
    assert.equal(res.status, 201);
    assert.equal(res.body.role, 'owner');
    assert.match(res.body.business.slug, /^business-[0-9a-f]{6}$/);
    const list = await owner.agent.get('/api/v1/businesses');
    assert.equal(list.body.items.length, 2);
  });
});

describe('audit log', () => {
  it('is append-only at the database level', async () => {
    await registerUser(t.app);
    await assert.rejects(t.prisma.audit_logs.updateMany({ data: { action: 'tampered' } }), /append-only/);
    await assert.rejects(t.prisma.audit_logs.deleteMany(), /append-only/);
  });
});



