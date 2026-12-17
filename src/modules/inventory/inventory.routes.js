'use strict';

const { createRouter } = require('../../utils/router');
const { success, paginated } = require('../../utils/response');
const { z, id, listQuery, booleanString } = require('../../validators/common');
const service = require('./inventory.service');

const r = createRouter({ basePath: '/inventory', tag: 'Inventory' });
const params = z.object({ productId: id });

r.get(
  '/',
  {
    summary: 'List stock levels',
    permission: 'inventory:read',
    query: listQuery(['quantity', 'updatedAt', 'createdAt'], { lowStock: booleanString.optional() }),
  },
  async (req, res) => {
    paginated(res, await service.list(req.tenantId, req.validated.query), 'Inventory fetched successfully');
  },
);

r.get(
  '/:productId',
  { summary: 'Get stock level of a product', permission: 'inventory:read', params },
  async (req, res) => {
    success(res, {
      message: 'Inventory fetched successfully',
      data: await service.getByProduct(req.tenantId, req.validated.params.productId),
    });
  },
);

r.post(
  '/:productId/adjust',
  {
    summary: 'Adjust stock (positive to add, negative to remove)',
    description: 'Runs in a transaction with a row lock; stock can never become negative.',
    permission: 'inventory:manage',
    params,
    body: z.object({
      change: z
        .number()
        .int()
        .min(-1_000_000)
        .max(1_000_000)
        .refine((v) => v !== 0, 'Change cannot be zero'),
      reason: z.enum(['adjustment', 'restock']).default('adjustment'),
      note: z.string().trim().max(255).optional(),
    }),
  },
  async (req, res) => {
    const inv = await service.adjust(req.user, req.tenantId, req.validated.params.productId, req.validated.body);
    success(res, { message: 'Inventory adjusted successfully', data: inv });
  },
);

r.patch(
  '/:productId',
  {
    summary: 'Update inventory settings',
    permission: 'inventory:manage',
    params,
    body: z.object({ lowStockThreshold: z.number().int().min(0).max(1_000_000) }),
  },
  async (req, res) => {
    success(res, {
      message: 'Inventory updated successfully',
      data: await service.updateSettings(req.tenantId, req.validated.params.productId, req.validated.body),
    });
  },
);

r.get(
  '/:productId/movements',
  {
    summary: 'Stock movement history of a product',
    permission: 'inventory:read',
    params,
    query: listQuery(['createdAt'], {
      reason: z.enum(['initial', 'adjustment', 'restock', 'order', 'order_cancelled']).optional(),
    }),
  },
  async (req, res) => {
    paginated(
      res,
      await service.movements(req.tenantId, req.validated.params.productId, req.validated.query),
      'Movements fetched successfully',
    );
  },
);

module.exports = r;
