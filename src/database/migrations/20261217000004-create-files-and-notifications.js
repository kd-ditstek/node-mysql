'use strict';

const timestamps = (S) => ({
  created_at: { type: S.DATE, allowNull: false, defaultValue: S.literal('CURRENT_TIMESTAMP') },
  updated_at: { type: S.DATE, allowNull: false, defaultValue: S.literal('CURRENT_TIMESTAMP') },
});

module.exports = {
  async up(qi, S) {
    await qi.createTable('files', {
      id: { type: S.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      organization_id: {
        type: S.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: 'organizations', key: 'id' },
        onDelete: 'CASCADE',
      },
      uploaded_by: {
        type: S.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: 'users', key: 'id' },
        onDelete: 'SET NULL',
      },
      original_name: { type: S.STRING(255), allowNull: false },
      mime_type: { type: S.STRING(150), allowNull: false },
      size: { type: S.INTEGER.UNSIGNED, allowNull: false },
      checksum: { type: S.CHAR(64), allowNull: false },
      storage_driver: { type: S.STRING(20), allowNull: false },
      storage_key: { type: S.STRING(500), allowNull: false },
      visibility: { type: S.ENUM('private', 'organization'), allowNull: false, defaultValue: 'organization' },
      entity: { type: S.STRING(100), allowNull: true },
      entity_id: { type: S.STRING(64), allowNull: true },
      metadata: { type: S.JSON, allowNull: true },
      ...timestamps(S),
      deleted_at: { type: S.DATE, allowNull: true },
    });
    await qi.addIndex('files', ['organization_id', 'created_at']);
    await qi.addIndex('files', ['entity', 'entity_id']);

    await qi.createTable('notifications', {
      id: { type: S.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      organization_id: {
        type: S.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: 'organizations', key: 'id' },
        onDelete: 'CASCADE',
      },
      user_id: {
        type: S.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onDelete: 'CASCADE',
      },
      channel: { type: S.ENUM('in_app', 'email'), allowNull: false },
      template: { type: S.STRING(100), allowNull: false },
      title: { type: S.STRING(255), allowNull: false },
      body: { type: S.TEXT, allowNull: false },
      data: { type: S.JSON, allowNull: true },
      status: { type: S.ENUM('pending', 'sent', 'failed'), allowNull: false, defaultValue: 'pending' },
      attempts: { type: S.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
      error: { type: S.STRING(500), allowNull: true },
      sent_at: { type: S.DATE, allowNull: true },
      read_at: { type: S.DATE, allowNull: true },
      ...timestamps(S),
    });
    await qi.addIndex('notifications', ['user_id', 'channel', 'read_at']);
    await qi.addIndex('notifications', ['status']);
  },

  async down(qi) {
    await qi.dropTable('notifications');
    await qi.dropTable('files');
  },
};
