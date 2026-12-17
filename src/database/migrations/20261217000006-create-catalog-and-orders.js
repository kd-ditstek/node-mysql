'use strict';

const timestamps = (S) => ({
  created_at: { type: S.DATE, allowNull: false, defaultValue: S.literal('CURRENT_TIMESTAMP') },
  updated_at: { type: S.DATE, allowNull: false, defaultValue: S.literal('CURRENT_TIMESTAMP') },
});

const orgFk = (S) => ({
  type: S.INTEGER.UNSIGNED,
  allowNull: false,
  references: { model: 'organizations', key: 'id' },
  onDelete: 'CASCADE',
});

module.exports = {
  async up(qi, S) {
    await qi.createTable('products', {
      id: { type: S.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      organization_id: orgFk(S),
      sku: { type: S.STRING(64), allowNull: false },
      name: { type: S.STRING(200), allowNull: false },
      description: { type: S.TEXT, allowNull: true },
      price: { type: S.DECIMAL(12, 2), allowNull: false },
      currency: { type: S.CHAR(3), allowNull: false, defaultValue: 'USD' },
      status: { type: S.ENUM('active', 'inactive'), allowNull: false, defaultValue: 'active' },
      image_file_id: { type: S.INTEGER.UNSIGNED, allowNull: true },
      created_by: { type: S.INTEGER.UNSIGNED, allowNull: true },
      ...timestamps(S),
      deleted_at: { type: S.DATE, allowNull: true },
    });
    await qi.addIndex('products', ['organization_id', 'sku'], { unique: true, name: 'products_org_sku_unique' });
    await qi.addIndex('products', ['organization_id', 'status']);

    await qi.createTable('inventory', {
      id: { type: S.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      organization_id: orgFk(S),
      product_id: {
        type: S.INTEGER.UNSIGNED,
        allowNull: false,
        unique: true,
        references: { model: 'products', key: 'id' },
        onDelete: 'CASCADE',
      },
      quantity: { type: S.INTEGER, allowNull: false, defaultValue: 0 },
      low_stock_threshold: { type: S.INTEGER.UNSIGNED, allowNull: false, defaultValue: 5 },
      ...timestamps(S),
    });
    // Database-level safety net: stock can never go negative even if application logic fails.
    await qi.sequelize.query(
      'ALTER TABLE inventory ADD CONSTRAINT inventory_quantity_non_negative CHECK (quantity >= 0)',
    );

    await qi.createTable('inventory_movements', {
      id: { type: S.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
      organization_id: orgFk(S),
      product_id: {
        type: S.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: 'products', key: 'id' },
        onDelete: 'CASCADE',
      },
      change: { type: S.INTEGER, allowNull: false },
      quantity_after: { type: S.INTEGER, allowNull: false },
      reason: { type: S.ENUM('initial', 'adjustment', 'restock', 'order', 'order_cancelled'), allowNull: false },
      reference_type: { type: S.STRING(50), allowNull: true },
      reference_id: { type: S.STRING(64), allowNull: true },
      note: { type: S.STRING(255), allowNull: true },
      user_id: { type: S.INTEGER.UNSIGNED, allowNull: true },
      created_at: { type: S.DATE, allowNull: false, defaultValue: S.literal('CURRENT_TIMESTAMP') },
    });
    await qi.addIndex('inventory_movements', ['organization_id', 'product_id', 'created_at']);

    await qi.createTable('orders', {
      id: { type: S.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      organization_id: orgFk(S),
      customer_id: {
        type: S.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onDelete: 'RESTRICT',
      },
      order_number: { type: S.STRING(40), allowNull: false },
      status: {
        type: S.ENUM('pending', 'confirmed', 'shipped', 'completed', 'cancelled'),
        allowNull: false,
        defaultValue: 'confirmed',
      },
      currency: { type: S.CHAR(3), allowNull: false, defaultValue: 'USD' },
      subtotal: { type: S.DECIMAL(12, 2), allowNull: false },
      total: { type: S.DECIMAL(12, 2), allowNull: false },
      notes: { type: S.STRING(500), allowNull: true },
      idempotency_key: { type: S.STRING(100), allowNull: false },
      request_hash: { type: S.CHAR(64), allowNull: false },
      cancelled_at: { type: S.DATE, allowNull: true },
      ...timestamps(S),
    });
    await qi.addIndex('orders', ['organization_id', 'order_number'], {
      unique: true,
      name: 'orders_org_number_unique',
    });
    await qi.addIndex('orders', ['organization_id', 'customer_id', 'idempotency_key'], {
      unique: true,
      name: 'orders_idempotency_unique',
    });
    await qi.addIndex('orders', ['organization_id', 'status', 'created_at']);

    await qi.createTable('order_items', {
      id: { type: S.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      order_id: {
        type: S.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: 'orders', key: 'id' },
        onDelete: 'CASCADE',
      },
      product_id: {
        type: S.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: 'products', key: 'id' },
        onDelete: 'RESTRICT',
      },
      sku: { type: S.STRING(64), allowNull: false },
      name: { type: S.STRING(200), allowNull: false },
      unit_price: { type: S.DECIMAL(12, 2), allowNull: false },
      quantity: { type: S.INTEGER.UNSIGNED, allowNull: false },
      line_total: { type: S.DECIMAL(12, 2), allowNull: false },
      ...timestamps(S),
    });
  },

  async down(qi) {
    await qi.dropTable('order_items');
    await qi.dropTable('orders');
    await qi.dropTable('inventory_movements');
    await qi.dropTable('inventory');
    await qi.dropTable('products');
  },
};
