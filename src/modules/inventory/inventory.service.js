'use strict';

const { Op } = require('sequelize');
const { sequelize, Inventory, InventoryMovement, Product } = require('../../database/models');
const { withTransaction } = require('../../database/transaction');
const { TenantRepository } = require('../../repositories/tenant.repository');
const audit = require('../audit-logs/audit.service');
const events = require('../../events/event-bus');
const cache = require('../../services/cache');
const { ConflictError, NotFoundError } = require('../../utils/errors');
const { toFindOptions } = require('../../utils/pagination');

const productCache = (tenantId) => cache.namespace(`products:${tenantId}`);

/**
 * Locks inventory rows (SELECT ... FOR UPDATE) for the given products inside a transaction.
 * Rows are always locked in ascending product id order so that concurrent transactions
 * touching overlapping products cannot deadlock each other.
 * @returns {Promise<Map<number, Inventory>>}
 */
async function lockForProducts(organizationId, productIds, transaction) {
  const rows = await Inventory.findAll({
    where: { organizationId, productId: { [Op.in]: productIds } },
    order: [['productId', 'ASC']],
    lock: transaction.LOCK.UPDATE,
    transaction,
  });
  return new Map(rows.map((r) => [r.productId, r]));
}

/**
 * Applies a stock change to a locked inventory row and records the movement.
 * Publishes inventory.low_stock (after commit) when the level crosses the threshold.
 */
async function applyChange(
  inventory,
  change,
  { reason, referenceType, referenceId, note, userId, product },
  transaction,
) {
  const before = inventory.quantity;
  const after = before + change;
  if (after < 0) throw new ConflictError('Insufficient stock', { code: 'INSUFFICIENT_STOCK' });
  await inventory.update({ quantity: after }, { transaction });
  await InventoryMovement.create(
    {
      organizationId: inventory.organizationId,
      productId: inventory.productId,
      change,
      quantityAfter: after,
      reason,
      referenceType,
      referenceId: referenceId != null ? String(referenceId) : null,
      note,
      userId,
    },
    { transaction },
  );
  if (before > inventory.lowStockThreshold && after <= inventory.lowStockThreshold) {
    events.publish(
      events.EVENTS.INVENTORY_LOW_STOCK,
      {
        productId: inventory.productId,
        sku: product?.sku,
        name: product?.name,
        quantity: after,
        threshold: inventory.lowStockThreshold,
      },
      { organizationId: inventory.organizationId, transaction },
    );
  }
  transaction.afterCommit(() => productCache(inventory.organizationId).invalidate());
  return after;
}

const repo = new TenantRepository(Inventory, {
  entityName: 'Inventory',
  sortable: ['quantity', 'updatedAt', 'createdAt'],
});
const productInclude = {
  model: Product,
  as: 'product',
  attributes: ['id', 'sku', 'name', 'price', 'currency', 'status'],
};

async function list(tenantId, query) {
  const where = {};
  if (query.lowStock) where.quantity = { [Op.lte]: sequelize.col('low_stock_threshold') };
  const include = [
    { ...productInclude, required: true, ...(query.search ? { where: productSearch(query.search) } : {}) },
  ];
  return repo.paginate(tenantId, { ...query, search: undefined }, { where, include });
}

function productSearch(search) {
  const s = `%${search.replace(/[%_\\]/g, '\\$&')}%`;
  return { [Op.or]: [{ name: { [Op.like]: s } }, { sku: { [Op.like]: s } }] };
}

async function getByProduct(tenantId, productId) {
  const inv = await Inventory.findOne({ where: repo.scope(tenantId, { productId }), include: [productInclude] });
  if (!inv) throw new NotFoundError('Inventory');
  return inv;
}

/** Manual stock adjustment (restock, correction, shrinkage). */
async function adjust(actor, tenantId, productId, { change, reason, note }) {
  const existing = await getByProduct(tenantId, productId);
  const organizationId = existing.organizationId;
  await withTransaction(async (transaction) => {
    const locked = (await lockForProducts(organizationId, [productId], transaction)).get(productId);
    const before = locked.quantity;
    if (before + change < 0) {
      throw new ConflictError(`Insufficient stock: ${before} available`, {
        code: 'INSUFFICIENT_STOCK',
        errors: [{ field: 'change', message: `Stock cannot go below zero (available ${before})` }],
      });
    }
    const after = await applyChange(
      locked,
      change,
      { reason, note, userId: actor.id, product: existing.product },
      transaction,
    );
    await audit.record({
      action: audit.ACTIONS.INVENTORY_ADJUST,
      entity: 'product',
      entityId: productId,
      organizationId,
      metadata: { change, before, after, reason, note },
      transaction,
    });
    events.publish(
      events.EVENTS.INVENTORY_ADJUSTED,
      { productId, change, quantity: after, reason },
      { organizationId, transaction },
    );
  });
  return getByProduct(tenantId, productId);
}

async function updateSettings(tenantId, productId, { lowStockThreshold }) {
  const inv = await getByProduct(tenantId, productId);
  const before = inv.lowStockThreshold;
  await inv.update({ lowStockThreshold });
  await audit.record({
    action: audit.ACTIONS.UPDATE,
    entity: 'inventory',
    entityId: productId,
    organizationId: inv.organizationId,
    metadata: { lowStockThreshold: { from: before, to: lowStockThreshold } },
  });
  return inv;
}

async function movements(tenantId, productId, query) {
  await getByProduct(tenantId, productId);
  const { page, limit, findOptions } = toFindOptions(query, ['createdAt'], 'createdAt');
  const where = { productId, ...(tenantId ? { organizationId: tenantId } : {}) };
  if (query.reason) where.reason = query.reason;
  const { rows, count } = await InventoryMovement.findAndCountAll({ ...findOptions, where });
  return { rows, total: count, page, limit };
}

module.exports = { lockForProducts, applyChange, list, getByProduct, adjust, updateSettings, movements, productCache };
