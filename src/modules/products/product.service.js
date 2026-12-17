'use strict';

const { Op } = require('sequelize');
const env = require('../../config/env');
const { sequelize, Product, Inventory, InventoryMovement, File } = require('../../database/models');
const { TenantRepository } = require('../../repositories/tenant.repository');
const audit = require('../audit-logs/audit.service');
const events = require('../../events/event-bus');
const { can } = require('../../middlewares/authorize');
const { ConflictError, BadRequestError, NotFoundError } = require('../../utils/errors');
const { productCache } = require('../inventory/inventory.service');

const repo = new TenantRepository(Product, {
  entityName: 'Product',
  searchFields: ['name', 'sku'],
  sortable: ['createdAt', 'name', 'sku', 'price'],
});

const inventoryInclude = { model: Inventory, as: 'inventory', attributes: ['quantity', 'lowStockThreshold'] };

/** Product listings are read-heavy, so they are cached per tenant and invalidated on any change. */
async function list(user, tenantId, query) {
  const canManage = can(user, 'products:manage');
  const filters = { ...query, status: canManage ? query.status : 'active' };
  const compute = async () => {
    const where = {};
    if (filters.status) where.status = filters.status;
    if (filters.minPrice !== undefined || filters.maxPrice !== undefined) {
      where.price = {};
      if (filters.minPrice !== undefined) where.price[Op.gte] = filters.minPrice;
      if (filters.maxPrice !== undefined) where.price[Op.lte] = filters.maxPrice;
    }
    if (filters.inStock) where['$inventory.quantity$'] = { [Op.gt]: 0 };
    const result = await repo.paginate(tenantId, filters, { where, include: [inventoryInclude], subQuery: false });
    return { ...result, rows: result.rows.map((p) => p.toJSON()) };
  };
  if (!tenantId) return compute();
  return productCache(tenantId).wrap(['list', filters], 120, compute);
}

async function get(user, tenantId, id) {
  const product = await repo.findById(tenantId, id, { include: [inventoryInclude] });
  if (product.status !== 'active' && !can(user, 'products:manage')) throw new NotFoundError('Product');
  return product;
}

async function assertImage(organizationId, imageFileId) {
  if (!imageFileId) return;
  const file = await File.findOne({ where: { id: imageFileId, organizationId } });
  if (!file || !file.mimeType.startsWith('image/')) {
    throw new BadRequestError('imageFileId must reference an image uploaded to this organization', {
      errors: [{ field: 'imageFileId', message: 'Invalid image file' }],
    });
  }
}

async function create(actor, tenantId, { initialQuantity = 0, lowStockThreshold = env.LOW_STOCK_THRESHOLD, ...data }) {
  const organizationId = repo.requireTenant(tenantId);
  if (await Product.findOne({ where: { organizationId, sku: data.sku }, paranoid: false })) {
    throw new ConflictError('SKU already exists', { errors: [{ field: 'sku', message: 'SKU already exists' }] });
  }
  await assertImage(organizationId, data.imageFileId);
  const product = await sequelize.transaction(async (transaction) => {
    const created = await Product.create({ ...data, organizationId, createdBy: actor.id }, { transaction });
    await Inventory.create(
      { organizationId, productId: created.id, quantity: initialQuantity, lowStockThreshold },
      { transaction },
    );
    await InventoryMovement.create(
      {
        organizationId,
        productId: created.id,
        change: initialQuantity,
        quantityAfter: initialQuantity,
        reason: 'initial',
        userId: actor.id,
      },
      { transaction },
    );
    await audit.record({
      action: audit.ACTIONS.CREATE,
      entity: 'product',
      entityId: created.id,
      organizationId,
      metadata: { sku: created.sku, name: created.name, price: created.price, initialQuantity },
      transaction,
    });
    events.publish(
      events.EVENTS.PRODUCT_CREATED,
      { id: created.id, sku: created.sku, name: created.name, price: created.price, currency: created.currency },
      { organizationId, transaction },
    );
    transaction.afterCommit(() => productCache(organizationId).invalidate());
    return created;
  });
  return repo.findById(organizationId, product.id, { include: [inventoryInclude] });
}

async function update(tenantId, id, data) {
  const product = await repo.findById(tenantId, id);
  if (data.sku && data.sku !== product.sku) {
    const taken = await Product.findOne({
      where: { organizationId: product.organizationId, sku: data.sku },
      paranoid: false,
    });
    if (taken)
      throw new ConflictError('SKU already exists', { errors: [{ field: 'sku', message: 'SKU already exists' }] });
  }
  await assertImage(product.organizationId, data.imageFileId);
  const before = product.get({ plain: true, clone: true });
  await sequelize.transaction(async (transaction) => {
    await product.update(data, { transaction });
    await audit.record({
      action: audit.ACTIONS.UPDATE,
      entity: 'product',
      entityId: id,
      organizationId: product.organizationId,
      metadata: { changes: audit.diff(before, data) },
      transaction,
    });
    events.publish(
      events.EVENTS.PRODUCT_UPDATED,
      { id, changes: data },
      { organizationId: product.organizationId, transaction },
    );
    transaction.afterCommit(() => productCache(product.organizationId).invalidate());
  });
  return repo.findById(tenantId, id, { include: [inventoryInclude] });
}

async function remove(tenantId, id) {
  const product = await repo.findById(tenantId, id);
  await sequelize.transaction(async (transaction) => {
    await product.update({ status: 'inactive' }, { transaction });
    await product.destroy({ transaction });
    await audit.record({
      action: audit.ACTIONS.DELETE,
      entity: 'product',
      entityId: id,
      organizationId: product.organizationId,
      metadata: { sku: product.sku },
      transaction,
    });
    events.publish(
      events.EVENTS.PRODUCT_DELETED,
      { id, sku: product.sku },
      { organizationId: product.organizationId, transaction },
    );
    transaction.afterCommit(() => productCache(product.organizationId).invalidate());
  });
}

module.exports = { list, get, create, update, remove };
