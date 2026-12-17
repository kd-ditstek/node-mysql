'use strict';

const { createRouter } = require('../../utils/router');
const { success } = require('../../utils/response');
const { z, idParams } = require('../../validators/common');
const service = require('./role.service');

const r = createRouter({ basePath: '/roles', tag: 'Roles & Permissions' });

const permissionKeys = z.array(z.string().regex(/^[a-z_-]+:[a-z_]+$/)).max(100);
const createSchema = z.object({
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(255).optional(),
  permissions: permissionKeys.min(1),
});
const updateSchema = z
  .object({ name: z.string().trim().min(2).max(100), description: z.string().trim().max(255).nullable() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');

r.get('/', { summary: 'List roles available to the organization', permission: 'roles:read' }, async (req, res) => {
  success(res, { message: 'Roles fetched successfully', data: await service.list(req.tenantId) });
});

r.post(
  '/',
  { summary: 'Create a custom organization role', permission: 'roles:manage', body: createSchema, status: 201 },
  async (req, res) => {
    const role = await service.create(req.user, req.tenantId, req.validated.body);
    success(res, { statusCode: 201, message: 'Role created successfully', data: role });
  },
);

r.get(
  '/:id',
  { summary: 'Get a role with its permissions', permission: 'roles:read', params: idParams },
  async (req, res) => {
    success(res, {
      message: 'Role fetched successfully',
      data: await service.get(req.tenantId, req.validated.params.id),
    });
  },
);

r.patch(
  '/:id',
  { summary: 'Update a custom role', permission: 'roles:manage', params: idParams, body: updateSchema },
  async (req, res) => {
    success(res, {
      message: 'Role updated successfully',
      data: await service.update(req.tenantId, req.validated.params.id, req.validated.body),
    });
  },
);

r.put(
  '/:id/permissions',
  {
    summary: 'Replace the permissions of a custom role',
    permission: 'roles:manage',
    params: idParams,
    body: z.object({ permissions: permissionKeys }),
  },
  async (req, res) => {
    const role = await service.setPermissions(
      req.user,
      req.tenantId,
      req.validated.params.id,
      req.validated.body.permissions,
    );
    success(res, { message: 'Permissions updated successfully', data: role });
  },
);

r.delete(
  '/:id',
  { summary: 'Delete a custom role (must be unassigned)', permission: 'roles:manage', params: idParams },
  async (req, res) => {
    await service.remove(req.tenantId, req.validated.params.id);
    success(res, { message: 'Role deleted successfully' });
  },
);

module.exports = r;
