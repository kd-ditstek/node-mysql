'use strict';

const h = require('../helpers');

describe('Organizations and tenant isolation', () => {
  let acme;
  let globex;
  let acmeAdmin;
  let globexAdmin;
  let root;
  let globexProduct;
  let globexUser;

  beforeAll(async () => {
    await h.resetDatabase();
    acme = await h.createOrganization({ slug: 'acme-t' });
    globex = await h.createOrganization({ slug: 'globex-t' });
    acmeAdmin = await h.actor({ organization: acme, role: 'admin' });
    globexAdmin = await h.actor({ organization: globex, role: 'admin' });
    root = await h.actor({ role: 'super_admin' });
    globexProduct = await h.createProduct(globex);
    globexUser = await h.createUser({ organization: globex, role: 'customer' });
  });
  afterAll(() => h.closeResources());

  describe('isolation', () => {
    test('records of another organization are invisible (404, not 403)', async () => {
      expect((await acmeAdmin.api.get(`/api/v1/products/${globexProduct.id}`)).status).toBe(404);
      expect((await acmeAdmin.api.get(`/api/v1/users/${globexUser.id}`)).status).toBe(404);
      expect((await acmeAdmin.api.patch(`/api/v1/products/${globexProduct.id}`).send({ name: 'Hacked' })).status).toBe(
        404,
      );
      expect((await acmeAdmin.api.delete(`/api/v1/users/${globexUser.id}`)).status).toBe(404);
      expect(
        (await acmeAdmin.api.post(`/api/v1/inventory/${globexProduct.id}/adjust`).send({ change: -1 })).status,
      ).toBe(404);
      expect((await acmeAdmin.api.get(`/api/v1/organizations/${globex.id}`)).status).toBe(404);
    });

    test('lists only contain own records', async () => {
      await h.createProduct(acme);
      const products = await acmeAdmin.api.get('/api/v1/products');
      expect(products.body.data.length).toBeGreaterThan(0);
      expect(products.body.data.every((p) => p.organizationId === acme.id)).toBe(true);
      const users = await acmeAdmin.api.get('/api/v1/users?limit=100');
      expect(users.body.data.every((u) => u.organizationId === acme.id)).toBe(true);
    });

    test('cannot switch tenant with the X-Organization-Id header', async () => {
      const res = await h.authed(acmeAdmin.token, { 'X-Organization-Id': String(globex.id) }).get('/api/v1/products');
      expect(res.status).toBe(403);
    });

    test('cannot order products of another organization', async () => {
      const customer = await h.actor({ organization: acme, role: 'customer' });
      const res = await customer.api
        .post('/api/v1/orders')
        .set('Idempotency-Key', 'cross-tenant-1')
        .send({ items: [{ productId: globexProduct.id, quantity: 1 }] });
      expect(res.status).toBe(422);
      expect(await h.models.Inventory.findOne({ where: { productId: globexProduct.id } })).toMatchObject({
        quantity: 10,
      });
    });

    test('roles created in one organization are not usable in another', async () => {
      const role = (
        await globexAdmin.api.post('/api/v1/roles').send({ name: 'Globex Only', permissions: ['products:read'] })
      ).body.data;
      expect((await acmeAdmin.api.get(`/api/v1/roles/${role.id}`)).status).toBe(404);
      const acmeUser = await h.createUser({ organization: acme, role: 'employee' });
      expect((await acmeAdmin.api.put(`/api/v1/users/${acmeUser.id}/roles`).send({ roleIds: [role.id] })).status).toBe(
        400,
      );
    });

    test('audit logs are scoped to the organization', async () => {
      const logs = await acmeAdmin.api.get('/api/v1/audit-logs?limit=100');
      expect(logs.status).toBe(200);
      expect(logs.body.data.every((l) => l.organizationId === acme.id)).toBe(true);
    });

    test('super admin can target a specific organization explicitly', async () => {
      const res = await h
        .authed(root.token, { 'X-Organization-Id': String(globex.id) })
        .get(`/api/v1/products/${globexProduct.id}`);
      expect(res.status).toBe(200);
      const create = await root.api.post('/api/v1/products').send({ sku: 'NO-TENANT', name: 'Nope', price: 1 });
      expect(create.status).toBe(400);
      expect(create.body.code).toBe('ORGANIZATION_REQUIRED');
    });
  });

  describe('organization management', () => {
    test('super admin creates an organization with its first admin', async () => {
      const res = await root.api.post('/api/v1/organizations').send({
        name: 'Initech',
        slug: 'initech',
        admin: { firstName: 'Bill', lastName: 'L', email: 'bill@initech.test', password: 'Str0ng!Pass' },
      });
      expect(res.status).toBe(201);
      const tokens = await h.login('bill@initech.test', 'Str0ng!Pass');
      const current = await h.authed(tokens.accessToken).get('/api/v1/organizations/current');
      expect(current.body.data).toMatchObject({ slug: 'initech', memberCount: 1 });
      expect((await root.api.post('/api/v1/organizations').send({ name: 'Dup', slug: 'initech' })).status).toBe(409);
    });

    test('org admin updates details but not the slug, and manages members', async () => {
      const upd = await acmeAdmin.api
        .patch(`/api/v1/organizations/${acme.id}`)
        .send({ name: 'Acme Renamed', slug: 'hijacked' });
      expect(upd.status).toBe(200);
      expect(upd.body.data).toMatchObject({ name: 'Acme Renamed', slug: 'acme-t' });

      const member = await acmeAdmin.api
        .post(`/api/v1/organizations/${acme.id}/users`)
        .send({ firstName: 'M', lastName: 'One', email: 'member1@acme.test', password: 'Str0ng!Pass' });
      expect(member.status).toBe(201);
      const memberId = member.body.data.id;

      const promoted = await acmeAdmin.api.post(`/api/v1/organizations/${acme.id}/admins/${memberId}`);
      expect(promoted.body.data.roles.map((r) => r.slug)).toContain('admin');
      const demoted = await acmeAdmin.api.delete(`/api/v1/organizations/${acme.id}/admins/${memberId}`);
      expect(demoted.body.data.roles.map((r) => r.slug)).not.toContain('admin');

      const members = await acmeAdmin.api.get(`/api/v1/organizations/${acme.id}/users`);
      expect(members.body.data.map((u) => u.id)).toContain(memberId);
      expect((await acmeAdmin.api.delete(`/api/v1/organizations/${acme.id}/users/${memberId}`)).status).toBe(200);

      expect(
        (
          await acmeAdmin.api
            .post(`/api/v1/organizations/${globex.id}/users`)
            .send({ firstName: 'X', lastName: 'Y', email: 'x@y.test', password: 'Str0ng!Pass' })
        ).status,
      ).toBe(404);
    });

    test('the last organization admin cannot be removed', async () => {
      const lonely = await h.createOrganization();
      const soleAdmin = await h.actor({ organization: lonely, role: 'admin' });
      const res = await root.api.delete(`/api/v1/organizations/${lonely.id}/admins/${soleAdmin.user.id}`);
      expect(res.status).toBe(400);
    });

    test('deactivating an organization blocks all of its members immediately', async () => {
      const org = await h.createOrganization();
      const member = await h.actor({ organization: org, role: 'manager' });
      expect((await member.api.get('/api/v1/products')).status).toBe(200);
      expect((await root.api.patch(`/api/v1/organizations/${org.id}/status`).send({ status: 'inactive' })).status).toBe(
        200,
      );
      expect((await member.api.get('/api/v1/products')).status).toBe(401);
      expect(
        (await h.request().post('/api/v1/auth/login').send({ email: member.user.email, password: h.PASSWORD })).status,
      ).toBe(403);
      expect((await root.api.delete(`/api/v1/organizations/${org.id}`)).status).toBe(200);
    });
  });
});
