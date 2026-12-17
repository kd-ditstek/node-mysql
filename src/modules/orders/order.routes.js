'use strict';

const { createRouter } = require('../../utils/router');
const { success, paginated } = require('../../utils/response');
const { z, id, idParams, listQuery, dateRange } = require('../../validators/common');
const { BadRequestError } = require('../../utils/errors');
const service = require('./order.service');

const r = createRouter({ basePath: '/orders', tag: 'Orders' });

const STATUSES = ['pending', 'confirmed', 'shipped', 'completed', 'cancelled'];
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_.:-]{8,100}$/;

const createSchema = z.object({
  items: z
    .array(z.object({ productId: id, quantity: z.number().int().min(1).max(1000) }))
    .min(1)
    .max(100),
  notes: z.string().trim().max(500).optional(),
  customerId: id.optional().describe('Place the order on behalf of a customer (requires orders:manage)'),
});

const idempotencyHeader = {
  name: 'Idempotency-Key',
  in: 'header',
  required: true,
  description:
    'Unique key per order attempt (8-100 chars). Retrying with the same key and payload returns the original order.',
  schema: { type: 'string', example: 'b3f1c9a2-checkout-1' },
};

r.post(
  '/',
  {
    summary: 'Place an order (transactional, idempotent)',
    description:
      'Validates stock, decrements inventory and creates the order in a single MySQL transaction. Sends the confirmation email asynchronously.',
    permission: 'orders:create',
    body: createSchema,
    headers: [idempotencyHeader],
    status: 201,
  },
  async (req, res) => {
    const key = req.get('idempotency-key');
    if (!key || !IDEMPOTENCY_KEY.test(key)) {
      throw new BadRequestError('A valid Idempotency-Key header (8-100 characters) is required', {
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        errors: [
          {
            field: 'Idempotency-Key',
            message: 'Required header, 8-100 characters [A-Za-z0-9_.:-]',
            location: 'headers',
          },
        ],
      });
    }
    const { order, replayed } = await service.create(req.user, req.tenantId, req.validated.body, key);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    success(res, {
      statusCode: replayed ? 200 : 201,
      message: replayed ? 'Order already placed' : 'Order placed successfully',
      data: order,
    });
  },
);

r.get(
  '/',
  {
    summary: 'List orders (own orders for customers, all for staff)',
    permission: ['orders:read', 'orders:read_own'],
    query: listQuery(['createdAt', 'total', 'status', 'orderNumber'], {
      status: z.enum(STATUSES).optional(),
      customerId: id.optional(),
      ...dateRange,
    }),
  },
  async (req, res) => {
    paginated(res, await service.list(req.user, req.tenantId, req.validated.query), 'Orders fetched successfully');
  },
);

r.get(
  '/:id',
  { summary: 'Get order details', permission: ['orders:read', 'orders:read_own'], params: idParams },
  async (req, res) => {
    success(res, {
      message: 'Order fetched successfully',
      data: await service.get(req.user, req.tenantId, req.validated.params.id),
    });
  },
);

r.patch(
  '/:id/status',
  {
    summary: 'Advance order status (pending → confirmed → shipped → completed)',
    permission: 'orders:manage',
    params: idParams,
    body: z.object({ status: z.enum(['confirmed', 'shipped', 'completed']) }),
  },
  async (req, res) => {
    success(res, {
      message: 'Order status updated successfully',
      data: await service.updateStatus(req.user, req.tenantId, req.validated.params.id, req.validated.body.status),
    });
  },
);

r.post(
  '/:id/cancel',
  {
    summary: 'Cancel an order and restock its items',
    permission: ['orders:manage', 'orders:read_own'],
    params: idParams,
    body: z.object({ reason: z.string().trim().max(255).optional() }),
  },
  async (req, res) => {
    success(res, {
      message: 'Order cancelled successfully',
      data: await service.cancel(req.user, req.tenantId, req.validated.params.id, req.validated.body.reason),
    });
  },
);

module.exports = r;
