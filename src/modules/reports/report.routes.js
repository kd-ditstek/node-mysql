'use strict';

const { createRouter } = require('../../utils/router');
const { success } = require('../../utils/response');
const { z, id, dateRange, booleanString } = require('../../validators/common');
const service = require('./report.service');
const { FORMATS } = require('./report.exporter');

const r = createRouter({ basePath: '/reports', tag: 'Reports' });

const formats = ['json', ...Object.keys(FORMATS)];
const typeParams = z.object({ type: z.enum(service.REPORT_TYPES) });
const filters = z.object({
  ...dateRange,
  groupBy: z.enum(['day', 'month']).optional().describe('sales report only'),
  status: z
    .enum(['pending', 'confirmed', 'shipped', 'completed', 'cancelled'])
    .optional()
    .describe('orders report only'),
  customerId: id.optional().describe('orders report only'),
  minTotal: z.coerce.number().min(0).optional().describe('orders report only'),
  maxTotal: z.coerce.number().min(0).optional().describe('orders report only'),
  lowStockOnly: booleanString.optional().describe('inventory report only'),
});
const query = filters.extend({
  format: z.enum(formats).default('json'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(500).default(50),
});

r.get('/', { summary: 'List available reports', permission: 'reports:read' }, async (req, res) => {
  success(res, {
    message: 'Reports fetched successfully',
    data: service.REPORT_TYPES.map((type) => ({ type, formats })),
  });
});

r.get(
  '/exports/:jobId',
  {
    summary: 'Status of an asynchronous export',
    permission: 'reports:read',
    params: z.object({ jobId: z.string().max(64) }),
  },
  async (req, res) => {
    success(res, {
      message: 'Export status fetched successfully',
      data: await service.exportStatus(req.user, req.validated.params.jobId),
    });
  },
);

r.get(
  '/:type',
  {
    summary: 'Run a report (sales | orders | inventory)',
    description: 'format=json returns data (orders is paginated); csv, xlsx and pdf download a file.',
    permission: 'reports:read',
    params: typeParams,
    query,
    produces: ['application/json', 'text/csv', FORMATS.xlsx.mime, 'application/pdf'],
  },
  async (req, res) => {
    const { format, page, limit, ...f } = req.validated.query;
    const { type } = req.validated.params;
    if (format === 'json') {
      const result = await service.run(req.tenantId, type, f, type === 'orders' ? { page, limit } : undefined);
      const meta =
        type === 'orders'
          ? { pagination: { page, limit, total: result.total, totalPages: Math.ceil(result.total / limit) } }
          : undefined;
      return success(res, { message: 'Report generated successfully', data: result, meta });
    }
    const file = await service.download(req.user, req.tenantId, type, format, f);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    return res.send(file.buffer);
  },
);

r.post(
  '/:type/exports',
  {
    summary: 'Generate a report export in the background',
    description: 'The file is stored in Files and an in-app notification is sent when ready.',
    permission: 'reports:read',
    params: typeParams,
    body: z.object({ format: z.enum(Object.keys(FORMATS)), filters: filters.optional().default({}) }),
    status: 202,
  },
  async (req, res) => {
    const { format, filters: f } = req.validated.body;
    const result = await service.requestExport(req.user, req.tenantId, req.validated.params.type, format, f);
    success(res, { statusCode: 202, message: 'Export queued', data: result });
  },
);

module.exports = r;
