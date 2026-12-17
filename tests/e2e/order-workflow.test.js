'use strict';

/**
 * End-to-end business demonstration (section 6 of the upgrade plan):
 *  1. Admin creates products         2. Admin manages inventory
 *  3. Customer registers and logs in  4. Customer creates an order
 *  5. Stock is validated              6. One transaction creates the order and updates inventory
 *  7. Audit log records the activity  8. Background job sends the confirmation email
 *  9. Admin views the order and reports
 * Runs against the real API, MySQL, Redis and BullMQ workers.
 */
const h = require('../helpers');
const { startWorkers, stopWorkers } = require('../../src/queues/worker');
const { AuditLog, Notification } = require('../../src/database/models');

describe('E2E: order and inventory workflow', () => {
  let sentMail;
  let admin;
  let customerApi;
  let product;
  let order;

  beforeAll(async () => {
    await h.resetDatabase();
    sentMail = h.fakeMailer();
    await startWorkers({ schedules: false });
    const org = await h.createOrganization({ slug: 'e2e-store' });
    admin = await h.actor({ organization: org, role: 'admin' });
  });
  afterAll(async () => {
    await stopWorkers();
    await h.closeResources();
  });

  test('1. admin creates a product', async () => {
    const res = await admin.api
      .post('/api/v1/products')
      .send({ sku: 'E2E-LAPTOP', name: 'E2E Laptop', price: '999.99', initialQuantity: 2 });
    expect(res.status).toBe(201);
    product = res.body.data;
  });

  test('2. admin restocks inventory', async () => {
    const res = await admin.api.post(`/api/v1/inventory/${product.id}/adjust`).send({ change: 8, reason: 'restock' });
    expect(res.body.data.quantity).toBe(10);
  });

  test('3. customer registers and logs in', async () => {
    const reg = await h.request().post('/api/v1/auth/register').send({
      firstName: 'Eva',
      lastName: 'Buyer',
      email: 'eva@e2e.test',
      password: 'Buy3r!Pass',
      organizationSlug: 'e2e-store',
    });
    expect(reg.status).toBe(201);
    const tokens = await h.login('eva@e2e.test', 'Buy3r!Pass');
    customerApi = h.authed(tokens.accessToken);
    const catalogue = await customerApi.get('/api/v1/products');
    expect(catalogue.body.data.map((p) => p.sku)).toContain('E2E-LAPTOP');
  });

  test('4-5. an order exceeding stock is rejected', async () => {
    const res = await customerApi
      .post('/api/v1/orders')
      .set('Idempotency-Key', 'e2e-too-many')
      .send({ items: [{ productId: product.id, quantity: 11 }] });
    expect(res.status).toBe(409);
  });

  test('6. a valid order is created and inventory updated in one transaction', async () => {
    const res = await customerApi
      .post('/api/v1/orders')
      .set('Idempotency-Key', 'e2e-checkout-1')
      .send({ items: [{ productId: product.id, quantity: 3 }], notes: 'Gift wrap' });
    expect(res.status).toBe(201);
    order = res.body.data;
    expect(order.total).toBe('2999.97');
    const stock = await admin.api.get(`/api/v1/inventory/${product.id}`);
    expect(stock.body.data.quantity).toBe(7);
  });

  test('7. the audit trail records the order', async () => {
    const entry = await AuditLog.findOne({ where: { entity: 'order', entityId: String(order.id) } });
    expect(entry).toMatchObject({ action: 'create', userId: order.customerId });
    const viaApi = await admin.api.get(`/api/v1/audit-logs?entity=order&entityId=${order.id}`);
    expect(viaApi.body.data).toHaveLength(1);
  });

  test('8. the confirmation email is sent by a background job', async () => {
    await h.waitFor(() => sentMail.find((m) => m.subject === `Order ${order.orderNumber} confirmed`));
    const email = sentMail.find((m) => m.subject === `Order ${order.orderNumber} confirmed`);
    expect(email.to).toBe('eva@e2e.test');
    expect(email.text).toContain('2999.97 USD');
    await h.waitFor(
      async () =>
        (await Notification.findOne({ where: { template: 'order_confirmation', channel: 'email' } }))?.status ===
        'sent',
    );
  });

  test('9. admin views the order and the sales report', async () => {
    const detail = await admin.api.get(`/api/v1/orders/${order.id}`);
    expect(detail.body.data).toMatchObject({ orderNumber: order.orderNumber, customer: { email: 'eva@e2e.test' } });
    expect(detail.body.data.items[0]).toMatchObject({ sku: 'E2E-LAPTOP', quantity: 3 });

    const sales = await admin.api.get('/api/v1/reports/sales');
    expect(sales.body.data.summary).toMatchObject({ orders: 1, unitsSold: 3, revenue: '2999.97' });
    const inventory = await admin.api.get('/api/v1/reports/inventory');
    expect(inventory.body.data.rows[0]).toMatchObject({ sku: 'E2E-LAPTOP', quantity: 7 });
  });
});
