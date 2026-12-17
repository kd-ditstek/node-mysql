'use strict';

module.exports = (sequelize, DataTypes) => {
  const Order = sequelize.define(
    'Order',
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      organizationId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      customerId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      orderNumber: { type: DataTypes.STRING(40), allowNull: false },
      status: {
        type: DataTypes.ENUM('pending', 'confirmed', 'shipped', 'completed', 'cancelled'),
        allowNull: false,
        defaultValue: 'confirmed',
      },
      currency: { type: DataTypes.CHAR(3), allowNull: false, defaultValue: 'USD' },
      subtotal: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
      total: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
      notes: DataTypes.STRING(500),
      idempotencyKey: { type: DataTypes.STRING(100), allowNull: false },
      requestHash: { type: DataTypes.CHAR(64), allowNull: false },
      cancelledAt: DataTypes.DATE,
    },
    {
      tableName: 'orders',
      defaultScope: { attributes: { exclude: ['requestHash'] } },
    },
  );

  const OrderItem = sequelize.define(
    'OrderItem',
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      orderId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      productId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      sku: { type: DataTypes.STRING(64), allowNull: false },
      name: { type: DataTypes.STRING(200), allowNull: false },
      unitPrice: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
      quantity: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      lineTotal: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
    },
    { tableName: 'order_items' },
  );

  return { Order, OrderItem };
};
