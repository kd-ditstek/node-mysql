'use strict';

const http = require('node:http');
const h = require('../helpers');
const { Notification, WebhookDelivery, WebhookEndpoint } = require('../../src/database/models');
const { getQueue, QUEUES } = require('../../src/queues');
const { startWorkers, stopWorkers } = require('../../src/queues/worker');
const emailProcessor = require('../../src/queues/processors/email.processor');
const notifications = require('../../src/modules/notifications/notification.service');
const signature = require('../../src/modules/webhooks/signature');

/** Local HTTP receiver whose response status can be scripted per request. */
function receiver(statuses) {
  const received = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      received.push({ headers: req.headers, body });
      res.statusCode = statuses[Math.min(received.length - 1, statuses.length - 1)];
      res.end('ok');
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, received, url: `http://127.0.0.1:${server.address().port}/hook` }),
    ),
  );
}

describe('Background jobs', () => {
  let org;
  let user;
  let sent;

  beforeAll(async () => {
    await h.resetDatabase();
    org = await h.createOrganization();
    user = await h.createUser({ organization: org, role: 'customer' });
    sent = h.fakeMailer();
  });
  afterAll(() => h.closeResources());

  describe('email processing', () => {
    test('email notifications are queued, sent by the worker and marked as sent', async () => {
      const [n] = await notifications.notify({
        userId: user.id,
        organizationId: org.id,
        template: 'order_confirmation',
        channels: ['email'],
        data: { firstName: 'Ann', orderNumber: 'ORD-9', itemCount: 1, total: '5.00', currency: 'USD' },
      });
      expect(n.status).toBe('pending');
      const job = await getQueue(QUEUES.EMAIL).getJob(`notification-${n.id}`);
      expect(job).toBeTruthy();

      await emailProcessor(job);
      await n.reload();
      expect(n.status).toBe('sent');
      expect(sent.at(-1)).toMatchObject({ to: user.email, subject: 'Order ORD-9 confirmed' });

      await emailProcessor(job); // idempotent: not sent twice
      expect(sent.filter((m) => m.subject === 'Order ORD-9 confirmed')).toHaveLength(1);
    });

    test('a failing transport keeps the notification pending until the final attempt', async () => {
      const mailer = require('../../src/services/mailer');
      mailer.setTransport({
        sendMail: async () => {
          throw new Error('SMTP down');
        },
      });
      const [n] = await notifications.notify({
        userId: user.id,
        template: 'generic',
        channels: ['email'],
        data: { title: 'T', body: 'B' },
      });
      const job = { data: { notificationId: n.id }, attemptsMade: 0, opts: { attempts: 3 } };
      await expect(emailProcessor(job)).rejects.toThrow('SMTP down');
      expect((await n.reload()).status).toBe('pending');
      await expect(emailProcessor({ ...job, attemptsMade: 2 })).rejects.toThrow('SMTP down');
      expect(await n.reload()).toMatchObject({ status: 'failed', attempts: 3, error: 'SMTP down' });
      sent = h.fakeMailer();
    });

    test('real BullMQ worker processes queued jobs end-to-end', async () => {
      await startWorkers({ queues: [QUEUES.EMAIL], schedules: false });
      try {
        const [n] = await notifications.notify({
          userId: user.id,
          template: 'generic',
          channels: ['email'],
          data: { title: 'Via worker', body: 'Hello' },
        });
        await h.waitFor(async () => (await Notification.findByPk(n.id)).status === 'sent');
        expect(sent.some((m) => m.subject === 'Via worker')).toBe(true);
      } finally {
        await stopWorkers();
      }
    });
  });

  describe('webhooks', () => {
    let admin;
    beforeAll(async () => {
      admin = await h.actor({ organization: org, role: 'admin' });
    });

    test('endpoint CRUD; the secret is returned once and stored encrypted', async () => {
      const created = await admin.api
        .post('/api/v1/webhooks')
        .send({ url: 'https://example.com/hook', events: ['order.created'] });
      expect(created.status).toBe(201);
      expect(created.body.data.secret).toMatch(/^whsec_/);
      const stored = await WebhookEndpoint.scope('withSecret').findByPk(created.body.data.id);
      expect(stored.secretEncrypted).not.toContain(created.body.data.secret);

      const fetched = await admin.api.get(`/api/v1/webhooks/${created.body.data.id}`);
      expect(fetched.body.data).not.toHaveProperty('secret');
      expect(fetched.body.data).not.toHaveProperty('secretEncrypted');

      const rotated = await admin.api.post(`/api/v1/webhooks/${created.body.data.id}/rotate-secret`);
      expect(rotated.body.data.secret).not.toBe(created.body.data.secret);

      expect(
        (await admin.api.post('/api/v1/webhooks').send({ url: 'https://example.com', events: ['made.up'] })).status,
      ).toBe(400);
      expect(
        (await admin.api.patch(`/api/v1/webhooks/${created.body.data.id}`).send({ isActive: false })).body.data
          .isActive,
      ).toBe(false);
      expect((await admin.api.delete(`/api/v1/webhooks/${created.body.data.id}`)).status).toBe(200);
    });

    test('domain events create signed deliveries that succeed', async () => {
      const rx = await receiver([200]);
      try {
        const { secret, id } = (
          await admin.api.post('/api/v1/webhooks').send({ url: rx.url, events: ['product.created'] })
        ).body.data;
        await admin.api.post('/api/v1/products').send({ sku: 'WH-1', name: 'Hooked', price: 1 });
        const delivery = await h.waitFor(() => WebhookDelivery.findOne({ where: { endpointId: id } }));
        expect(delivery.event).toBe('product.created');

        await startWorkers({ queues: [QUEUES.WEBHOOKS], schedules: false });
        await h.waitFor(async () => (await delivery.reload()).status === 'succeeded');
        await stopWorkers();

        const req = rx.received[0];
        expect(req.headers['x-webhook-event']).toBe('product.created');
        expect(signature.verify(secret, req.body, req.headers['x-webhook-signature'])).toBe(true);
        expect(JSON.parse(req.body)).toMatchObject({
          event: 'product.created',
          organizationId: org.id,
          data: { sku: 'WH-1' },
        });
        expect(delivery).toMatchObject({ attempts: 1, responseStatus: 200 });
      } finally {
        rx.server.close();
      }
    });

    test('failed deliveries are retried with backoff until they succeed', async () => {
      const rx = await receiver([500, 503, 200]);
      try {
        const { id } = (await admin.api.post('/api/v1/webhooks').send({ url: rx.url, events: ['*'], maxRetries: 3 }))
          .body.data;
        await startWorkers({ queues: [QUEUES.WEBHOOKS], schedules: false });
        const test = await admin.api.post(`/api/v1/webhooks/${id}/test`);
        expect(test.status).toBe(202);
        const delivery = await WebhookDelivery.findByPk(test.body.data.id);
        await h.waitFor(async () => (await delivery.reload()).status === 'succeeded', { timeout: 15_000 });
        expect(delivery.attempts).toBe(3);
        expect(rx.received).toHaveLength(3);
        // All retries carry the same event id so receivers can deduplicate.
        expect(new Set(rx.received.map((r) => r.headers['x-webhook-event-id'])).size).toBe(1);
      } finally {
        await stopWorkers();
        rx.server.close();
      }
    });

    test('deliveries are marked failed once retries are exhausted, and can be re-sent', async () => {
      const rx = await receiver([500]);
      try {
        const { id } = (await admin.api.post('/api/v1/webhooks').send({ url: rx.url, events: ['*'], maxRetries: 1 }))
          .body.data;
        await startWorkers({ queues: [QUEUES.WEBHOOKS], schedules: false });
        const { body } = await admin.api.post(`/api/v1/webhooks/${id}/test`);
        const delivery = await WebhookDelivery.findByPk(body.data.id);
        await h.waitFor(async () => (await delivery.reload()).status === 'failed', { timeout: 15_000 });
        expect(delivery).toMatchObject({ attempts: 2, responseStatus: 500, error: 'Endpoint responded with HTTP 500' });

        const history = await admin.api.get(`/api/v1/webhooks/${id}/deliveries?status=failed`);
        expect(history.body.data.map((d) => d.id)).toContain(delivery.id);
        const again = await admin.api.post(`/api/v1/webhooks/deliveries/${delivery.id}/redeliver`);
        expect(again.status).toBe(202);
        expect(again.body.data.id).not.toBe(delivery.id);
      } finally {
        await stopWorkers();
        rx.server.close();
      }
    });
  });
});
