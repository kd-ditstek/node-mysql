'use strict';

const h = require('../helpers');

describe('Role-based access control', () => {
  let org;
  let admin;

  beforeAll(async () => {
    await h.resetDatabase();
    org = await h.createOrganization();
    admin = await h.actor({ organization: org, role: 'admin' });
  });
  afterAll(() => h.closeResources());

  test.each([
    ['customer', 'get', '/api/v1/users', 403],
    ['customer', 'post', '/api/v1/products', 403],
    ['customer', 'get', '/api/v1/audit-logs', 403],
    ['employee', 'post', '/api/v1/products', 403],
    ['employee', 'get', '/api/v1/products', 200],
    ['manager', 'get', '/api/v1/users', 200],
    ['manager', 'post', '/api/v1/users', 403],
    ['manager', 'get', '/api/v1/reports', 200],
    ['admin', 'get', '/api/v1/webhooks', 200],
    ['admin', 'get', '/api/v1/organizations', 403], // platform permission
    ['admin', 'get', '/api/v1/admin/queues', 403], // platform permission
  ])('%s %s %s -> %i', async (role, method, url, status) => {
    const { api } = await h.actor({ organization: org, role });
    const res = await api[method](url).send({});
    // A 422 means authorization passed and validation ran, which is what we assert for writes.
    if (status === 200 && method !== 'get') expect([200, 201, 422]).toContain(res.status);
    else expect(res.status).toBe(status);
    if (status === 403) expect(res.body).toMatchObject({ success: false, code: 'FORBIDDEN' });
  });

  test('super admin can access platform endpoints', async () => {
    const root = await h.actor({ role: 'super_admin' });
    expect((await root.api.get('/api/v1/organizations')).status).toBe(200);
    expect((await root.api.get('/api/v1/admin/queues')).status).toBe(200);
  });

  test('custom roles: create, assign, and permission changes take effect immediately', async () => {
    const created = await admin.api
      .post('/api/v1/roles')
      .send({ name: 'Stock Clerk', permissions: ['products:read', 'inventory:read'] });
    expect(created.status).toBe(201);
    const roleId = created.body.data.id;

    const clerk = await h.actor({ organization: org, role: 'employee' });
    expect((await admin.api.put(`/api/v1/users/${clerk.user.id}/roles`).send({ roleIds: [roleId] })).status).toBe(200);
    expect((await clerk.api.get('/api/v1/inventory')).status).toBe(200);
    expect((await clerk.api.get('/api/v1/orders')).status).toBe(403);

    // Granting a permission is reflected on the very next request (cache invalidation).
    await admin.api
      .put(`/api/v1/roles/${roleId}/permissions`)
      .send({ permissions: ['products:read', 'inventory:read', 'orders:read'] });
    expect((await clerk.api.get('/api/v1/orders')).status).toBe(200);

    // Revocation is immediate as well.
    await admin.api.put(`/api/v1/roles/${roleId}/permissions`).send({ permissions: ['products:read'] });
    expect((await clerk.api.get('/api/v1/inventory')).status).toBe(403);
  });

  test('roles cannot be used to escalate privileges', async () => {
    const platform = await admin.api
      .post('/api/v1/roles')
      .send({ name: 'Sneaky', permissions: ['organizations:manage'] });
    expect(platform.status).toBe(400);

    const roles = (await admin.api.get('/api/v1/roles')).body.data;
    const superAdminRole = roles.find((r) => r.slug === 'super_admin');
    const victim = await h.createUser({ organization: org, role: 'employee' });
    const grant = await admin.api.put(`/api/v1/users/${victim.id}/roles`).send({ roleIds: [superAdminRole.id] });
    expect(grant.status).toBe(403);

    // A manager (roles:read only) cannot create roles at all.
    const manager = await h.actor({ organization: org, role: 'manager' });
    expect((await manager.api.post('/api/v1/roles').send({ name: 'X', permissions: ['products:read'] })).status).toBe(
      403,
    );
  });

  test('system roles are immutable and assigned roles cannot be deleted', async () => {
    const roles = (await admin.api.get('/api/v1/roles')).body.data;
    const system = roles.find((r) => r.slug === 'manager');
    expect((await admin.api.patch(`/api/v1/roles/${system.id}`).send({ name: 'Boss' })).status).toBe(403);

    const custom = (await admin.api.post('/api/v1/roles').send({ name: 'Temp Role', permissions: ['posts:read'] })).body
      .data;
    const user = await h.createUser({ organization: org, role: 'employee' });
    await admin.api.put(`/api/v1/users/${user.id}/roles`).send({ roleIds: [custom.id] });
    expect((await admin.api.delete(`/api/v1/roles/${custom.id}`)).status).toBe(409);
  });

  test('deactivating a user rejects their existing access token', async () => {
    const victim = await h.actor({ organization: org, role: 'employee' });
    expect((await victim.api.get('/api/v1/products')).status).toBe(200);
    expect((await admin.api.patch(`/api/v1/users/${victim.user.id}/status`).send({ status: 'inactive' })).status).toBe(
      200,
    );
    expect((await victim.api.get('/api/v1/products')).status).toBe(401);
  });

  test('permission catalogue is listed', async () => {
    const res = await admin.api.get('/api/v1/permissions');
    expect(res.status).toBe(200);
    expect(res.body.data.map((p) => p.key)).toEqual(expect.arrayContaining(['users:read', 'orders:create']));
  });
});
