'use strict';

const h = require('../helpers');

describe('User management', () => {
  let org;
  let admin;

  beforeAll(async () => {
    await h.resetDatabase();
    org = await h.createOrganization();
    admin = await h.actor({ organization: org, role: 'admin' });
  });
  afterAll(() => h.closeResources());

  test('create, read, update and soft delete a user', async () => {
    const created = await admin.api.post('/api/v1/users').send({
      firstName: 'Nora',
      lastName: 'New',
      email: 'nora@example.test',
      password: 'Str0ng!Pass',
    });
    expect(created.status).toBe(201);
    expect(created.body.data.roles.map((r) => r.slug)).toEqual(['employee']);
    expect(created.body.data.organizationId).toBe(org.id);
    const id = created.body.data.id;

    const fetched = await admin.api.get(`/api/v1/users/${id}`);
    expect(fetched.body.data).toMatchObject({ email: 'nora@example.test', fullName: 'Nora New' });
    expect(fetched.body.data).not.toHaveProperty('passwordHash');

    const updated = await admin.api.patch(`/api/v1/users/${id}`).send({ lastName: 'Renamed' });
    expect(updated.body.data.lastName).toBe('Renamed');

    expect((await admin.api.delete(`/api/v1/users/${id}`)).status).toBe(200);
    expect((await admin.api.get(`/api/v1/users/${id}`)).status).toBe(404);
    const deleted = await h.models.User.findByPk(id, { paranoid: false });
    expect(deleted.deletedAt).not.toBeNull();
  });

  test('list supports search, filters, pagination and sorting', async () => {
    for (const name of ['Zed', 'Amy', 'Bob']) {
      await h.createUser({
        organization: org,
        role: 'customer',
        firstName: name,
        email: `${name.toLowerCase()}.${h.unique('u')}@example.test`,
      });
    }
    await h.createUser({ organization: org, role: 'employee', status: 'inactive', firstName: 'Ina' });

    const page = await admin.api.get('/api/v1/users?limit=2&page=1&sortBy=firstName&sortOrder=asc');
    expect(page.status).toBe(200);
    expect(page.body.data).toHaveLength(2);
    expect(page.body.meta.pagination).toMatchObject({ page: 1, limit: 2 });
    expect(page.body.meta.pagination.total).toBeGreaterThanOrEqual(5);
    expect(page.body.data[0].firstName <= page.body.data[1].firstName).toBe(true);

    const search = await admin.api.get('/api/v1/users?search=zed');
    expect(search.body.data.map((u) => u.firstName)).toEqual(['Zed']);

    const customers = await admin.api.get('/api/v1/users?role=customer');
    expect(customers.body.data.every((u) => u.roles.some((r) => r.slug === 'customer'))).toBe(true);

    const inactive = await admin.api.get('/api/v1/users?status=inactive');
    expect(inactive.body.data.map((u) => u.firstName)).toEqual(['Ina']);

    expect((await admin.api.get('/api/v1/users?sortBy=passwordHash')).status).toBe(422);
  });

  test('guards against self-destructive actions and duplicates', async () => {
    expect((await admin.api.delete(`/api/v1/users/${admin.user.id}`)).status).toBe(400);
    expect((await admin.api.patch(`/api/v1/users/${admin.user.id}/status`).send({ status: 'inactive' })).status).toBe(
      400,
    );
    const dup = await admin.api
      .post('/api/v1/users')
      .send({ firstName: 'A', lastName: 'B', email: admin.user.email, password: 'Str0ng!Pass' });
    expect(dup.status).toBe(409);
  });

  test('users can update their own profile only with allowed fields', async () => {
    const me = await h.actor({ organization: org, role: 'customer' });
    const res = await me.api
      .patch('/api/v1/users/me/profile')
      .send({ firstName: 'Self', status: 'active', email: 'hijack@example.test' });
    expect(res.status).toBe(200);
    expect(res.body.data.firstName).toBe('Self');
    expect(res.body.data.email).toBe(me.user.email); // unknown keys are stripped
  });
});
