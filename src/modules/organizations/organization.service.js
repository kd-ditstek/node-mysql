'use strict';

const { Op } = require('sequelize');
const { sequelize, Organization, User, Role, UserRole } = require('../../database/models');
const password = require('../../services/password');
const tokens = require('../auth/token.service');
const authContext = require('../auth/auth-context.service');
const audit = require('../audit-logs/audit.service');
const { ConflictError, NotFoundError, BadRequestError } = require('../../utils/errors');
const { toFindOptions } = require('../../utils/pagination');

/**
 * Tenant guard for organization endpoints: non super admins can only ever see their own
 * organization; others are reported as not found to avoid leaking their existence.
 */
function assertAccess(actor, organizationId) {
  if (!actor.isSuperAdmin && actor.organizationId !== organizationId) throw new NotFoundError('Organization');
}

async function list(query) {
  const { page, limit, findOptions } = toFindOptions(query, ['createdAt', 'name', 'slug'], 'createdAt');
  const where = {};
  if (query.status) where.status = query.status;
  if (query.search) {
    const s = `%${query.search.replace(/[%_\\]/g, '\\$&')}%`;
    where[Op.or] = [{ name: { [Op.like]: s } }, { slug: { [Op.like]: s } }];
  }
  const { rows, count } = await Organization.findAndCountAll({ ...findOptions, where });
  return { rows, total: count, page, limit };
}

async function get(actor, id) {
  assertAccess(actor, id);
  const org = await Organization.findByPk(id);
  if (!org) throw new NotFoundError('Organization');
  const memberCount = await User.count({ where: { organizationId: id } });
  return { ...org.toJSON(), memberCount };
}

/** Creates an organization and, optionally, its first administrator in a single transaction. */
async function create({ admin, ...data }) {
  if (await Organization.findOne({ where: { slug: data.slug }, paranoid: false })) {
    throw new ConflictError('Organization slug is already taken', {
      errors: [{ field: 'slug', message: 'Slug is already taken' }],
    });
  }
  if (admin && (await User.findOne({ where: { email: admin.email }, paranoid: false }))) {
    throw new ConflictError('Admin email is already registered', {
      errors: [{ field: 'admin.email', message: 'Email is already registered' }],
    });
  }
  const passwordHash = admin ? await password.hash(admin.password) : null;

  return sequelize.transaction(async (transaction) => {
    const org = await Organization.create(data, { transaction });
    let adminUser = null;
    if (admin) {
      const role = await Role.findOne({ where: { slug: 'admin', organizationId: null }, transaction });
      adminUser = await User.create(
        {
          organizationId: org.id,
          firstName: admin.firstName,
          lastName: admin.lastName,
          email: admin.email,
          passwordHash,
          status: 'active',
          emailVerifiedAt: new Date(),
          passwordChangedAt: new Date(),
        },
        { transaction },
      );
      await UserRole.create({ userId: adminUser.id, roleId: role.id }, { transaction });
    }
    await audit.record({
      action: audit.ACTIONS.CREATE,
      entity: 'organization',
      entityId: org.id,
      organizationId: org.id,
      metadata: { name: org.name, slug: org.slug, adminEmail: admin?.email },
      transaction,
    });
    return { organization: org, admin: adminUser };
  });
}

async function update(actor, id, data) {
  assertAccess(actor, id);
  const org = await Organization.findByPk(id);
  if (!org) throw new NotFoundError('Organization');
  if (
    data.slug &&
    data.slug !== org.slug &&
    (await Organization.findOne({ where: { slug: data.slug }, paranoid: false }))
  ) {
    throw new ConflictError('Organization slug is already taken');
  }
  const before = org.get({ plain: true, clone: true });
  await org.update(data);
  await audit.record({
    action: audit.ACTIONS.UPDATE,
    entity: 'organization',
    entityId: id,
    organizationId: id,
    metadata: { changes: audit.diff(before, data) },
  });
  return org;
}

async function userIdsOf(organizationId, transaction) {
  return (await User.findAll({ where: { organizationId }, attributes: ['id'], transaction })).map((u) => u.id);
}

/** Deactivating an organization immediately revokes every session of its members. */
async function setStatus(id, status) {
  const org = await Organization.findByPk(id);
  if (!org) throw new NotFoundError('Organization');
  const previous = org.status;
  let userIds = [];
  await sequelize.transaction(async (transaction) => {
    await org.update({ status }, { transaction });
    userIds = await userIdsOf(id, transaction);
    if (status === 'inactive') {
      for (const userId of userIds) await tokens.revokeAllForUser(userId, 'organization_deactivated', { transaction });
    }
    await audit.record({
      action: audit.ACTIONS.STATUS_CHANGE,
      entity: 'organization',
      entityId: id,
      organizationId: id,
      metadata: { from: previous, to: status },
      transaction,
    });
  });
  await authContext.invalidateUser(...userIds);
  return org;
}

async function remove(id) {
  const org = await Organization.findByPk(id);
  if (!org) throw new NotFoundError('Organization');
  if (org.status !== 'inactive') throw new BadRequestError('Deactivate the organization before deleting it');
  await org.destroy();
  await audit.record({
    action: audit.ACTIONS.DELETE,
    entity: 'organization',
    entityId: id,
    organizationId: id,
    metadata: { slug: org.slug },
  });
}

async function adminRole() {
  return Role.findOne({ where: { slug: 'admin', organizationId: null } });
}

async function setAdmin(actor, organizationId, userId, makeAdmin) {
  assertAccess(actor, organizationId);
  const user = await User.findOne({ where: { id: userId, organizationId } });
  if (!user) throw new NotFoundError('User');
  if (!makeAdmin && actor.id === userId) throw new BadRequestError('You cannot remove your own administrator role');
  const role = await adminRole();
  if (makeAdmin) await UserRole.findOrCreate({ where: { userId, roleId: role.id } });
  else {
    const isAdmin = await UserRole.count({ where: { userId, roleId: role.id } });
    const orgAdmins = await User.count({
      where: { organizationId, status: 'active' },
      include: [{ model: Role, as: 'roles', where: { id: role.id }, required: true, through: { attributes: [] } }],
    });
    if (isAdmin && orgAdmins <= 1) throw new BadRequestError('An organization must keep at least one administrator');
    await UserRole.destroy({ where: { userId, roleId: role.id } });
  }
  await authContext.invalidateUser(userId);
  await audit.record({
    action: audit.ACTIONS.ROLE_ASSIGN,
    entity: 'user',
    entityId: userId,
    organizationId,
    metadata: { role: 'admin', granted: makeAdmin },
  });
  return User.findByPk(userId, {
    include: [{ model: Role, as: 'roles', attributes: ['id', 'name', 'slug'], through: { attributes: [] } }],
  });
}

module.exports = { assertAccess, list, get, create, update, setStatus, remove, setAdmin };
