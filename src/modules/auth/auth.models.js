'use strict';

module.exports = (sequelize, DataTypes) => {
  const RefreshToken = sequelize.define(
    'RefreshToken',
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      userId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      tokenHash: { type: DataTypes.CHAR(64), allowNull: false, unique: true },
      familyId: { type: DataTypes.CHAR(36), allowNull: false },
      expiresAt: { type: DataTypes.DATE, allowNull: false },
      revokedAt: DataTypes.DATE,
      revokedReason: DataTypes.STRING(50),
      replacedById: DataTypes.INTEGER.UNSIGNED,
      lastUsedAt: DataTypes.DATE,
      ipAddress: DataTypes.STRING(45),
      userAgent: DataTypes.STRING(255),
    },
    { tableName: 'refresh_tokens' },
  );

  const UserToken = sequelize.define(
    'UserToken',
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      userId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      type: { type: DataTypes.ENUM('activation', 'password_reset'), allowNull: false },
      tokenHash: { type: DataTypes.CHAR(64), allowNull: false, unique: true },
      expiresAt: { type: DataTypes.DATE, allowNull: false },
      usedAt: DataTypes.DATE,
    },
    { tableName: 'user_tokens' },
  );

  return { RefreshToken, UserToken };
};
