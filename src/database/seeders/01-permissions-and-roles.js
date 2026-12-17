'use strict';

const { Permission, Role, RolePermission, sequelize } = require('../models');
const { PERMISSIONS, ROLES } = require('../../modules/permissions/permissions.catalog');

/** Syncs the permission catalogue and system roles. Safe to run on every deploy. */
async function up() {
  await sequelize.transaction(async (transaction) => {
    for (const [key, description] of Object.entries(PERMISSIONS)) {
      const [perm] = await Permission.findOrCreate({
        where: { key },
        defaults: { key, description, module: key.split(':')[0] },
        transaction,
      });
      if (perm.description !== description) await perm.update({ description }, { transaction });
    }
    const permissions = await Permission.findAll({ transaction });
    const idByKey = Object.fromEntries(permissions.map((p) => [p.key, p.id]));

    for (const [slug, def] of Object.entries(ROLES)) {
      const [role] = await Role.findOrCreate({
        where: { slug, organizationId: null },
        defaults: { slug, name: def.name, description: def.description, isSystem: true },
        transaction,
      });
      await role.update({ name: def.name, description: def.description, isSystem: true }, { transaction });
      await RolePermission.destroy({ where: { roleId: role.id }, transaction });
      await RolePermission.bulkCreate(
        def.permissions.map((key) => ({ roleId: role.id, permissionId: idByKey[key] })),
        { transaction },
      );
    }
  });
}

module.exports = { up };
