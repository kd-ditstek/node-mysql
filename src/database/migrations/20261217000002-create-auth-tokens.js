'use strict';

/** Refresh tokens (sessions) and single-use tokens for activation / password reset. Only hashes are stored. */

module.exports = {
  async up(qi, S) {
    await qi.createTable('refresh_tokens', {
      id: { type: S.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      user_id: {
        type: S.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onDelete: 'CASCADE',
      },
      token_hash: { type: S.CHAR(64), allowNull: false, unique: true },
      family_id: { type: S.CHAR(36), allowNull: false },
      expires_at: { type: S.DATE, allowNull: false },
      revoked_at: { type: S.DATE, allowNull: true },
      revoked_reason: { type: S.STRING(50), allowNull: true },
      replaced_by_id: { type: S.INTEGER.UNSIGNED, allowNull: true },
      last_used_at: { type: S.DATE, allowNull: true },
      ip_address: { type: S.STRING(45), allowNull: true },
      user_agent: { type: S.STRING(255), allowNull: true },
      created_at: { type: S.DATE, allowNull: false, defaultValue: S.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: S.DATE, allowNull: false, defaultValue: S.literal('CURRENT_TIMESTAMP') },
    });
    await qi.addIndex('refresh_tokens', ['user_id', 'revoked_at']);
    await qi.addIndex('refresh_tokens', ['family_id']);

    await qi.createTable('user_tokens', {
      id: { type: S.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      user_id: {
        type: S.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onDelete: 'CASCADE',
      },
      type: { type: S.ENUM('activation', 'password_reset'), allowNull: false },
      token_hash: { type: S.CHAR(64), allowNull: false, unique: true },
      expires_at: { type: S.DATE, allowNull: false },
      used_at: { type: S.DATE, allowNull: true },
      created_at: { type: S.DATE, allowNull: false, defaultValue: S.literal('CURRENT_TIMESTAMP') },
      updated_at: { type: S.DATE, allowNull: false, defaultValue: S.literal('CURRENT_TIMESTAMP') },
    });
    await qi.addIndex('user_tokens', ['user_id', 'type']);
  },

  async down(qi) {
    await qi.dropTable('user_tokens');
    await qi.dropTable('refresh_tokens');
  },
};
