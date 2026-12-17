'use strict';

const crypto = require('node:crypto');
const { Op, UniqueConstraintError } = require('sequelize');
const { Order, OrderItem, Product, User } = require('../../database/models');
const { withTransaction } = require('../../database/transaction');
const { TenantRepository } = require('../../repositories/tenant.repository');
const inventory = require('../inventory/inventory.service');
const audit = require('../audit-logs/audit.service');
const events = require('../../events/event-bus');
const { can } = require('../../middlewares/authorize');
const { ordersCreated } = require('../../services/metrics');
const { sha256 } = require('../../utils/crypto');
const {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} = require('../../utils/errors');

const repo = new TenantRepository(Order, {
  entityName: 'Order',
  searchFields: ['orderNumber'],
  sortable: ['createdAt', 'total', 'status', 'orderNumber'],
});

const itemsInclude = { model: OrderItem, as: 'items', attributes: { exclude: ['orderId'] } };
const customerInclude = {
  model: User,
  as: 'customer',
  attributes: ['id', 'email', 'firstName', 'lastName'],
  paranoid: false,
};

/** Allowed manual status transitions (cancellation has its own endpoint). */
const TRANSITIONS = {
  pending: ['confirmed'],
  confirmed: ['shipped'],
  shipped: ['completed'],
  completed: [],
  cancelled: [],
};

const toCents = (decimal) => Math.round(Number(decimal) * 100);
const fromCents = (cents) => (cents / 100).toFixed(2);

