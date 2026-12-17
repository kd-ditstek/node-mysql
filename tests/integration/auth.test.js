'use strict';

const h = require('../helpers');
const { getQueue, QUEUES } = require('../../src/queues');
const { RefreshToken, User, Notification } = require('../../src/database/models');

/** Reads the raw token that was handed to the email job (it is never stored in MySQL). */
async function tokenFromEmailJob(userId, template) {
  const notification = await Notification.findOne({ where: { userId, template }, order: [['id', 'DESC']] });
  const job = await getQueue(QUEUES.EMAIL).getJob(`notification-${notification.id}`);
  return { notification, token: job.data.data.token };
}

describe('Authentication', () => {
  let org;

  beforeAll(async () => {
    await h.resetDatabase();
    org = await h.createOrganization({ slug: 'auth-shop' });
  });
  afterAll(() => h.closeResources());

  describe('registration', () => {
    test('registers a customer, hashes the password and assigns the customer role', async () => {
      const res = await h.request().post('/api/v1/auth/register').send({
        firstName: 'Reg',
        lastName: 'User',
        email: 'Reg.User@Example.test',
        password: 'Str0ng!Pass',
        organizationSlug: 'auth-shop',
      });
      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.user.email).toBe('reg.user@example.test');
      expect(res.body.data.user).not.toHaveProperty('passwordHash');

      const stored = await User.scope('withPassword').findOne({ where: { email: 'reg.user@example.test' } });
      expect(stored.passwordHash).toMatch(/^\$argon2id\$/);
      expect(stored.passwordHash).not.toContain('Str0ng!Pass');

      const tokens = await h.login('reg.user@example.test', 'Str0ng!Pass');
      const me = await h.authed(tokens.accessToken).get('/api/v1/auth/me');
      expect(me.body.data.roles).toEqual(['customer']);
      expect(me.body.data.permissions).toContain('orders:create');
    });

    test('rejects duplicate emails and weak passwords with field errors', async () => {
      const dup = await h.request().post('/api/v1/auth/register').send({
        firstName: 'A',
        lastName: 'B',
        email: 'reg.user@example.test',
        password: 'Str0ng!Pass',
        organizationSlug: 'auth-shop',
      });
      expect(dup.status).toBe(409);

      const weak = await h.request().post('/api/v1/auth/register').send({
        firstName: 'A',
        lastName: 'B',
        email: 'weak@example.test',
        password: 'password',
        organizationSlug: 'auth-shop',
      });
      expect(weak.status).toBe(422);
      expect(weak.body.errors.map((e) => e.field)).toContain('password');
    });

    test('activation flow: pending account cannot log in until activated', async () => {
      const authService = require('../../src/modules/auth/auth.service');
      const { user } = await authService.register(
        {
          firstName: 'Pen',
          lastName: 'Ding',
          email: 'pending@example.test',
          password: 'Str0ng!Pass',
          organizationSlug: 'auth-shop',
        },
        {},
        { requireActivation: true },
      );
      expect(user.status).toBe('pending');

      const blocked = await h
        .request()
        .post('/api/v1/auth/login')
        .send({ email: 'pending@example.test', password: 'Str0ng!Pass' });
      expect(blocked.status).toBe(403);
      expect(blocked.body.code).toBe('ACCOUNT_NOT_ACTIVATED');

      const { notification, token } = await tokenFromEmailJob(user.id, 'account_activation');
      expect(notification.body).not.toContain(token); // secret never persisted
      expect(notification.data).toBeNull();

      const activated = await h.request().post('/api/v1/auth/activate').send({ token });
      expect(activated.status).toBe(200);
      expect(activated.body.data.status).toBe('active');

      const reused = await h.request().post('/api/v1/auth/activate').send({ token });
      expect(reused.status).toBe(400);
      await h.login('pending@example.test', 'Str0ng!Pass');
    });
  });

  describe('login', () => {
    test('returns tokens and profile; wrong credentials give a generic error', async () => {
      const user = await h.createUser({ organization: org, role: 'manager' });
      const ok = await h.request().post('/api/v1/auth/login').send({ email: user.email, password: h.PASSWORD });
      expect(ok.status).toBe(200);
      expect(ok.body.data.tokens).toMatchObject({ tokenType: 'Bearer', expiresIn: 900 });
      expect(ok.body.data.user.permissions).toContain('products:manage');

      const wrongPw = await h.request().post('/api/v1/auth/login').send({ email: user.email, password: 'Wrong!Pass1' });
      const noUser = await h
        .request()
        .post('/api/v1/auth/login')
        .send({ email: 'ghost@example.test', password: 'Wrong!Pass1' });
      expect(wrongPw.status).toBe(401);
      expect(noUser.status).toBe(401);
      expect(wrongPw.body.message).toBe(noUser.body.message); // no user enumeration
    });

    test('locks the account after repeated failures', async () => {
      const user = await h.createUser({ organization: org });
      for (let i = 0; i < 5; i += 1) {
        await h.request().post('/api/v1/auth/login').send({ email: user.email, password: 'Wrong!Pass1' });
      }
      const locked = await h.request().post('/api/v1/auth/login').send({ email: user.email, password: h.PASSWORD });
      expect(locked.status).toBe(423);
      expect(locked.body.code).toBe('ACCOUNT_LOCKED');
    });

    test('deactivated accounts cannot log in', async () => {
      const user = await h.createUser({ organization: org, status: 'inactive' });
      const res = await h.request().post('/api/v1/auth/login').send({ email: user.email, password: h.PASSWORD });
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('ACCOUNT_DISABLED');
    });
  });

  describe('protected routes', () => {
    test('require a valid bearer token', async () => {
      expect((await h.request().get('/api/v1/auth/me')).status).toBe(401);
      const bad = await h.request().get('/api/v1/auth/me').set('Authorization', 'Bearer not.a.jwt');
      expect(bad.status).toBe(401);
      expect(bad.body).toMatchObject({ success: false, code: 'UNAUTHORIZED' });
    });

    test('a refresh token cannot be used as an access token', async () => {
      const { tokens } = await h.actor({ organization: org });
      const res = await h.request().get('/api/v1/auth/me').set('Authorization', `Bearer ${tokens.refreshToken}`);
      expect(res.status).toBe(401);
    });
  });

  describe('refresh token rotation', () => {
    test('rotates tokens; each refresh token works only once', async () => {
      const { tokens } = await h.actor({ organization: org });
      const first = await h.request().post('/api/v1/auth/refresh').send({ refreshToken: tokens.refreshToken });
      expect(first.status).toBe(200);
      const rotated = first.body.data.tokens;
      expect(rotated.refreshToken).not.toBe(tokens.refreshToken);
      expect((await h.authed(rotated.accessToken).get('/api/v1/auth/me')).status).toBe(200);

      const second = await h.request().post('/api/v1/auth/refresh').send({ refreshToken: rotated.refreshToken });
      expect(second.status).toBe(200);
    });

    test('re-using a rotated token revokes the whole session family', async () => {
      const { user, tokens } = await h.actor({ organization: org });
      const rotated = (await h.request().post('/api/v1/auth/refresh').send({ refreshToken: tokens.refreshToken })).body
        .data.tokens;

      const replay = await h.request().post('/api/v1/auth/refresh').send({ refreshToken: tokens.refreshToken });
      expect(replay.status).toBe(401);
      expect(replay.body.code).toBe('REFRESH_TOKEN_REUSED');

      // The legitimate (latest) token of the family is now revoked too...
      const legit = await h.request().post('/api/v1/auth/refresh').send({ refreshToken: rotated.refreshToken });
      expect(legit.status).toBe(401);
      // ...and so are access tokens issued for that session.
      expect((await h.authed(rotated.accessToken).get('/api/v1/auth/me')).status).toBe(401);

      const live = await RefreshToken.count({ where: { userId: user.id, revokedAt: null } });
      expect(live).toBe(0);
      const { AuditLog } = h.models;
      expect(await AuditLog.count({ where: { action: 'auth.refresh_token_reuse', userId: user.id } })).toBe(1);
    });

    test('refresh tokens are stored hashed', async () => {
      const { user, tokens } = await h.actor({ organization: org });
      const rows = await RefreshToken.findAll({ where: { userId: user.id } });
      expect(rows.some((r) => r.tokenHash === tokens.refreshToken)).toBe(false);
      expect(rows[0].tokenHash).toMatch(/^[0-9a-f]{64}$/);
    });

    test('deactivating a user blocks refresh', async () => {
      const { user, tokens } = await h.actor({ organization: org });
      await user.update({ status: 'inactive' });
      const res = await h.request().post('/api/v1/auth/refresh').send({ refreshToken: tokens.refreshToken });
      expect(res.status).toBe(403);
    });
  });

  describe('logout and sessions', () => {
    test('logout revokes the session and its access token immediately', async () => {
      const { tokens, api } = await h.actor({ organization: org });
      expect((await api.post('/api/v1/auth/logout').send({})).status).toBe(200);
      expect((await api.get('/api/v1/auth/me')).status).toBe(401);
      expect((await h.request().post('/api/v1/auth/refresh').send({ refreshToken: tokens.refreshToken })).status).toBe(
        401,
      );
    });

    test('logout from all sessions', async () => {
      const user = await h.createUser({ organization: org });
      const a = await h.login(user.email);
      const b = await h.login(user.email);
      const sessions = await h.authed(a.accessToken).get('/api/v1/auth/sessions');
      expect(sessions.body.data).toHaveLength(2);
      expect(sessions.body.data.filter((s) => s.current)).toHaveLength(1);

      await h.authed(a.accessToken).post('/api/v1/auth/logout').send({ allSessions: true });
      expect((await h.authed(b.accessToken).get('/api/v1/auth/me')).status).toBe(401);
    });

    test('revoke a single other session', async () => {
      const user = await h.createUser({ organization: org });
      const a = await h.login(user.email);
      const b = await h.login(user.email);
      const list = (await h.authed(a.accessToken).get('/api/v1/auth/sessions')).body.data;
      const other = list.find((s) => !s.current);
      expect((await h.authed(a.accessToken).delete(`/api/v1/auth/sessions/${other.id}`)).status).toBe(200);
      expect((await h.authed(b.accessToken).get('/api/v1/auth/me')).status).toBe(401);
      expect((await h.authed(a.accessToken).get('/api/v1/auth/me')).status).toBe(200);
    });
  });

  describe('password management', () => {
    test('forgot + reset password; old sessions are revoked', async () => {
      const user = await h.createUser({ organization: org });
      const old = await h.login(user.email);

      const generic = await h.request().post('/api/v1/auth/forgot-password').send({ email: 'nobody@example.test' });
      const real = await h.request().post('/api/v1/auth/forgot-password').send({ email: user.email });
      expect(generic.status).toBe(200);
      expect(real.body.message).toBe(generic.body.message);

      const { token } = await tokenFromEmailJob(user.id, 'password_reset');
      const reset = await h.request().post('/api/v1/auth/reset-password').send({ token, password: 'N3w!Password' });
      expect(reset.status).toBe(200);

      expect((await h.request().post('/api/v1/auth/refresh').send({ refreshToken: old.refreshToken })).status).toBe(
        401,
      );
      await expect(h.login(user.email)).rejects.toThrow();
      await h.login(user.email, 'N3w!Password');
      expect(
        (await h.request().post('/api/v1/auth/reset-password').send({ token, password: 'An0ther!Pass' })).status,
      ).toBe(400);
    });

    test('change password verifies the current one and returns fresh tokens', async () => {
      const { user, api, tokens } = await h.actor({ organization: org });
      const wrong = await api
        .post('/api/v1/auth/change-password')
        .send({ currentPassword: 'Nope!1234', newPassword: 'Ch4nged!Pass' });
      expect(wrong.status).toBe(400);

      const ok = await api
        .post('/api/v1/auth/change-password')
        .send({ currentPassword: h.PASSWORD, newPassword: 'Ch4nged!Pass' });
      expect(ok.status).toBe(200);
      const fresh = ok.body.data.tokens;
      expect((await h.authed(fresh.accessToken).get('/api/v1/auth/me')).status).toBe(200);
      expect((await h.request().post('/api/v1/auth/refresh').send({ refreshToken: tokens.refreshToken })).status).toBe(
        401,
      );
      await h.login(user.email, 'Ch4nged!Pass');
    });
  });
});
