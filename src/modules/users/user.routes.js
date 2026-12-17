'use strict';

const { createRouter } = require('../../utils/router');
const { success, paginated } = require('../../utils/response');
const { idParams } = require('../../validators/common');
const service = require('./user.service');
const schemas = require('./user.schemas');

const r = createRouter({ basePath: '/users', tag: 'Users' });

r.get('/me/profile', { summary: 'Get own profile' }, async (req, res) => {
  success(res, { message: 'Profile fetched successfully', data: await service.get(null, req.user.id) });
});

r.patch('/me/profile', { summary: 'Update own profile', body: schemas.profile }, async (req, res) => {
  success(res, {
    message: 'Profile updated successfully',
    data: await service.updateOwnProfile(req.user.id, req.validated.body),
  });
});

r.get(
  '/',
  { summary: 'List users (search, filter, paginate, sort)', permission: 'users:read', query: schemas.list },
  async (req, res) => {
    paginated(res, await service.list(req.tenantId, req.validated.query), 'Users fetched successfully');
  },
);

r.post(
  '/',
  {
    summary: 'Create a user in the current organization',
    permission: 'users:create',
    body: schemas.create,
    status: 201,
  },
  async (req, res) => {
    const user = await service.create(req.user, req.tenantId, req.validated.body);
    success(res, { statusCode: 201, message: 'User created successfully', data: user });
  },
);

r.get('/:id', { summary: 'Get user details', permission: 'users:read', params: idParams }, async (req, res) => {
  success(res, {
    message: 'User fetched successfully',
    data: await service.get(req.tenantId, req.validated.params.id),
  });
});

r.patch(
  '/:id',
  { summary: 'Update a user', permission: 'users:update', params: idParams, body: schemas.update },
  async (req, res) => {
    success(res, {
      message: 'User updated successfully',
      data: await service.update(req.tenantId, req.validated.params.id, req.validated.body),
    });
  },
);

r.patch(
  '/:id/status',
  {
    summary: 'Activate or deactivate a user (deactivation revokes all sessions)',
    permission: 'users:update',
    params: idParams,
    body: schemas.updateStatus,
  },
  async (req, res) => {
    const user = await service.setStatus(req.user, req.tenantId, req.validated.params.id, req.validated.body.status);
    success(res, { message: 'User status updated successfully', data: user });
  },
);

r.put(
  '/:id/roles',
  { summary: 'Replace the roles of a user', permission: 'roles:manage', params: idParams, body: schemas.assignRoles },
  async (req, res) => {
    const user = await service.assignRoles(req.user, req.tenantId, req.validated.params.id, req.validated.body.roleIds);
    success(res, { message: 'Roles assigned successfully', data: user });
  },
);

r.delete(
  '/:id',
  { summary: 'Delete (soft) a user', permission: 'users:delete', params: idParams },
  async (req, res) => {
    await service.remove(req.user, req.tenantId, req.validated.params.id);
    success(res, { message: 'User deleted successfully' });
  },
);

module.exports = r;
