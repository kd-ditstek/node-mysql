'use strict';

module.exports = (sequelize, DataTypes) => {
  const WebhookEndpoint = sequelize.define(
    'WebhookEndpoint',
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      organizationId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      url: { type: DataTypes.STRING(2048), allowNull: false },
      description: DataTypes.STRING(255),
      secretEncrypted: { type: DataTypes.STRING(512), allowNull: false },
      events: { type: DataTypes.JSON, allowNull: false },
      isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      maxRetries: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 5 },
      createdBy: DataTypes.INTEGER.UNSIGNED,
    },
    {
      tableName: 'webhook_endpoints',
      paranoid: true,
      defaultScope: { attributes: { exclude: ['secretEncrypted'] } },
      scopes: { withSecret: { attributes: { include: ['secretEncrypted'] } } },
    },
  );

  WebhookEndpoint.prototype.toJSON = function toJSON() {
    const values = { ...this.get() };
    delete values.secretEncrypted;
    delete values.deletedAt;
    return values;
  };

  const WebhookDelivery = sequelize.define(
    'WebhookDelivery',
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      endpointId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      organizationId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      eventId: { type: DataTypes.CHAR(36), allowNull: false },
      event: { type: DataTypes.STRING(100), allowNull: false },
      payload: { type: DataTypes.JSON, allowNull: false },
      status: {
        type: DataTypes.ENUM('pending', 'retrying', 'succeeded', 'failed'),
        allowNull: false,
        defaultValue: 'pending',
      },
      attempts: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
      maxAttempts: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 1 },
      responseStatus: DataTypes.INTEGER,
      responseBody: DataTypes.STRING(1000),
      error: DataTypes.STRING(500),
      durationMs: DataTypes.INTEGER.UNSIGNED,
      nextRetryAt: DataTypes.DATE,
      deliveredAt: DataTypes.DATE,
    },
    { tableName: 'webhook_deliveries' },
  );

  return { WebhookEndpoint, WebhookDelivery };
};
