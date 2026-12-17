'use strict';

const timestamps = (S) => ({
  created_at: { type: S.DATE, allowNull: false, defaultValue: S.literal('CURRENT_TIMESTAMP') },
  updated_at: { type: S.DATE, allowNull: false, defaultValue: S.literal('CURRENT_TIMESTAMP') },
});

module.exports = {
  async up(qi, S) {
    await qi.createTable('webhook_endpoints', {
      id: { type: S.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      organization_id: {
        type: S.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: 'organizations', key: 'id' },
        onDelete: 'CASCADE',
      },
      url: { type: S.STRING(2048), allowNull: false },
      description: { type: S.STRING(255), allowNull: true },
      secret_encrypted: { type: S.STRING(512), allowNull: false },
      events: { type: S.JSON, allowNull: false },
      is_active: { type: S.BOOLEAN, allowNull: false, defaultValue: true },
      max_retries: { type: S.INTEGER.UNSIGNED, allowNull: false, defaultValue: 5 },
      created_by: { type: S.INTEGER.UNSIGNED, allowNull: true },
      ...timestamps(S),
      deleted_at: { type: S.DATE, allowNull: true },
    });
    await qi.addIndex('webhook_endpoints', ['organization_id', 'is_active']);

    await qi.createTable('webhook_deliveries', {
      id: { type: S.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      endpoint_id: {
        type: S.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: 'webhook_endpoints', key: 'id' },
        onDelete: 'CASCADE',
      },
      organization_id: { type: S.INTEGER.UNSIGNED, allowNull: false },
      event_id: { type: S.CHAR(36), allowNull: false },
      event: { type: S.STRING(100), allowNull: false },
      payload: { type: S.JSON, allowNull: false },
      status: {
        type: S.ENUM('pending', 'retrying', 'succeeded', 'failed'),
        allowNull: false,
        defaultValue: 'pending',
      },
      attempts: { type: S.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
      max_attempts: { type: S.INTEGER.UNSIGNED, allowNull: false, defaultValue: 1 },
      response_status: { type: S.INTEGER, allowNull: true },
      response_body: { type: S.STRING(1000), allowNull: true },
      error: { type: S.STRING(500), allowNull: true },
      duration_ms: { type: S.INTEGER.UNSIGNED, allowNull: true },
      next_retry_at: { type: S.DATE, allowNull: true },
      delivered_at: { type: S.DATE, allowNull: true },
      ...timestamps(S),
    });
    await qi.addIndex('webhook_deliveries', ['endpoint_id', 'created_at']);
    await qi.addIndex('webhook_deliveries', ['organization_id', 'status']);
  },

  async down(qi) {
    await qi.dropTable('webhook_deliveries');
    await qi.dropTable('webhook_endpoints');
  },
};
