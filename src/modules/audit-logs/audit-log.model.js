'use strict';

module.exports = (sequelize, DataTypes) =>
  sequelize.define(
    'AuditLog',
    {
      id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      organizationId: DataTypes.INTEGER.UNSIGNED,
      userId: DataTypes.INTEGER.UNSIGNED,
      action: { type: DataTypes.STRING(100), allowNull: false },
      entity: { type: DataTypes.STRING(100), allowNull: false },
      entityId: DataTypes.STRING(64),
      requestId: DataTypes.STRING(64),
      ipAddress: DataTypes.STRING(45),
      userAgent: DataTypes.STRING(255),
      metadata: DataTypes.JSON,
      createdAt: { type: DataTypes.DATE(3), allowNull: false, defaultValue: DataTypes.NOW },
    },
    { tableName: 'audit_logs', updatedAt: false },
  );
