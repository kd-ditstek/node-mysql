'use strict';

const { createRouter } = require('../../utils/router');
const { success, paginated } = require('../../utils/response');
const { z, idParams, listQuery } = require('../../validators/common');
const { upload } = require('../../middlewares/upload');
const env = require('../../config/env');
const service = require('./file.service');

const r = createRouter({ basePath: '/files', tag: 'Files' });

const linkFields = {
  entity: z
    .string()
    .trim()
    .regex(/^[a-z_-]{1,100}$/)
    .optional()
    .describe('Related entity type, e.g. "product"'),
  entityId: z.string().trim().max(64).optional(),
  visibility: z.enum(['private', 'organization']).optional(),
};

r.post(
  '/',
  {
    summary: 'Upload a file',
    description: `Max size ${env.UPLOAD_MAX_FILE_SIZE_MB} MB. Allowed types: ${env.UPLOAD_ALLOWED_TYPES.join(', ')}. The content is verified against its declared type.`,
    permission: 'files:upload',
    middleware: upload(),
    multipart: { field: 'file' },
    body: z.object(linkFields),
    status: 201,
  },
  async (req, res) => {
    const file = await service.upload(req.user, req.tenantId, req.file, req.validated.body);
    success(res, { statusCode: 201, message: 'File uploaded successfully', data: file });
  },
);

r.get(
  '/',
  {
    summary: 'List files',
    permission: 'files:read',
    query: listQuery(['createdAt', 'size', 'originalName'], {
      entity: z.string().max(100).optional(),
      entityId: z.string().max(64).optional(),
      mimeType: z.string().max(150).optional(),
    }),
  },
  async (req, res) => {
    paginated(res, await service.list(req.user, req.tenantId, req.validated.query), 'Files fetched successfully');
  },
);

r.get('/:id', { summary: 'Get file metadata', permission: 'files:read', params: idParams }, async (req, res) => {
  success(res, {
    message: 'File fetched successfully',
    data: await service.get(req.user, req.tenantId, req.validated.params.id),
  });
});

r.get(
  '/:id/download',
  {
    summary: 'Download file content',
    permission: 'files:read',
    params: idParams,
    produces: ['application/octet-stream'],
  },
  async (req, res, next) => {
    const { file, stream } = await service.download(req.user, req.tenantId, req.validated.params.id);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', file.size);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.originalName.replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(file.originalName)}`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    stream.on('error', next);
    stream.pipe(res);
  },
);

r.patch(
  '/:id',
  {
    summary: 'Update file metadata',
    permission: 'files:upload',
    params: idParams,
    body: z.object({
      originalName: z.string().trim().min(1).max(255).optional(),
      ...linkFields,
      metadata: z.record(z.string(), z.unknown()).optional(),
    }),
  },
  async (req, res) => {
    success(res, {
      message: 'File updated successfully',
      data: await service.updateMetadata(req.user, req.tenantId, req.validated.params.id, req.validated.body),
    });
  },
);

r.delete('/:id', { summary: 'Delete a file', permission: 'files:delete', params: idParams }, async (req, res) => {
  await service.remove(req.user, req.tenantId, req.validated.params.id);
  success(res, { message: 'File deleted successfully' });
});

module.exports = r;
