'use strict';

/** Append-only audit trail. No foreign keys so records survive deletion of the referenced rows. */

module.exports = {
  async up(qi, S) {
    await qi.createTable('audit_logs', {
      id: { type: S.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      organization_id: { type: S.INTEGER.UNSIGNED, allowNull: true },
      user_id: { type: S.INTEGER.UNSIGNED, allowNull: true },
      action: { type: S.STRING(100), allowNull: false },
      entity: { type: S.STRING(100), allowNull: false },
      entity_id: { type: S.STRING(64), allowNull: true },
      request_id: { type: S.STRING(64), allowNull: true },
      ip_address: { type: S.STRING(45), allowNull: true },
      user_agent: { type: S.STRING(255), allowNull: true },
      metadata: { type: S.JSON, allowNull: true },
      created_at: { type: S.DATE(3), allowNull: false, defaultValue: S.literal('CURRENT_TIMESTAMP(3)') },
    });
    await qi.addIndex('audit_logs', ['organization_id', 'created_at']);
    await qi.addIndex('audit_logs', ['entity', 'entity_id']);
    await qi.addIndex('audit_logs', ['user_id', 'created_at']);
    await qi.addIndex('audit_logs', ['action']);
  },

  async down(qi) {
    await qi.dropTable('audit_logs');
  },
};
