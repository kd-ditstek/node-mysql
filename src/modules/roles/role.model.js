'use strict';

module.exports = (sequelize, DataTypes) => {
  const Role = sequelize.define(
    'Role',
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      organizationId: DataTypes.INTEGER.UNSIGNED,
      name: { type: DataTypes.STRING(100), allowNull: false },
      slug: { type: DataTypes.STRING(100), allowNull: false },
      description: DataTypes.STRING(255),
      isSystem: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    },
    { tableName: 'roles' },
  );

  const RolePermission = sequelize.define(
    'RolePermission',
    {
      roleId: { type: DataTypes.INTEGER.UNSIGNED, primaryKey: true },
      permissionId: { type: DataTypes.INTEGER.UNSIGNED, primaryKey: true },
    },
    { tableName: 'role_permissions', updatedAt: false },
  );

  const UserRole = sequelize.define(
    'UserRole',
    {
      userId: { type: DataTypes.INTEGER.UNSIGNED, primaryKey: true },
      roleId: { type: DataTypes.INTEGER.UNSIGNED, primaryKey: true },
    },
    { tableName: 'user_roles', updatedAt: false },
  );

  return { Role, RolePermission, UserRole };
};