function orderNumber() {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `ORD-${date}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

/** Customers (orders:read_own) only see their own orders; staff with orders:read see all. */
function visibilityWhere(user) {
  return can(user, 'orders:read') ? {} : { customerId: user.id };
}

async function get(user, tenantId, id) {
  return repo.findById(tenantId, id, { where: visibilityWhere(user), include: [itemsInclude, customerInclude] });
}

async function list(user, tenantId, query) {
  const where = { ...visibilityWhere(user) };
  if (query.status) where.status = query.status;
  if (query.customerId && can(user, 'orders:read')) where.customerId = query.customerId;
  if (query.from || query.to) {
    where.createdAt = {};
    if (query.from) where.createdAt[Op.gte] = new Date(query.from);
    if (query.to) where.createdAt[Op.lte] = new Date(query.to.length === 10 ? `${query.to}T23:59:59.999Z` : query.to);
  }
  return repo.paginate(tenantId, query, { where, include: [customerInclude] });
}

/** Merges duplicate product lines and returns a canonical, order-independent representation. */
function normalizeItems(items) {
  const merged = new Map();
  for (const { productId, quantity } of items) merged.set(productId, (merged.get(productId) || 0) + quantity);
  return [...merged.entries()].sort(([a], [b]) => a - b).map(([productId, quantity]) => ({ productId, quantity }));
}

async function findByIdempotencyKey(organizationId, customerId, key) {
  return Order.scope(null).findOne({ where: { organizationId, customerId, idempotencyKey: key } });
}

async function replay(existing, requestHash, user, organizationId) {
  if (existing.requestHash !== requestHash) {
    throw new ConflictError('Idempotency-Key has already been used with a different request payload', {
      code: 'IDEMPOTENCY_KEY_REUSED',
    });
  }
  return { order: await get(user, organizationId, existing.id), replayed: true };
}

/**
 * Places an order.
 *
 * Guarantees:
 *  - Idempotency: the same Idempotency-Key + payload returns the original order instead of
 *    creating a duplicate (enforced by a unique index, so it also holds under concurrency).
 *  - Atomicity: order, items, stock decrements, stock movements and the audit entry are written
 *    in one transaction; any failure rolls everything back.
 *  - Concurrency safety: inventory rows are locked (SELECT ... FOR UPDATE, ascending product id)
 *    so concurrent orders can never oversell; deadlocks are retried automatically.
 *  - Side effects (confirmation email, webhooks) happen only after commit, via domain events.
 */
async function create(user, tenantId, { items, notes, customerId: requestedCustomerId }, idempotencyKey) {
  const organizationId = repo.requireTenant(tenantId);

  let customerId = user.id;
  if (requestedCustomerId && requestedCustomerId !== user.id) {
    if (!can(user, 'orders:manage')) throw new ForbiddenError('You can only place orders for yourself');
    const customer = await User.findOne({ where: { id: requestedCustomerId, organizationId, status: 'active' } });
    if (!customer) throw new NotFoundError('Customer');
    customerId = customer.id;
  }

  const lines = normalizeItems(items);
  const requestHash = sha256(JSON.stringify({ customerId, lines, notes: notes ?? null }));

  const existing = await findByIdempotencyKey(organizationId, customerId, idempotencyKey);
  if (existing) return replay(existing, requestHash, user, organizationId);

  let orderId;
  try {
    orderId = await withTransaction(async (transaction) => {
      const productIds = lines.map((l) => l.productId);
      const products = await Product.findAll({
        where: { id: { [Op.in]: productIds }, organizationId, status: 'active' },
        transaction,
      });
      const byId = new Map(products.map((p) => [p.id, p]));
      const missing = lines.filter((l) => !byId.has(l.productId));
      if (missing.length) {
        throw new ValidationError(
          missing.map((l) => ({
            field: `items[productId=${l.productId}]`,
            message: 'Product does not exist or is not available',
          })),
          'Some products are not available',
        );
      }

      const stock = await inventory.lockForProducts(organizationId, productIds, transaction);
      const shortages = lines
        .filter((l) => (stock.get(l.productId)?.quantity ?? 0) < l.quantity)
        .map((l) => ({
          field: `items[productId=${l.productId}]`,
          message: `Insufficient stock: requested ${l.quantity}, available ${stock.get(l.productId)?.quantity ?? 0}`,
        }));
      if (shortages.length)
        throw new ConflictError('Insufficient stock for one or more items', {
          code: 'INSUFFICIENT_STOCK',
          errors: shortages,
        });

      const currencies = new Set(products.map((p) => p.currency));
      if (currencies.size > 1) throw new BadRequestError('All items of an order must use the same currency');

      let subtotalCents = 0;
      const itemRows = lines.map((l) => {
        const p = byId.get(l.productId);
        const lineCents = toCents(p.price) * l.quantity;
        subtotalCents += lineCents;
        return {
          productId: p.id,
          sku: p.sku,
          name: p.name,
          unitPrice: p.price,
          quantity: l.quantity,
          lineTotal: fromCents(lineCents),
        };
      });

      const order = await Order.create(
        {
          organizationId,
          customerId,
          orderNumber: orderNumber(),
          status: 'confirmed',
          currency: [...currencies][0],
          subtotal: fromCents(subtotalCents),
          total: fromCents(subtotalCents),
          notes,
          idempotencyKey,
          requestHash,
        },
        { transaction },
      );
      await OrderItem.bulkCreate(
        itemRows.map((i) => ({ ...i, orderId: order.id })),
        { transaction },
      );

      for (const line of lines) {
        await inventory.applyChange(
          stock.get(line.productId),
          -line.quantity,
          {
            reason: 'order',
            referenceType: 'order',
            referenceId: order.id,
            userId: user.id,
            product: byId.get(line.productId),
          },
          transaction,
        );
      }

      await audit.record({
        action: audit.ACTIONS.CREATE,
        entity: 'order',
        entityId: order.id,
        organizationId,
        metadata: { orderNumber: order.orderNumber, total: order.total, items: lines, customerId },
        transaction,
      });

      events.publish(
        events.EVENTS.ORDER_CREATED,
        {
          id: order.id,
          orderNumber: order.orderNumber,
          customerId,
          status: order.status,
          currency: order.currency,
          total: order.total,
          items: itemRows.map(({ productId, sku, quantity, unitPrice, lineTotal }) => ({
            productId,
            sku,
            quantity,
            unitPrice,
            lineTotal,
          })),
        },
        { organizationId, transaction },
      );
      return order.id;
    });
  } catch (err) {
    // Two concurrent requests with the same key: the loser hits the unique index and replays.
    if (
      err instanceof UniqueConstraintError &&
      err.fields &&
      Object.keys(err.fields).some((f) => /idempotency/.test(f))
    ) {
      const winner = await findByIdempotencyKey(organizationId, customerId, idempotencyKey);
      if (winner) return replay(winner, requestHash, user, organizationId);
    }
    throw err;
  }

  ordersCreated.inc();
  return { order: await get(user, organizationId, orderId), replayed: false };
}

async function updateStatus(user, tenantId, id, status) {
  const order = await repo.findById(tenantId, id);
  if (!TRANSITIONS[order.status].includes(status)) {
    throw new BadRequestError(`Cannot change order status from ${order.status} to ${status}`, {
      code: 'INVALID_STATUS_TRANSITION',
    });
  }
  const previous = order.status;
  await withTransaction(async (transaction) => {
    await order.update({ status }, { transaction });
    await audit.record({
      action: audit.ACTIONS.STATUS_CHANGE,
      entity: 'order',
      entityId: id,
      organizationId: order.organizationId,
      metadata: { from: previous, to: status },
      transaction,
    });
    events.publish(
      events.EVENTS.ORDER_STATUS_CHANGED,
      { id, orderNumber: order.orderNumber, customerId: order.customerId, from: previous, to: status },
      { organizationId: order.organizationId, transaction },
    );
  });
  return get(user, tenantId, id);
}

/** Cancels an order and returns its items to stock atomically. */
async function cancel(user, tenantId, id, reason) {
  const order = await repo.findById(tenantId, id, { where: visibilityWhere(user) });
  const isStaff = can(user, 'orders:manage');
  const cancellable = isStaff ? ['pending', 'confirmed', 'shipped'] : ['pending', 'confirmed'];
  if (!cancellable.includes(order.status)) {
    throw new BadRequestError(`Order in status ${order.status} cannot be cancelled`, {
      code: 'INVALID_STATUS_TRANSITION',
    });
  }

  await withTransaction(async (transaction) => {
    // Re-read with a lock so two concurrent cancellations cannot both restock.
    const locked = await Order.findByPk(id, { lock: transaction.LOCK.UPDATE, transaction });
    if (locked.status === 'cancelled') throw new ConflictError('Order is already cancelled');
    const items = await OrderItem.findAll({ where: { orderId: id }, transaction });
    const stock = await inventory.lockForProducts(
      order.organizationId,
      items.map((i) => i.productId).sort((a, b) => a - b),
      transaction,
    );
    for (const item of items) {
      const inv = stock.get(item.productId);
      if (inv) {
        await inventory.applyChange(
          inv,
          item.quantity,
          { reason: 'order_cancelled', referenceType: 'order', referenceId: id, userId: user.id },
          transaction,
        );
      }
    }
    await locked.update({ status: 'cancelled', cancelledAt: new Date() }, { transaction });
    await audit.record({
      action: audit.ACTIONS.ORDER_CANCEL,
      entity: 'order',
      entityId: id,
      organizationId: order.organizationId,
      metadata: { from: order.status, reason },
      transaction,
    });
    events.publish(
      events.EVENTS.ORDER_CANCELLED,
      { id, orderNumber: order.orderNumber, customerId: order.customerId, reason: reason ?? null },
      { organizationId: order.organizationId, transaction },
    );
  });
  return get(user, tenantId, id);
}

module.exports = { list, get, create, updateStatus, cancel, TRANSITIONS };
