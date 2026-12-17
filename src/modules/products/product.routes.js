'use strict';

const { createRouter } = require('../../utils/router');
const { success, paginated } = require('../../utils/response');
const { z, id, idParams, listQuery, booleanString } = require('../../validators/common');
const service = require('./product.service');

const r = createRouter({ basePath: '/products', tag: 'Products' });

const money = z
  .union([z.number(), z.string().regex(/^\d+(\.\d{1,2})?$/)])
  .transform((v) => Number(v))
  .pipe(z.number().min(0).max(9_999_999_999.99))
  .describe('Decimal amount, e.g. 19.99');

const base = {
  sku: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[A-Za-z0-9._-]+$/, 'SKU may contain letters, numbers, dot, dash and underscore'),
  name: z.string().trim().min(2).max(200),
  description: z.string().trim().max(5000).nullable().optional(),
  price: money,
  currency: z.string().trim().length(3).toUpperCase().optional(),
  status: z.enum(['active', 'inactive']).optional(),
  imageFileId: id.nullable().optional(),
};

const createSchema = z.object({
  ...base,
  initialQuantity: z.number().int().min(0).max(1_000_000).optional(),
  lowStockThreshold: z.number().int().min(0).max(1_000_000).optional(),
});
const updateSchema = z
  .object(base)
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');
const query = listQuery(['createdAt', 'name', 'sku', 'price'], {
  status: z.enum(['active', 'inactive']).optional(),
  minPrice: z.coerce.number().min(0).optional(),
  maxPrice: z.coerce.number().min(0).optional(),
  inStock: booleanString.optional(),
});

r.get('/', { summary: 'List products (cached)', permission: 'products:read', query }, async (req, res) => {
  paginated(res, await service.list(req.user, req.tenantId, req.validated.query), 'Products fetched successfully');
});

r.post(
  '/',
  {
    summary: 'Create a product with its initial stock',
    permission: 'products:manage',
    body: createSchema,
    status: 201,
  },
  async (req, res) => {
    success(res, {
      statusCode: 201,
      message: 'Product created successfully',
      data: await service.create(req.user, req.tenantId, req.validated.body),
    });
  },
);

r.get('/:id', { summary: 'Get a product', permission: 'products:read', params: idParams }, async (req, res) => {
  success(res, {
    message: 'Product fetched successfully',
    data: await service.get(req.user, req.tenantId, req.validated.params.id),
  });
});

r.patch(
  '/:id',
  { summary: 'Update a product', permission: 'products:manage', params: idParams, body: updateSchema },
  async (req, res) => {
    success(res, {
      message: 'Product updated successfully',
      data: await service.update(req.tenantId, req.validated.params.id, req.validated.body),
    });
  },
);

r.delete(
  '/:id',
  { summary: 'Delete (soft) a product', permission: 'products:manage', params: idParams },
  async (req, res) => {
    await service.remove(req.tenantId, req.validated.params.id);
    success(res, { message: 'Product deleted successfully' });
  },
);

module.exports = r;
