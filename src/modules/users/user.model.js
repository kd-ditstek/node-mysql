'use strict';

module.exports = (sequelize, DataTypes) => {
  const User = sequelize.define(
    'User',
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      organizationId: DataTypes.INTEGER.UNSIGNED,
      firstName: { type: DataTypes.STRING(100), allowNull: false },
      lastName: { type: DataTypes.STRING(100), allowNull: false },
      email: {
        type: DataTypes.STRING(191),
        allowNull: false,
        unique: true,
        set(value) {
          this.setDataValue('email', String(value).trim().toLowerCase());
        },
      },
      phone: DataTypes.STRING(30),
      passwordHash: { type: DataTypes.STRING(255), allowNull: false },
      status: { type: DataTypes.ENUM('pending', 'active', 'inactive'), allowNull: false, defaultValue: 'pending' },
      emailVerifiedAt: DataTypes.DATE,
      failedLoginAttempts: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
      lockedUntil: DataTypes.DATE,
      lastLoginAt: DataTypes.DATE,
      passwordChangedAt: DataTypes.DATE,
      fullName: {
        type: DataTypes.VIRTUAL,
        get() {
          return `${this.firstName} ${this.lastName}`.trim();
        },
      },
    },
    {
      tableName: 'users',
      paranoid: true,
      // The password hash is never loaded unless explicitly requested with .scope('withPassword').
      defaultScope: { attributes: { exclude: ['passwordHash'] } },
      scopes: { withPassword: { attributes: { include: ['passwordHash'] } } },
    },
  );

  User.prototype.toJSON = function toJSON() {
    const values = { ...this.get() };
    delete values.passwordHash;
    delete values.failedLoginAttempts;
    delete values.deletedAt;
    return values;
  };

  return User;
};
