'use strict';

module.exports = (sequelize, DataTypes) =>
  sequelize.define(
    'Permission',
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      key: { type: DataTypes.STRING(100), allowNull: false, unique: true },
      module: { type: DataTypes.STRING(50), allowNull: false },
      description: DataTypes.STRING(255),
    },
    { tableName: 'permissions' },
  );
