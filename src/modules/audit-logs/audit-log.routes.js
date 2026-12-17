'use strict';

const { Op } = require('sequelize');
const { createRouter } = require('../../utils/router');
const { success, paginated } = require('../../utils/response');
const { z, id, idParams, listQuery, dateRange } = require('../../validators/common');
const { AuditLog, User } = require('../../database/models');
const { TenantRepository } = require('../../repositories/tenant.repository');

const r = createRouter({ basePath: '/audit-logs', tag: 'Audit Logs' });
const repo = new TenantRepository(AuditLog, { entityName: 'Audit log', sortable: ['createdAt', 'action', 'entity'] });

const query = listQuery(['createdAt', 'action', 'entity'], {
  action: z.string().trim().max(100).optional(),
  entity: z.string().trim().max(100).optional(),
  entityId: z.string().trim().max(64).optional(),
  userId: id.optional(),
  requestId: z.string().trim().max(64).optional(),
  ...dateRange,
});

const userInclude = { model: User, as: 'user', attributes: ['id', 'email', 'firstName', 'lastName'], paranoid: false };

r.get('/', { summary: 'Search the audit trail', permission: 'audit:read', query }, async (req, res) => {
  const q = req.validated.query;
  const where = {};
  for (const key of ['action', 'entity', 'entityId', 'userId', 'requestId'])
    if (q[key] !== undefined) where[key] = q[key];
  if (q.from || q.to) {
    where.createdAt = {};
    if (q.from) where.createdAt[Op.gte] = new Date(q.from);
    if (q.to) where.createdAt[Op.lte] = new Date(q.to.length === 10 ? `${q.to}T23:59:59.999Z` : q.to);
  }
  paginated(
    res,
    await repo.paginate(req.tenantId, { ...q, search: undefined }, { where, include: [userInclude] }),
    'Audit logs fetched successfully',
  );
});

r.get('/:id', { summary: 'Get an audit entry', permission: 'audit:read', params: idParams }, async (req, res) => {
  success(res, {
    message: 'Audit log fetched successfully',
    data: await repo.findById(req.tenantId, req.validated.params.id, { include: [userInclude] }),
  });
});

module.exports = r;
