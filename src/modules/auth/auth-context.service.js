'use strict';

const { User, Role, Permission, Organization } = require('../../database/models');
const cache = require('../../services/cache');
const { SUPER_ADMIN } = require('../permissions/permissions.catalog');

/**
 * Builds the authenticated principal for a user id. Results are cached briefly in Redis and
 * explicitly invalidated whenever a user's status, roles or a role's permissions change, so
 * authorization decisions reflect changes immediately while avoiding DB hits on every request.
 */
const USER_TTL = 300;
const userKey = (id) => `auth:user:${id}`;
const roleKey = (id) => `auth:role:${id}`;

async function loadUser(userId) {
  return cache.wrap(userKey(userId), USER_TTL, async () => {
    const user = await User.findByPk(userId, {
      include: [
        { model: Role, as: 'roles', attributes: ['id', 'slug'], through: { attributes: [] } },
        { model: Organization, as: 'organization', attributes: ['id', 'status'] },
      ],
    });
    if (!user) return null;
    return {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      organizationId: user.organizationId,
      organizationStatus: user.organization?.status ?? null,
      status: user.status,
      passwordChangedAt: user.passwordChangedAt ? new Date(user.passwordChangedAt).getTime() : null,
      roleIds: user.roles.map((r) => r.id),
      roles: user.roles.map((r) => r.slug),
    };
  });
}

async function loadRolePermissions(roleId) {
  return cache.wrap(roleKey(roleId), USER_TTL, async () => {
    const role = await Role.findByPk(roleId, {
      include: [{ model: Permission, as: 'permissions', attributes: ['key'], through: { attributes: [] } }],
    });
    return role ? role.permissions.map((p) => p.key) : [];
  });
}

/** Returns the principal attached to req.user, or null when the user no longer exists. */
async function buildPrincipal(userId) {
  const user = await loadUser(userId);
  if (!user) return null;
  const permissionLists = await Promise.all(user.roleIds.map(loadRolePermissions));
  return {
    ...user,
    isSuperAdmin: user.roles.includes(SUPER_ADMIN),
    permissions: [...new Set(permissionLists.flat())].sort(),
  };
}

async function invalidateUser(...userIds) {
  await cache.del(...userIds.map(userKey));
}

async function invalidateRole(...roleIds) {
  await cache.del(...roleIds.map(roleKey));
}

module.exports = { buildPrincipal, invalidateUser, invalidateRole };
