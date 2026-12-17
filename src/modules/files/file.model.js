'use strict';

module.exports = (sequelize, DataTypes) =>
  sequelize.define(
    'File',
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      organizationId: DataTypes.INTEGER.UNSIGNED,
      uploadedBy: DataTypes.INTEGER.UNSIGNED,
      originalName: { type: DataTypes.STRING(255), allowNull: false },
      mimeType: { type: DataTypes.STRING(150), allowNull: false },
      size: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      checksum: { type: DataTypes.CHAR(64), allowNull: false },
      storageDriver: { type: DataTypes.STRING(20), allowNull: false },
      storageKey: { type: DataTypes.STRING(500), allowNull: false },
      visibility: { type: DataTypes.ENUM('private', 'organization'), allowNull: false, defaultValue: 'organization' },
      entity: DataTypes.STRING(100),
      entityId: DataTypes.STRING(64),
      metadata: DataTypes.JSON,
    },
    {
      tableName: 'files',
      paranoid: true,
      defaultScope: { attributes: { exclude: ['storageKey'] } },
      scopes: { withStorage: { attributes: { include: ['storageKey'] } } },
    },
  );
