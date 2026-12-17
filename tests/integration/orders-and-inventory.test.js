'use strict';

const h = require('../helpers');
const { Order, OrderItem, Inventory, InventoryMovement, AuditLog } = require('../../src/database/models');

const stockOf = async (productId) => (await Inventory.findOne({ where: { productId } })).quantity;

describe('Orders, inventory and transactions', () => {
  let org;
  let manager;
  let customer;
  let seq = 0;
  const key = () => `test-key-${Date.now()}-${(seq += 1)}`;
  const placeOrder = (actor, items, idempotencyKey = key(), extra = {}) =>
    actor.api
      .post('/api/v1/orders')
      .set('Idempotency-Key', idempotencyKey)
      .send({ items, ...extra });

  beforeAll(async () => {
    await h.resetDatabase();
    org = await h.createOrganization();
    manager = await h.actor({ organization: org, role: 'manager' });
    customer = await h.actor({ organization: org, role: 'customer' });
  });
  afterAll(() => h.closeResources());

  describe('products', () => {
    test('manager creates a product with initial stock; duplicate SKU rejected', async () => {
      const res = await manager.api
        .post('/api/v1/products')
        .send({ sku: 'P-100', name: 'Widget', price: '19.99', initialQuantity: 7 });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ sku: 'P-100', price: '19.99', inventory: { quantity: 7 } });
      expect(await InventoryMovement.count({ where: { productId: res.body.data.id, reason: 'initial' } })).toBe(1);
      expect((await manager.api.post('/api/v1/products').send({ sku: 'P-100', name: 'Again', price: 1 })).status).toBe(
        409,
      );
    });

    test('validation errors are reported per field', async () => {
      const res = await manager.api.post('/api/v1/products').send({ sku: 'bad sku!', price: -5 });
      expect(res.status).toBe(422);
      expect(res.body.errors.map((e) => e.field)).toEqual(expect.arrayContaining(['sku', 'name', 'price']));
    });

    test('product list is cached and invalidated on change', async () => {
      const first = await customer.api.get('/api/v1/products?search=Widget');
      expect(first.body.data).toHaveLength(1);
      const id = first.body.data[0].id;
      await manager.api.patch(`/api/v1/products/${id}`).send({ name: 'Widget Pro' });
      const second = await customer.api.get('/api/v1/products?search=Widget');
      expect(second.body.data[0].name).toBe('Widget Pro');
    });

    test('customers only see active products', async () => {
      const hidden = await h.createProduct(org, { status: 'inactive', name: 'Hidden thing' });
      expect((await customer.api.get(`/api/v1/products/${hidden.id}`)).status).toBe(404);
      const list = await customer.api.get('/api/v1/products?status=inactive&limit=100');
      expect(list.body.data.every((p) => p.status === 'active')).toBe(true);
      expect((await manager.api.get(`/api/v1/products/${hidden.id}`)).status).toBe(200);
    });
  });

  describe('order placement', () => {
    test('creates the order and decrements stock atomically', async () => {
      const a = await h.createProduct(org, { quantity: 10, price: '12.50' });
      const b = await h.createProduct(org, { quantity: 5, price: '0.10' });
      const res = await placeOrder(customer, [
        { productId: a.id, quantity: 2 },
        { productId: b.id, quantity: 3 },
        { productId: a.id, quantity: 1 }, // duplicate lines are merged
      ]);
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ status: 'confirmed', total: '37.80', customerId: customer.user.id });
      expect(res.body.data.items).toHaveLength(2);
      expect(await stockOf(a.id)).toBe(7);
      expect(await stockOf(b.id)).toBe(2);
      const movements = await InventoryMovement.findAll({
        where: { referenceType: 'order', referenceId: String(res.body.data.id) },
      });
      expect(movements.map((m) => m.change).sort()).toEqual([-3, -3]);
      expect(
        await AuditLog.count({ where: { entity: 'order', entityId: String(res.body.data.id), action: 'create' } }),
      ).toBe(1);
    });

    test('insufficient stock rejects the whole order and changes nothing', async () => {
      const a = await h.createProduct(org, { quantity: 5 });
      const b = await h.createProduct(org, { quantity: 1 });
      const ordersBefore = await Order.count();
      const res = await placeOrder(customer, [
        { productId: a.id, quantity: 2 },
        { productId: b.id, quantity: 2 },
      ]);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('INSUFFICIENT_STOCK');
      expect(res.body.errors[0].message).toMatch(/available 1/);
      expect(await stockOf(a.id)).toBe(5);
      expect(await Order.count()).toBe(ordersBefore);
    });

    test('a failure in the middle of the transaction rolls everything back', async () => {
      const p = await h.createProduct(org, { quantity: 5 });
      const spy = jest.spyOn(OrderItem, 'bulkCreate').mockRejectedValueOnce(new Error('simulated crash'));
      const before = { orders: await Order.count(), audits: await AuditLog.count({ where: { entity: 'order' } }) };
      const res = await placeOrder(customer, [{ productId: p.id, quantity: 1 }]);
      spy.mockRestore();
      expect(res.status).toBe(500);
      expect(await stockOf(p.id)).toBe(5);
      expect(await Order.count()).toBe(before.orders);
      expect(await AuditLog.count({ where: { entity: 'order' } })).toBe(before.audits);
    });

    test('idempotency: same key + payload returns the original order once', async () => {
      const p = await h.createProduct(org, { quantity: 10 });
      const k = key();
      const first = await placeOrder(customer, [{ productId: p.id, quantity: 1 }], k);
      const replay = await placeOrder(customer, [{ productId: p.id, quantity: 1 }], k);
      expect(first.status).toBe(201);
      expect(replay.status).toBe(200);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body.data.id).toBe(first.body.data.id);
      expect(await stockOf(p.id)).toBe(9);

      const mismatch = await placeOrder(customer, [{ productId: p.id, quantity: 2 }], k);
      expect(mismatch.status).toBe(409);
      expect(mismatch.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
    });

    test('idempotency holds under concurrent duplicate submissions', async () => {
      const p = await h.createProduct(org, { quantity: 10 });
      const k = key();
      const results = await Promise.all(
        Array.from({ length: 5 }, () => placeOrder(customer, [{ productId: p.id, quantity: 1 }], k)),
      );
      const ids = new Set(results.map((r) => r.body.data.id));
      expect(results.every((r) => [200, 201].includes(r.status))).toBe(true);
      expect(ids.size).toBe(1);
      expect(await stockOf(p.id)).toBe(9);
    });

    test('concurrent orders never oversell', async () => {
      const p = await h.createProduct(org, { quantity: 5 });
      const buyers = await Promise.all(
        Array.from({ length: 4 }, () => h.actor({ organization: org, role: 'customer' })),
      );
      const attempts = buyers.flatMap((b) => [
        placeOrder(b, [{ productId: p.id, quantity: 1 }]),
        placeOrder(b, [{ productId: p.id, quantity: 1 }]),
      ]);
      const results = await Promise.all(attempts);
      const created = results.filter((r) => r.status === 201).length;
      const rejected = results.filter((r) => r.status === 409).length;
      expect(created).toBe(5);
      expect(rejected).toBe(3);
      expect(await stockOf(p.id)).toBe(0);
    });

    test('Idempotency-Key header is required', async () => {
      const p = await h.createProduct(org);
      const res = await customer.api.post('/api/v1/orders').send({ items: [{ productId: p.id, quantity: 1 }] });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    });

    test('customers cannot place orders on behalf of others', async () => {
      const p = await h.createProduct(org);
      const other = await h.createUser({ organization: org, role: 'customer' });
      const res = await placeOrder(customer, [{ productId: p.id, quantity: 1 }], key(), { customerId: other.id });
      expect(res.status).toBe(403);
    });
  });

  describe('order lifecycle', () => {
    test('customers see only their own orders; staff see all', async () => {
      const p = await h.createProduct(org);
      const other = await h.actor({ organization: org, role: 'customer' });
      const mine = (await placeOrder(customer, [{ productId: p.id, quantity: 1 }])).body.data;
      const theirs = (await placeOrder(other, [{ productId: p.id, quantity: 1 }])).body.data;

      const list = await customer.api.get('/api/v1/orders?limit=100');
      expect(list.body.data.every((o) => o.customerId === customer.user.id)).toBe(true);
      expect((await customer.api.get(`/api/v1/orders/${theirs.id}`)).status).toBe(404);
      expect((await customer.api.get(`/api/v1/orders/${mine.id}`)).status).toBe(200);
      const staff = await manager.api.get(`/api/v1/orders?customerId=${other.user.id}`);
      expect(staff.body.data.map((o) => o.id)).toContain(theirs.id);
    });

    test('status transitions are enforced', async () => {
      const p = await h.createProduct(org);
      const order = (await placeOrder(customer, [{ productId: p.id, quantity: 1 }])).body.data;
      expect((await manager.api.patch(`/api/v1/orders/${order.id}/status`).send({ status: 'completed' })).status).toBe(
        400,
      );
      expect(
        (await manager.api.patch(`/api/v1/orders/${order.id}/status`).send({ status: 'shipped' })).body.data.status,
      ).toBe('shipped');
      expect((await customer.api.patch(`/api/v1/orders/${order.id}/status`).send({ status: 'completed' })).status).toBe(
        403,
      );
      // shipped orders can no longer be cancelled by the customer
      expect((await customer.api.post(`/api/v1/orders/${order.id}/cancel`).send({})).status).toBe(400);
    });

    test('cancelling restocks inventory exactly once', async () => {
      const p = await h.createProduct(org, { quantity: 4 });
      const order = (await placeOrder(customer, [{ productId: p.id, quantity: 3 }])).body.data;
      expect(await stockOf(p.id)).toBe(1);
      const [a, b] = await Promise.all([
        customer.api.post(`/api/v1/orders/${order.id}/cancel`).send({ reason: 'changed my mind' }),
        customer.api.post(`/api/v1/orders/${order.id}/cancel`).send({}),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 409].sort((x, y) => x - y));
      expect(await stockOf(p.id)).toBe(4);
    });
  });

  describe('inventory', () => {
    test('adjustments are recorded and can never go negative', async () => {
      const p = await h.createProduct(org, { quantity: 3 });
      const up = await manager.api
        .post(`/api/v1/inventory/${p.id}/adjust`)
        .send({ change: 5, reason: 'restock', note: 'Delivery #42' });
      expect(up.body.data.quantity).toBe(8);
      const down = await manager.api.post(`/api/v1/inventory/${p.id}/adjust`).send({ change: -20 });
      expect(down.status).toBe(409);
      expect(await stockOf(p.id)).toBe(8);
      const history = await manager.api.get(`/api/v1/inventory/${p.id}/movements`);
      expect(history.body.data[0]).toMatchObject({ change: 5, reason: 'restock', quantityAfter: 8 });
      expect((await customer.api.post(`/api/v1/inventory/${p.id}/adjust`).send({ change: 1 })).status).toBe(403);
    });

    test('database constraint prevents negative stock even if application checks are bypassed', async () => {
      const p = await h.createProduct(org, { quantity: 1 });
      await expect(Inventory.update({ quantity: -1 }, { where: { productId: p.id } })).rejects.toThrow();
    });

    test('crossing the low stock threshold notifies inventory managers', async () => {
      const { getQueue, QUEUES } = require('../../src/queues');
      const p = await h.createProduct(org, { quantity: 4 }); // threshold 2
      await manager.api.post(`/api/v1/inventory/${p.id}/adjust`).send({ change: -2 });
      const jobs = await h.waitFor(async () => {
        const all = await getQueue(QUEUES.NOTIFICATIONS).getJobs(['waiting', 'delayed', 'active']);
        return all.find((j) => j.data.template === 'low_stock_alert' && j.data.data.productId === p.id);
      });
      expect(jobs.data.userIds).toContain(manager.user.id);
      expect(jobs.data.userIds).not.toContain(customer.user.id);
      const low = await manager.api.get('/api/v1/inventory?lowStock=true&limit=100');
      expect(low.body.data.map((i) => i.productId)).toContain(p.id);
    });
  });
});
