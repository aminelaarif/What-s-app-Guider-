import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { setupTestApp, registerUser, uniqueEmail, STRONG_PASSWORD } from '../helpers/testApp.js';

let t;
before(async () => { t = await setupTestApp(); });
after(async () => { await t.close(); });
beforeEach(async () => { await t.reset(); });

describe('register', () => {
  it('creates the user, their business with them as owner, and logs them in', async () => {
    const { agent, body, payload } = await registerUser(t.app);

    assert.equal(body.user.email, payload.email);
    assert.equal(body.memberships.length, 1);
    assert.equal(body.memberships[0].role, 'owner');
    assert.equal(body.business.name, 'Padel Club Test');
    assert.ok(body.csrfToken);
    assert.equal(body.user.password_hash, undefined, 'never return the password hash');

    const me = await agent.get('/api/v1/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.body.user.id, body.user.id);
  });

  it('sets an httpOnly, SameSite=Lax session cookie', async () => {
    const res = await request(t.app).post('/api/v1/auth/register').send({
      email: uniqueEmail(), password: STRONG_PASSWORD, fullName: 'A B', businessName: 'Biz',
    });
    const cookie = res.headers['set-cookie'].find((c) => c.startsWith('sid='));
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
  });

  it('stores an argon2id hash and only a hash of the session token', async () => {
    const res = await request(t.app).post('/api/v1/auth/register').send({
      email: uniqueEmail(), password: STRONG_PASSWORD, fullName: 'A B', businessName: 'Biz',
    });
    const token = res.headers['set-cookie'].find((c) => c.startsWith('sid=')).split(';')[0].slice(4);
    const user = await t.prisma.users.findFirst();
    const session = await t.prisma.user_sessions.findFirst();
    assert.match(user.password_hash, /^\$argon2id\$/);
    assert.notEqual(session.token_hash, token);
    assert.equal(session.token_hash.length, 64);
  });

  it('rejects a duplicate email (case-insensitive) with 409', async () => {
    const { payload } = await registerUser(t.app);
    const res = await request(t.app).post('/api/v1/auth/register').send({ ...payload, email: payload.email.toUpperCase() });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'EMAIL_TAKEN');
  });

  it('rejects weak passwords with a clear message', async () => {
    for (const password of ['short', 'password123', 'aaaaaaaaaaaa']) {
      const res = await request(t.app).post('/api/v1/auth/register').send({
        email: uniqueEmail(), password, fullName: 'A B', businessName: 'Biz',
      });
      assert.equal(res.status, 422, password);
      assert.equal(res.body.error.details[0].path, 'password');
    }
  });

  it('rejects invalid input with field details', async () => {
    const res = await request(t.app).post('/api/v1/auth/register').send({ email: 'nope', password: STRONG_PASSWORD });
    assert.equal(res.status, 422);
    const paths = res.body.error.details.map((d) => d.path);
    assert.ok(paths.includes('email'));
    assert.ok(paths.includes('fullName'));
    assert.ok(paths.includes('businessName'));
  });

  it('refuses non-JSON bodies (blocks form-based CSRF)', async () => {
    const res = await request(t.app).post('/api/v1/auth/login').type('form').send('email=a@b.com&password=x');
    assert.equal(res.status, 415);
  });
});

