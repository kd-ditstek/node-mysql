'use strict';

module.exports = (sequelize, DataTypes) =>
  sequelize.define(
    'Organization',
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      name: { type: DataTypes.STRING(150), allowNull: false },
      slug: { type: DataTypes.STRING(100), allowNull: false, unique: true },
      email: DataTypes.STRING(191),
      phone: DataTypes.STRING(30),
      address: DataTypes.STRING(255),
      status: { type: DataTypes.ENUM('active', 'inactive'), allowNull: false, defaultValue: 'active' },
      settings: DataTypes.JSON,
    },
    { tableName: 'organizations', paranoid: true },
  );
