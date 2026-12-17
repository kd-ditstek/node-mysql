'use strict';

module.exports = (sequelize, DataTypes) =>
  sequelize.define(
    'Notification',
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      organizationId: DataTypes.INTEGER.UNSIGNED,
      userId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      channel: { type: DataTypes.ENUM('in_app', 'email'), allowNull: false },
      template: { type: DataTypes.STRING(100), allowNull: false },
      title: { type: DataTypes.STRING(255), allowNull: false },
      body: { type: DataTypes.TEXT, allowNull: false },
      data: DataTypes.JSON,
      status: { type: DataTypes.ENUM('pending', 'sent', 'failed'), allowNull: false, defaultValue: 'pending' },
      attempts: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
      error: DataTypes.STRING(500),
      sentAt: DataTypes.DATE,
      readAt: DataTypes.DATE,
    },
    { tableName: 'notifications' },
  );