describe('login and logout', () => {
  it('logs in with the right password', async () => {
    const { payload } = await registerUser(t.app);
    const agent = request.agent(t.app);
    const res = await agent.post('/api/v1/auth/login').send({ email: payload.email, password: payload.password });
    assert.equal(res.status, 200);
    assert.ok(res.body.csrfToken);
    assert.equal((await agent.get('/api/v1/auth/me')).status, 200);
  });

  it('returns the same generic error for a wrong password and an unknown email', async () => {
    const { payload } = await registerUser(t.app);
    const wrong = await request(t.app).post('/api/v1/auth/login').send({ email: payload.email, password: 'wrong-password-123' });
    const unknown = await request(t.app).post('/api/v1/auth/login').send({ email: uniqueEmail(), password: 'wrong-password-123' });
    assert.equal(wrong.status, 401);
    assert.equal(unknown.status, 401);
    assert.deepEqual(wrong.body, unknown.body);
  });

  it('returns 401 from /me without a session', async () => {
    const res = await request(t.app).get('/api/v1/auth/me');
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, 'UNAUTHENTICATED');
  });

  it('requires the CSRF token to log out', async () => {
    const { agent } = await registerUser(t.app);
    const res = await agent.post('/api/v1/auth/logout').send({});
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'CSRF_TOKEN_INVALID');
  });

  it('logout revokes the session for real', async () => {
    const { agent, csrf } = await registerUser(t.app);
    const res = await agent.post('/api/v1/auth/logout').set('X-CSRF-Token', csrf).send({});
    assert.equal(res.status, 204);
    assert.equal((await agent.get('/api/v1/auth/me')).status, 401);
    const session = await t.prisma.user_sessions.findFirst();
    assert.ok(session.revoked_at);
  });

  it('rate-limits repeated login attempts (6th attempt in a minute → 429)', async () => {
    const { payload } = await registerUser(t.app);
    const statuses = [];
    for (let i = 0; i < 6; i += 1) {
      const res = await request(t.app).post('/api/v1/auth/login').send({ email: payload.email, password: 'wrong-password-123' });
      statuses.push(res.status);
    }
    assert.deepEqual(statuses, [401, 401, 401, 401, 401, 429]);
  });

  it('writes audit log entries', async () => {
    const { payload } = await registerUser(t.app);
    await request(t.app).post('/api/v1/auth/login').send({ email: payload.email, password: 'wrong-password-123' });
    await request(t.app).post('/api/v1/auth/login').send({ email: payload.email, password: payload.password });
    const actions = (await t.prisma.audit_logs.findMany({ orderBy: { id: 'asc' } })).map((r) => r.action);
    assert.deepEqual(actions, ['business.create', 'auth.register', 'auth.login_failed', 'auth.login']);
  });
});

describe('change password', () => {
  it('changes the password and logs out other sessions', async () => {
    const { agent, csrf, payload } = await registerUser(t.app);
    const other = request.agent(t.app);
    await other.post('/api/v1/auth/login').send({ email: payload.email, password: payload.password });
    assert.equal((await other.get('/api/v1/auth/me')).status, 200);

    const res = await agent
      .post('/api/v1/auth/password')
      .set('X-CSRF-Token', csrf)
      .send({ currentPassword: payload.password, newPassword: 'a-brand-new-passphrase' });
    assert.equal(res.status, 204);

    assert.equal((await agent.get('/api/v1/auth/me')).status, 200, 'current session stays logged in');
    assert.equal((await other.get('/api/v1/auth/me')).status, 401, 'other session is logged out');

    const oldLogin = await request(t.app).post('/api/v1/auth/login').send({ email: payload.email, password: payload.password });
    assert.equal(oldLogin.status, 401);
    const newLogin = await request(t.app).post('/api/v1/auth/login').send({ email: payload.email, password: 'a-brand-new-passphrase' });
    assert.equal(newLogin.status, 200);
  });

  it('rejects a wrong current password', async () => {
    const { agent, csrf } = await registerUser(t.app);
    const res = await agent
      .post('/api/v1/auth/password')
      .set('X-CSRF-Token', csrf)
      .send({ currentPassword: 'not-my-password', newPassword: 'a-brand-new-passphrase' });
    assert.equal(res.status, 422);
    assert.equal(res.body.error.details[0].path, 'currentPassword');
  });
});

describe('update my profile', () => {
  it('saves the preferred UI language and name', async () => {
    const { agent, csrf } = await registerUser(t.app);
    const res = await agent.patch('/api/v1/auth/me').set('X-CSRF-Token', csrf).send({ preferredLanguage: 'ar-TN', fullName: 'Amine L' });
    assert.equal(res.status, 200);
    assert.equal(res.body.user.preferredLanguage, 'ar-TN');
    assert.equal(res.body.user.fullName, 'Amine L');
  });

  it('rejects unknown languages and fields', async () => {
    const { agent, csrf } = await registerUser(t.app);
    assert.equal((await agent.patch('/api/v1/auth/me').set('X-CSRF-Token', csrf).send({ preferredLanguage: 'de' })).status, 422);
    assert.equal((await agent.patch('/api/v1/auth/me').set('X-CSRF-Token', csrf).send({ email: 'x@y.com' })).status, 422);
  });
});
