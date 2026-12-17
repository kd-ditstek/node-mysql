'use strict';

const { createRouter } = require('../../utils/router');
const { success, paginated } = require('../../utils/response');
const { z, id, idParams, listQuery, email, password, name } = require('../../validators/common');
const service = require('./organization.service');
const userService = require('../users/user.service');
const userSchemas = require('../users/user.schemas');

const r = createRouter({ basePath: '/organizations', tag: 'Organizations' });

const slug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9](?:[a-z0-9-]{0,98}[a-z0-9])?$/, 'Slug may contain lowercase letters, numbers and dashes');
const details = {
  name: z.string().trim().min(2).max(150),
  email: email.optional(),
  phone: z.string().trim().max(30).optional(),
  address: z.string().trim().max(255).optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
};
const createSchema = z.object({
  ...details,
  slug,
  admin: z
    .object({ firstName: name, lastName: name, email, password })
    .optional()
    .describe('Optional first administrator'),
});
const updateSchema = z
  .object({ ...details, slug })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');
const memberParams = z.object({ id, userId: id });

r.get(
  '/',
  {
    summary: 'List all organizations (platform)',
    permission: 'organizations:manage',
    query: listQuery(['createdAt', 'name', 'slug'], { status: z.enum(['active', 'inactive']).optional() }),
  },
  async (req, res) => {
    paginated(res, await service.list(req.validated.query), 'Organizations fetched successfully');
  },
);

r.post(
  '/',
  {
    summary: 'Create an organization with an optional first admin (platform)',
    permission: 'organizations:manage',
    body: createSchema,
    status: 201,
  },
  async (req, res) => {
    success(res, {
      statusCode: 201,
      message: 'Organization created successfully',
      data: await service.create(req.validated.body),
    });
  },
);

r.get('/current', { summary: 'Get the current organization', permission: 'organizations:read' }, async (req, res) => {
  success(res, { message: 'Organization fetched successfully', data: await service.get(req.user, req.tenantId) });
});

r.get(
  '/:id',
  { summary: 'Get organization details', permission: ['organizations:read', 'organizations:manage'], params: idParams },
  async (req, res) => {
    success(res, {
      message: 'Organization fetched successfully',
      data: await service.get(req.user, req.validated.params.id),
    });
  },
);

r.patch(
  '/:id',
  {
    summary: 'Update organization details',
    permission: ['organizations:update', 'organizations:manage'],
    params: idParams,
    body: updateSchema,
  },
  async (req, res) => {
    const body = { ...req.validated.body };
    if (!req.user.isSuperAdmin) delete body.slug; // slug is part of the public registration URL; platform-managed
    success(res, {
      message: 'Organization updated successfully',
      data: await service.update(req.user, req.validated.params.id, body),
    });
  },
);

r.patch(
  '/:id/status',
  {
    summary: 'Activate or deactivate an organization (platform)',
    permission: 'organizations:manage',
    params: idParams,
    body: z.object({ status: z.enum(['active', 'inactive']) }),
  },
  async (req, res) => {
    success(res, {
      message: 'Organization status updated successfully',
      data: await service.setStatus(req.validated.params.id, req.validated.body.status),
    });
  },
);

r.delete(
  '/:id',
  {
    summary: 'Delete (soft) an inactive organization (platform)',
    permission: 'organizations:manage',
    params: idParams,
  },
  async (req, res) => {
    await service.remove(req.validated.params.id);
    success(res, { message: 'Organization deleted successfully' });
  },
);

r.get(
  '/:id/users',
  { summary: 'List organization members', permission: 'users:read', params: idParams, query: userSchemas.list },
  async (req, res) => {
    service.assertAccess(req.user, req.validated.params.id);
    paginated(
      res,
      await userService.list(req.validated.params.id, req.validated.query),
      'Members fetched successfully',
    );
  },
);

r.post(
  '/:id/users',
  {
    summary: 'Add a member to the organization',
    permission: 'users:create',
    params: idParams,
    body: userSchemas.create,
    status: 201,
  },
  async (req, res) => {
    service.assertAccess(req.user, req.validated.params.id);
    const user = await userService.create(req.user, req.validated.params.id, req.validated.body);
    success(res, { statusCode: 201, message: 'Member added successfully', data: user });
  },
);

r.delete(
  '/:id/users/:userId',
  { summary: 'Remove a member from the organization', permission: 'users:delete', params: memberParams },
  async (req, res) => {
    service.assertAccess(req.user, req.validated.params.id);
    await userService.remove(req.user, req.validated.params.id, req.validated.params.userId);
    success(res, { message: 'Member removed successfully' });
  },
);

r.post(
  '/:id/admins/:userId',
  {
    summary: 'Grant the organization administrator role to a member',
    permission: 'roles:manage',
    params: memberParams,
  },
  async (req, res) => {
    const user = await service.setAdmin(req.user, req.validated.params.id, req.validated.params.userId, true);
    success(res, { message: 'Administrator assigned successfully', data: user });
  },
);

r.delete(
  '/:id/admins/:userId',
  {
    summary: 'Revoke the organization administrator role from a member',
    permission: 'roles:manage',
    params: memberParams,
  },
  async (req, res) => {
    const user = await service.setAdmin(req.user, req.validated.params.id, req.validated.params.userId, false);
    success(res, { message: 'Administrator removed successfully', data: user });
  },
);

module.exports = r;
