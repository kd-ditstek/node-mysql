'use strict';

const { Op } = require('sequelize');
const { sequelize, User, Role, UserRole, Organization } = require('../../database/models');
const { TenantRepository } = require('../../repositories/tenant.repository');
const password = require('../../services/password');
const authContext = require('../auth/auth-context.service');
const tokens = require('../auth/token.service');
const audit = require('../audit-logs/audit.service');
const events = require('../../events/event-bus');
const { ConflictError, ForbiddenError, BadRequestError, NotFoundError } = require('../../utils/errors');
const { SUPER_ADMIN } = require('../permissions/permissions.catalog');

const repo = new TenantRepository(User, {
  entityName: 'User',
  searchFields: ['firstName', 'lastName', 'email'],
  sortable: ['createdAt', 'firstName', 'lastName', 'email', 'lastLoginAt', 'status'],
});

const roleInclude = { model: Role, as: 'roles', attributes: ['id', 'name', 'slug'], through: { attributes: [] } };

async function list(tenantId, query) {
  const where = {};
  if (query.status) where.status = query.status;
  const include = [{ ...roleInclude, ...(query.role ? { where: { slug: query.role }, required: true } : {}) }];
  return repo.paginate(tenantId, query, { where, include });
}

async function get(tenantId, id) {
  return repo.findById(tenantId, id, {
    include: [roleInclude, { model: Organization, as: 'organization', attributes: ['id', 'name', 'slug'] }],
  });
}

/**
 * Validates that the actor may assign the given roles within the organization:
 * roles must be system roles or belong to the same organization, and only super admins
 * may grant the super admin role.
 */
async function resolveAssignableRoles(actor, organizationId, roleIds, transaction) {
  const unique = [...new Set(roleIds)];
  const roles = await Role.findAll({
    where: { id: { [Op.in]: unique }, [Op.or]: [{ organizationId: null }, { organizationId }] },
    transaction,
  });
  if (roles.length !== unique.length) {
    throw new BadRequestError('One or more roles are invalid for this organization', {
      errors: [{ field: 'roleIds', message: 'Contains unknown roles or roles of another organization' }],
    });
  }
  if (roles.some((r) => r.slug === SUPER_ADMIN) && !actor.isSuperAdmin) {
    throw new ForbiddenError('Only a super admin can grant the Super Admin role');
  }
  if (roles.some((r) => r.slug === SUPER_ADMIN)) {
    throw new BadRequestError('Super Admin is a platform role and cannot be assigned to organization users');
  }
  return roles;
}

async function create(actor, tenantId, data) {
  const organizationId = repo.requireTenant(tenantId);
  if (!(await Organization.findByPk(organizationId))) throw new NotFoundError('Organization');
  if (await User.findOne({ where: { email: data.email }, paranoid: false })) {
    throw new ConflictError('Email is already registered', {
      errors: [{ field: 'email', message: 'Email is already registered' }],
    });
  }
  const passwordHash = await password.hash(data.password);

  const user = await sequelize.transaction(async (transaction) => {
    const roleIds = data.roleIds?.length
      ? data.roleIds
      : [(await Role.findOne({ where: { slug: 'employee', organizationId: null }, transaction })).id];
    const roles = await resolveAssignableRoles(actor, organizationId, roleIds, transaction);

    const created = await User.create(
      {
        organizationId,
        firstName: data.firstName,
        lastName: data.lastName,
        email: data.email,
        phone: data.phone,
        passwordHash,
        status: data.status ?? 'active',
        emailVerifiedAt: new Date(),
        passwordChangedAt: new Date(),
      },
      { transaction },
    );
    await UserRole.bulkCreate(
      roles.map((r) => ({ userId: created.id, roleId: r.id })),
      { transaction },
    );
    await audit.record({
      action: audit.ACTIONS.CREATE,
      entity: 'user',
      entityId: created.id,
      organizationId,
      metadata: { email: created.email, roles: roles.map((r) => r.slug), status: created.status },
      transaction,
    });
    events.publish(
      events.EVENTS.USER_CREATED,
      { id: created.id, email: created.email, roles: roles.map((r) => r.slug) },
      { organizationId, transaction },
    );
    return created;
  });
  return get(organizationId, user.id);
}

