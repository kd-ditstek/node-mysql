'use strict';

module.exports = (sequelize, DataTypes) => {
  const Inventory = sequelize.define(
    'Inventory',
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      organizationId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      productId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, unique: true },
      quantity: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      lowStockThreshold: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 5 },
    },
    { tableName: 'inventory', freezeTableName: true },
  );

  const InventoryMovement = sequelize.define(
    'InventoryMovement',
    {
      id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      organizationId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      productId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      change: { type: DataTypes.INTEGER, allowNull: false },
      quantityAfter: { type: DataTypes.INTEGER, allowNull: false },
      reason: {
        type: DataTypes.ENUM('initial', 'adjustment', 'restock', 'order', 'order_cancelled'),
        allowNull: false,
      },
      referenceType: DataTypes.STRING(50),
      referenceId: DataTypes.STRING(64),
      note: DataTypes.STRING(255),
      userId: DataTypes.INTEGER.UNSIGNED,
    },
    { tableName: 'inventory_movements', updatedAt: false },
  );

  return { Inventory, InventoryMovement };
};
