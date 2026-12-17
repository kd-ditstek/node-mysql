'use strict';

const { createRouter } = require('../../utils/router');
const { success } = require('../../utils/response');
const roleService = require('../roles/role.service');

const r = createRouter({ basePath: '/permissions', tag: 'Roles & Permissions' });

r.get('/', { summary: 'List all permissions', permission: 'roles:read' }, async (req, res) => {
  success(res, { message: 'Permissions fetched successfully', data: await roleService.listPermissions() });
});

module.exports = r;
