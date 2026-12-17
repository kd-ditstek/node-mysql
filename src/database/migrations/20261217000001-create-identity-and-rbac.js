'use strict';

/** Organizations (tenants), users, roles, permissions and their join tables. */

const timestamps = (S) => ({
  created_at: { type: S.DATE, allowNull: false, defaultValue: S.literal('CURRENT_TIMESTAMP') },
  updated_at: { type: S.DATE, allowNull: false, defaultValue: S.literal('CURRENT_TIMESTAMP') },
});

module.exports = {
  async up(qi, S) {
    await qi.createTable('organizations', {
      id: { type: S.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      name: { type: S.STRING(150), allowNull: false },
      slug: { type: S.STRING(100), allowNull: false, unique: true },
      email: { type: S.STRING(191), allowNull: true },
      phone: { type: S.STRING(30), allowNull: true },
      address: { type: S.STRING(255), allowNull: true },
      status: { type: S.ENUM('active', 'inactive'), allowNull: false, defaultValue: 'active' },
      settings: { type: S.JSON, allowNull: true },
      ...timestamps(S),
      deleted_at: { type: S.DATE, allowNull: true },
    });

    await qi.createTable('users', {
      id: { type: S.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      organization_id: {
        type: S.INTEGER.UNSIGNED,
        allowNull: true, // null only for platform-level super admins
        references: { model: 'organizations', key: 'id' },
        onDelete: 'RESTRICT',
      },
      first_name: { type: S.STRING(100), allowNull: false },
      last_name: { type: S.STRING(100), allowNull: false },
      email: { type: S.STRING(191), allowNull: false, unique: true },
      phone: { type: S.STRING(30), allowNull: true },
      password_hash: { type: S.STRING(255), allowNull: false },
      status: { type: S.ENUM('pending', 'active', 'inactive'), allowNull: false, defaultValue: 'pending' },
      email_verified_at: { type: S.DATE, allowNull: true },
      failed_login_attempts: { type: S.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
      locked_until: { type: S.DATE, allowNull: true },
      last_login_at: { type: S.DATE, allowNull: true },
      password_changed_at: { type: S.DATE, allowNull: true },
      ...timestamps(S),
      deleted_at: { type: S.DATE, allowNull: true },
    });
    await qi.addIndex('users', ['organization_id', 'status']);

    await qi.createTable('permissions', {
      id: { type: S.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      key: { type: S.STRING(100), allowNull: false, unique: true },
      module: { type: S.STRING(50), allowNull: false },
      description: { type: S.STRING(255), allowNull: true },
      ...timestamps(S),
    });

    await qi.createTable('roles', {
      id: { type: S.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      organization_id: {
        type: S.INTEGER.UNSIGNED,
        allowNull: true, // null = system role available to every organization
        references: { model: 'organizations', key: 'id' },
        onDelete: 'CASCADE',
      },
      name: { type: S.STRING(100), allowNull: false },
      slug: { type: S.STRING(100), allowNull: false },
      description: { type: S.STRING(255), allowNull: true },
      is_system: { type: S.BOOLEAN, allowNull: false, defaultValue: false },
      ...timestamps(S),
    });
    // A generated column lets us enforce uniqueness of slugs per organization, including system roles (NULL org).
    await qi.sequelize.query(
      'ALTER TABLE roles ADD COLUMN org_scope INT UNSIGNED AS (IFNULL(organization_id, 0)) VIRTUAL, ADD UNIQUE INDEX roles_org_scope_slug (org_scope, slug)',
    );

    await qi.createTable('role_permissions', {
      role_id: {
        type: S.INTEGER.UNSIGNED,
        primaryKey: true,
        references: { model: 'roles', key: 'id' },
        onDelete: 'CASCADE',
      },
      permission_id: {
        type: S.INTEGER.UNSIGNED,
        primaryKey: true,
        references: { model: 'permissions', key: 'id' },
        onDelete: 'CASCADE',
      },
      created_at: { type: S.DATE, allowNull: false, defaultValue: S.literal('CURRENT_TIMESTAMP') },
    });

    await qi.createTable('user_roles', {
      user_id: {
        type: S.INTEGER.UNSIGNED,
        primaryKey: true,
        references: { model: 'users', key: 'id' },
        onDelete: 'CASCADE',
      },
      role_id: {
        type: S.INTEGER.UNSIGNED,
        primaryKey: true,
        references: { model: 'roles', key: 'id' },
        onDelete: 'CASCADE',
      },
      created_at: { type: S.DATE, allowNull: false, defaultValue: S.literal('CURRENT_TIMESTAMP') },
    });
  },

  async down(qi) {
    await qi.dropTable('user_roles');
    await qi.dropTable('role_permissions');
    await qi.dropTable('roles');
    await qi.dropTable('permissions');
    await qi.dropTable('users');
    await qi.dropTable('organizations');
  },
};