async function update(tenantId, id, data) {
  const user = await repo.findById(tenantId, id);
  const before = user.get({ plain: true, clone: true });
  if (data.email && data.email !== user.email) {
    const taken = await User.findOne({ where: { email: data.email, id: { [Op.ne]: id } }, paranoid: false });
    if (taken)
      throw new ConflictError('Email is already registered', {
        errors: [{ field: 'email', message: 'Email is already registered' }],
      });
  }
  await sequelize.transaction(async (transaction) => {
    await user.update(data, { transaction });
    await audit.record({
      action: audit.ACTIONS.UPDATE,
      entity: 'user',
      entityId: id,
      organizationId: user.organizationId,
      metadata: { changes: audit.diff(before, data) },
      transaction,
    });
  });
  await authContext.invalidateUser(id);
  return get(tenantId, id);
}

async function setStatus(actor, tenantId, id, status) {
  if (actor.id === id) throw new BadRequestError('You cannot change the status of your own account');
  const user = await repo.findById(tenantId, id);
  const previous = user.status;
  await sequelize.transaction(async (transaction) => {
    await user.update(
      { status, ...(status === 'active' ? { lockedUntil: null, failedLoginAttempts: 0 } : {}) },
      { transaction },
    );
    if (status === 'inactive') await tokens.revokeAllForUser(id, 'account_deactivated', { transaction });
    await audit.record({
      action: audit.ACTIONS.STATUS_CHANGE,
      entity: 'user',
      entityId: id,
      organizationId: user.organizationId,
      metadata: { from: previous, to: status },
      transaction,
    });
  });
  await authContext.invalidateUser(id);
  return get(tenantId, id);
}

async function remove(actor, tenantId, id) {
  if (actor.id === id) throw new BadRequestError('You cannot delete your own account');
  const user = await repo.findById(tenantId, id);
  await sequelize.transaction(async (transaction) => {
    await tokens.revokeAllForUser(id, 'account_deleted', { transaction });
    await user.update({ status: 'inactive' }, { transaction });
    await user.destroy({ transaction }); // soft delete (paranoid)
    await audit.record({
      action: audit.ACTIONS.DELETE,
      entity: 'user',
      entityId: id,
      organizationId: user.organizationId,
      metadata: { email: user.email },
      transaction,
    });
  });
  await authContext.invalidateUser(id);
}

async function assignRoles(actor, tenantId, id, roleIds) {
  const user = await repo.findById(tenantId, id, { include: [roleInclude] });
  if (actor.id === id && !actor.isSuperAdmin) throw new ForbiddenError('You cannot change your own roles');
  const before = user.roles.map((r) => r.slug);
  await sequelize.transaction(async (transaction) => {
    const roles = await resolveAssignableRoles(actor, user.organizationId, roleIds, transaction);
    await UserRole.destroy({ where: { userId: id }, transaction });
    await UserRole.bulkCreate(
      roles.map((r) => ({ userId: id, roleId: r.id })),
      { transaction },
    );
    await audit.record({
      action: audit.ACTIONS.ROLE_ASSIGN,
      entity: 'user',
      entityId: id,
      organizationId: user.organizationId,
      metadata: { from: before, to: roles.map((r) => r.slug) },
      transaction,
    });
  });
  await authContext.invalidateUser(id);
  return get(tenantId, id);
}

async function updateOwnProfile(userId, data) {
  const user = await User.findByPk(userId);
  const before = user.get({ plain: true, clone: true });
  await user.update(data);
  await audit.record({
    action: audit.ACTIONS.UPDATE,
    entity: 'user',
    entityId: userId,
    organizationId: user.organizationId,
    metadata: { changes: audit.diff(before, data), self: true },
  });
  await authContext.invalidateUser(userId);
  return user;
}

module.exports = { list, get, create, update, setStatus, remove, assignRoles, updateOwnProfile, repo };
