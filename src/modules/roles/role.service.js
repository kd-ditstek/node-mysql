'use strict';

const { Op } = require('sequelize');
const { sequelize, Role, Permission, RolePermission, UserRole } = require('../../database/models');
const authContext = require('../auth/auth-context.service');
const audit = require('../audit-logs/audit.service');
const { BadRequestError, ConflictError, ForbiddenError, NotFoundError } = require('../../utils/errors');
const { PLATFORM_PERMISSIONS } = require('../permissions/permissions.catalog');

const permissionInclude = {
  model: Permission,
  as: 'permissions',
  attributes: ['id', 'key', 'module', 'description'],
  through: { attributes: [] },
};

/** Roles visible to a tenant: system roles plus the tenant's own custom roles. */
function visibleWhere(tenantId) {
  return tenantId ? { [Op.or]: [{ organizationId: null }, { organizationId: tenantId }] } : {};
}

async function list(tenantId) {
  return Role.findAll({
    where: visibleWhere(tenantId),
    include: [permissionInclude],
    order: [
      ['isSystem', 'DESC'],
      ['name', 'ASC'],
    ],
  });
}

async function get(tenantId, id) {
  const role = await Role.findOne({ where: { id, ...visibleWhere(tenantId) }, include: [permissionInclude] });
  if (!role) throw new NotFoundError('Role');
  return role;
}

/** Loads a custom role of the tenant that the actor is allowed to modify. */
async function getEditable(tenantId, id) {
  const role = await get(tenantId, id);
  if (role.isSystem)
    throw new ForbiddenError('System roles are managed by the permission catalogue and cannot be modified');
  return role;
}

/**
 * Resolves permission keys to ids, rejecting unknown keys, platform-only permissions and
 * permissions the actor does not hold (no privilege escalation through custom roles).
 */
async function resolvePermissions(actor, keys, transaction) {
  const unique = [...new Set(keys)];
  const platform = unique.filter((k) => PLATFORM_PERMISSIONS.includes(k));
  if (platform.length)
    throw new BadRequestError(`Platform permissions cannot be granted to organization roles: ${platform.join(', ')}`);
  if (!actor.isSuperAdmin) {
    const notHeld = unique.filter((k) => !actor.permissions.includes(k));
    if (notHeld.length) throw new ForbiddenError(`You cannot grant permissions you do not hold: ${notHeld.join(', ')}`);
  }
  const permissions = await Permission.findAll({ where: { key: { [Op.in]: unique } }, transaction });
  if (permissions.length !== unique.length) {
    const known = new Set(permissions.map((p) => p.key));
    throw new BadRequestError('Unknown permissions', {
      errors: unique
        .filter((k) => !known.has(k))
        .map((k) => ({ field: 'permissions', message: `Unknown permission ${k}` })),
    });
  }
  return permissions;
}

const slugify = (s) =>
  s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 100);

async function create(actor, tenantId, { name, description, permissions: keys }) {
  if (!tenantId) throw new BadRequestError('An organization context is required (send X-Organization-Id)');
  const slug = slugify(name);
  if (await Role.findOne({ where: { slug, [Op.or]: [{ organizationId: null }, { organizationId: tenantId }] } })) {
    throw new ConflictError('A role with this name already exists');
  }
  const role = await sequelize.transaction(async (transaction) => {
    const perms = await resolvePermissions(actor, keys, transaction);
    const created = await Role.create(
      { organizationId: tenantId, name, slug, description, isSystem: false },
      { transaction },
    );
    await RolePermission.bulkCreate(
      perms.map((p) => ({ roleId: created.id, permissionId: p.id })),
      { transaction },
    );
    await audit.record({
      action: audit.ACTIONS.CREATE,
      entity: 'role',
      entityId: created.id,
      organizationId: tenantId,
      metadata: { name, permissions: keys },
      transaction,
    });
    return created;
  });
  return get(tenantId, role.id);
}

async function update(tenantId, id, data) {
  const role = await getEditable(tenantId, id);
  const before = { name: role.name, description: role.description };
  await role.update(data);
  await audit.record({
    action: audit.ACTIONS.UPDATE,
    entity: 'role',
    entityId: id,
    organizationId: role.organizationId,
    metadata: { changes: audit.diff(before, data) },
  });
  return get(tenantId, id);
}

async function setPermissions(actor, tenantId, id, keys) {
  const role = await getEditable(tenantId, id);
  const before = role.permissions.map((p) => p.key);
  await sequelize.transaction(async (transaction) => {
    const perms = await resolvePermissions(actor, keys, transaction);
    await RolePermission.destroy({ where: { roleId: id }, transaction });
    await RolePermission.bulkCreate(
      perms.map((p) => ({ roleId: id, permissionId: p.id })),
      { transaction },
    );
    await audit.record({
      action: audit.ACTIONS.PERMISSIONS_UPDATE,
      entity: 'role',
      entityId: id,
      organizationId: role.organizationId,
      metadata: { from: before, to: keys },
      transaction,
    });
  });
  await authContext.invalidateRole(id);
  return get(tenantId, id);
}

async function remove(tenantId, id) {
  const role = await getEditable(tenantId, id);
  const assigned = await UserRole.count({ where: { roleId: id } });
  if (assigned) throw new ConflictError(`Role is assigned to ${assigned} user(s); reassign them first`);
  await role.destroy();
  await authContext.invalidateRole(id);
  await audit.record({
    action: audit.ACTIONS.DELETE,
    entity: 'role',
    entityId: id,
    organizationId: role.organizationId,
    metadata: { name: role.name },
  });
}

async function listPermissions() {
  return Permission.findAll({
    order: [
      ['module', 'ASC'],
      ['key', 'ASC'],
    ],
    attributes: ['id', 'key', 'module', 'description'],
  });
}

module.exports = { list, get, create, update, setPermissions, remove, listPermissions };
