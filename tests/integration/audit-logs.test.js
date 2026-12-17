'use strict';

const h = require('../helpers');
const { AuditLog } = require('../../src/database/models');

describe('Audit logging', () => {
  let org;
  let admin;

  beforeAll(async () => {
    await h.resetDatabase();
    org = await h.createOrganization();
    admin = await h.actor({ organization: org, role: 'admin' });
  });
  afterAll(() => h.closeResources());

  test('records logins with request metadata', async () => {
    const user = await h.createUser({ organization: org });
    const res = await h
      .request()
      .post('/api/v1/auth/login')
      .set('User-Agent', 'jest-agent')
      .send({ email: user.email, password: h.PASSWORD });
    const entry = await AuditLog.findOne({ where: { action: 'auth.login', userId: user.id } });
    expect(entry).toMatchObject({
      organizationId: org.id,
      entity: 'user',
      entityId: String(user.id),
      userAgent: 'jest-agent',
    });
    expect(entry.requestId).toBe(res.headers['x-request-id']);
    expect(entry.ipAddress).toBeTruthy();
  });

  test('records failed logins', async () => {
    const user = await h.createUser({ organization: org });
    await h.request().post('/api/v1/auth/login').send({ email: user.email, password: 'Wrong!Pass1' });
    expect(await AuditLog.count({ where: { action: 'auth.login_failed', userId: user.id } })).toBe(1);
  });

  test('records create/update/delete with a field diff and correlates the request id', async () => {
    const created = await admin.api
      .post('/api/v1/products')
      .set('X-Request-Id', 'req_trace_abc12345')
      .send({ sku: 'AUD-1', name: 'Audited', price: 5 });
    const id = String(created.body.data.id);
    await admin.api.patch(`/api/v1/products/${id}`).send({ price: 7 });
    await admin.api.delete(`/api/v1/products/${id}`);

    const entries = await AuditLog.findAll({ where: { entity: 'product', entityId: id }, order: [['id', 'ASC']] });
    expect(entries.map((e) => e.action)).toEqual(['create', 'update', 'delete']);
    expect(entries[0]).toMatchObject({ userId: admin.user.id, requestId: 'req_trace_abc12345' });
    expect(entries[1].metadata.changes.price).toEqual({ from: '5.00', to: 7 });
  });

  test('records role and permission changes', async () => {
    const user = await h.createUser({ organization: org, role: 'employee' });
    const roles = (await admin.api.get('/api/v1/roles')).body.data;
    await admin.api
      .put(`/api/v1/users/${user.id}/roles`)
      .send({ roleIds: [roles.find((r) => r.slug === 'manager').id] });
    const entry = await AuditLog.findOne({ where: { action: 'role.assign', entityId: String(user.id) } });
    expect(entry.metadata).toEqual({ from: ['employee'], to: ['manager'] });
  });

  test('never stores passwords or tokens', async () => {
    const user = await h.createUser({ organization: org });
    const tokens = await h.login(user.email);
    await h
      .authed(tokens.accessToken)
      .post('/api/v1/auth/change-password')
      .send({ currentPassword: h.PASSWORD, newPassword: 'Ch4nged!Pass' });
    await h.request().post('/api/v1/auth/refresh').send({ refreshToken: tokens.refreshToken });
    const dump = JSON.stringify(await AuditLog.findAll({ where: { userId: user.id } }));
    expect(dump).not.toContain(h.PASSWORD);
    expect(dump).not.toContain('Ch4nged!Pass');
    expect(dump).not.toContain(tokens.refreshToken);
    expect(dump).not.toContain(tokens.accessToken);
  });

  test('can be searched and filtered by admins', async () => {
    const res = await admin.api.get('/api/v1/audit-logs?entity=product&action=create&limit=5');
    expect(res.status).toBe(200);
    expect(res.body.data.every((e) => e.entity === 'product' && e.action === 'create')).toBe(true);
    expect(res.body.data[0].user).toMatchObject({ id: admin.user.id });
    const today = new Date().toISOString().slice(0, 10);
    const ranged = await admin.api.get(`/api/v1/audit-logs?from=${today}&to=${today}`);
    expect(ranged.body.meta.pagination.total).toBeGreaterThan(0);
    const single = await admin.api.get(`/api/v1/audit-logs/${res.body.data[0].id}`);
    expect(single.status).toBe(200);
  });
});
