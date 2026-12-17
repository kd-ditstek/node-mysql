'use strict';

const h = require('../helpers');
const { QUEUES } = require('../../src/queues');
const { startWorkers, stopWorkers } = require('../../src/queues/worker');

const binary = (req) =>
  req.buffer(true).parse((res, cb) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });

describe('Reports and notifications', () => {
  let org;
  let manager;
  let customer;

  beforeAll(async () => {
    await h.resetDatabase();
    h.fakeMailer();
    org = await h.createOrganization();
    manager = await h.actor({ organization: org, role: 'manager' });
    customer = await h.actor({ organization: org, role: 'customer' });
    const p1 = await h.createProduct(org, { quantity: 50, price: '10.00' });
    const p2 = await h.createProduct(org, { quantity: 3, price: '2.50' });
    await customer.api
      .post('/api/v1/orders')
      .set('Idempotency-Key', 'report-order-1')
      .send({
        items: [
          { productId: p1.id, quantity: 2 },
          { productId: p2.id, quantity: 2 },
        ],
      });
    await customer.api
      .post('/api/v1/orders')
      .set('Idempotency-Key', 'report-order-2')
      .send({ items: [{ productId: p1.id, quantity: 1 }] });
  });
  afterAll(() => h.closeResources());

  describe('reports', () => {
    test('sales summary aggregates revenue by day', async () => {
      const res = await manager.api.get('/api/v1/reports/sales');
      expect(res.status).toBe(200);
      expect(res.body.data.rows).toHaveLength(1);
      expect(res.body.data.rows[0]).toMatchObject({
        orders: 2,
        unitsSold: 5,
        revenue: '35.00',
        averageOrderValue: '17.50',
      });
      expect(res.body.data.summary).toMatchObject({ orders: 2, revenue: '35.00' });
    });

    test('orders report supports filters and pagination', async () => {
      const page = await manager.api.get('/api/v1/reports/orders?limit=1&page=1');
      expect(page.body.data.rows).toHaveLength(1);
      expect(page.body.meta.pagination).toMatchObject({ total: 2, totalPages: 2 });
      const filtered = await manager.api.get('/api/v1/reports/orders?minTotal=20');
      expect(filtered.body.data.rows.map((r) => r.total)).toEqual(['25.00']);
      const future = await manager.api.get('/api/v1/reports/orders?from=2099-01-01');
      expect(future.body.data.rows).toHaveLength(0);
    });

    test('inventory valuation report flags low stock', async () => {
      const res = await manager.api.get('/api/v1/reports/inventory?lowStockOnly=true');
      expect(res.body.data.rows).toHaveLength(1);
      expect(res.body.data.rows[0]).toMatchObject({ quantity: 1, lowStock: 'yes', stockValue: '2.50' });
    });

    test('exports to CSV, Excel and PDF', async () => {
      const csv = await manager.api.get('/api/v1/reports/sales?format=csv');
      expect(csv.headers['content-type']).toMatch(/text\/csv/);
      expect(csv.text.split('\r\n')[0]).toBe('Period,Orders,Units sold,Revenue,Avg. order value');

      const xlsx = await binary(manager.api.get('/api/v1/reports/orders?format=xlsx'));
      expect(xlsx.headers['content-disposition']).toMatch(/orders-report-.*\.xlsx/);
      expect(xlsx.body.subarray(0, 2).toString()).toBe('PK');

      const pdf = await binary(manager.api.get('/api/v1/reports/inventory?format=pdf'));
      expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    });

    test('asynchronous export stores a private file and notifies the requester', async () => {
      await startWorkers({ queues: [QUEUES.REPORTS], schedules: false });
      try {
        const queued = await manager.api
          .post('/api/v1/reports/orders/exports')
          .send({ format: 'csv', filters: { status: 'confirmed' } });
        expect(queued.status).toBe(202);
        const status = await h.waitFor(async () => {
          const s = await manager.api.get(`/api/v1/reports/exports/${queued.body.data.jobId}`);
          return s.body.data.status === 'completed' && s.body.data;
        });
        const file = await manager.api.get(`/api/v1/files/${status.fileId}`);
        expect(file.body.data).toMatchObject({ visibility: 'private', mimeType: 'text/csv', entity: 'report_export' });
        const inbox = await manager.api.get('/api/v1/notifications?unread=true');
        expect(inbox.body.data.some((n) => n.template === 'report_ready')).toBe(true);
        expect((await customer.api.get(`/api/v1/reports/exports/${queued.body.data.jobId}`)).status).toBe(403);
      } finally {
        await stopWorkers();
      }
    });

    test('customers cannot access reports', async () => {
      expect((await customer.api.get('/api/v1/reports/sales')).status).toBe(403);
    });
  });

  describe('notifications', () => {
    test('order events produce in-app notifications for the customer', async () => {
      const list = await customer.api.get('/api/v1/notifications');
      expect(list.body.data.filter((n) => n.template === 'order_confirmation')).toHaveLength(2);
      expect((await customer.api.get('/api/v1/notifications/unread-count')).body.data.count).toBe(2);
    });

    test('read / unread / read-all', async () => {
      const [first] = (await customer.api.get('/api/v1/notifications')).body.data;
      expect((await customer.api.patch(`/api/v1/notifications/${first.id}/read`)).body.data.readAt).toBeTruthy();
      expect((await customer.api.get('/api/v1/notifications/unread-count')).body.data.count).toBe(1);
      await customer.api.patch(`/api/v1/notifications/${first.id}/unread`);
      expect((await customer.api.patch('/api/v1/notifications/read-all')).body.data.updated).toBe(2);
      expect((await customer.api.get('/api/v1/notifications?unread=true')).body.data).toHaveLength(0);
      // other users' notifications are not reachable
      expect((await manager.api.patch(`/api/v1/notifications/${first.id}/read`)).status).toBe(404);
    });

    test('staff can send notifications and inspect delivery history', async () => {
      const sent = await manager.api
        .post('/api/v1/notifications')
        .send({ userId: customer.user.id, title: 'Hello', body: 'World', channels: ['in_app', 'email'] });
      expect(sent.status).toBe(201);
      expect(sent.body.data.map((n) => n.channel)).toEqual(['in_app', 'email']);
      const history = await manager.api.get(`/api/v1/notifications/history?userId=${customer.user.id}&channel=email`);
      expect(history.body.data.every((n) => n.channel === 'email')).toBe(true);
      expect(
        (await customer.api.post('/api/v1/notifications').send({ userId: manager.user.id, title: 'x', body: 'y' }))
          .status,
      ).toBe(403);
    });
  });
});
