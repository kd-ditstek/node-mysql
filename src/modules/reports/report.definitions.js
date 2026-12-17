'use strict';

const { QueryTypes } = require('sequelize');
const { sequelize } = require('../../database/models');

/**
 * Report catalogue. Each report declares its columns (used by every export format) and a
 * `run` function returning plain rows. All SQL uses bound replacements: user input is never
 * concatenated into queries.
 */

const MAX_EXPORT_ROWS = 50_000;

function dateBounds(filters) {
  const to = filters.to ? new Date(filters.to.length === 10 ? `${filters.to}T23:59:59.999Z` : filters.to) : new Date();
  const from = filters.from ? new Date(filters.from) : new Date(to.getTime() - 30 * 24 * 3600 * 1000);
  return { from, to };
}

const money = (v) => Number(v ?? 0).toFixed(2);

const REPORTS = {
  sales: {
    name: 'Sales summary',
    columns: [
      { key: 'period', header: 'Period' },
      { key: 'orders', header: 'Orders' },
      { key: 'unitsSold', header: 'Units sold' },
      { key: 'revenue', header: 'Revenue' },
      { key: 'averageOrderValue', header: 'Avg. order value' },
    ],
    async run(organizationId, filters) {
      const { from, to } = dateBounds(filters);
      const format = filters.groupBy === 'month' ? '%Y-%m' : '%Y-%m-%d';
      const rows = await sequelize.query(
        `SELECT DATE_FORMAT(o.created_at, :format) AS period,
                COUNT(DISTINCT o.id)                AS orders,
                COALESCE(SUM(oi.quantity), 0)       AS unitsSold,
                COALESCE(SUM(oi.line_total), 0)     AS revenue
           FROM orders o
           JOIN order_items oi ON oi.order_id = o.id
          WHERE o.organization_id = :organizationId
            AND o.status <> 'cancelled'
            AND o.created_at BETWEEN :from AND :to
          GROUP BY period
          ORDER BY period`,
        { replacements: { organizationId, format, from, to }, type: QueryTypes.SELECT },
      );
      const data = rows.map((r) => ({
        period: r.period,
        orders: Number(r.orders),
        unitsSold: Number(r.unitsSold),
        revenue: money(r.revenue),
        averageOrderValue: money(Number(r.revenue) / Math.max(Number(r.orders), 1)),
      }));
      const totals = data.reduce(
        (acc, r) => ({
          orders: acc.orders + r.orders,
          unitsSold: acc.unitsSold + r.unitsSold,
          revenue: acc.revenue + Number(r.revenue),
        }),
        { orders: 0, unitsSold: 0, revenue: 0 },
      );
      return {
        rows: data,
        summary: {
          ...totals,
          revenue: money(totals.revenue),
          from: from.toISOString(),
          to: to.toISOString(),
          groupBy: filters.groupBy || 'day',
        },
      };
    },
  },

  orders: {
    name: 'Orders',
    columns: [
      { key: 'orderNumber', header: 'Order #' },
      { key: 'createdAt', header: 'Date' },
      { key: 'customerEmail', header: 'Customer' },
      { key: 'status', header: 'Status' },
      { key: 'items', header: 'Units' },
      { key: 'total', header: 'Total' },
      { key: 'currency', header: 'Currency' },
    ],
    async run(organizationId, filters, { page, limit } = {}) {
      const { from, to } = dateBounds(filters);
      const conditions = ['o.organization_id = :organizationId', 'o.created_at BETWEEN :from AND :to'];
      const replacements = { organizationId, from, to };
      if (filters.status) {
        conditions.push('o.status = :status');
        replacements.status = filters.status;
      }
      if (filters.customerId) {
        conditions.push('o.customer_id = :customerId');
        replacements.customerId = filters.customerId;
      }
      if (filters.minTotal !== undefined) {
        conditions.push('o.total >= :minTotal');
        replacements.minTotal = filters.minTotal;
      }
      if (filters.maxTotal !== undefined) {
        conditions.push('o.total <= :maxTotal');
        replacements.maxTotal = filters.maxTotal;
      }
      const where = conditions.join(' AND ');
      const [{ total }] = await sequelize.query(`SELECT COUNT(*) AS total FROM orders o WHERE ${where}`, {
        replacements,
        type: QueryTypes.SELECT,
      });
      const pageSize = limit ?? MAX_EXPORT_ROWS;
      const offset = page ? (page - 1) * pageSize : 0;
      const rows = await sequelize.query(
        `SELECT o.order_number AS orderNumber, o.created_at AS createdAt, u.email AS customerEmail, o.status,
                (SELECT COALESCE(SUM(oi.quantity), 0) FROM order_items oi WHERE oi.order_id = o.id) AS items,
                o.total, o.currency
           FROM orders o
           JOIN users u ON u.id = o.customer_id
          WHERE ${where}
          ORDER BY o.created_at DESC
          LIMIT :limit OFFSET :offset`,
        { replacements: { ...replacements, limit: pageSize, offset }, type: QueryTypes.SELECT },
      );
      return {
        rows: rows.map((r) => ({
          ...r,
          items: Number(r.items),
          total: money(r.total),
          createdAt: new Date(r.createdAt).toISOString(),
        })),
        total: Number(total),
        summary: { from: from.toISOString(), to: to.toISOString() },
      };
    },
  },

  inventory: {
    name: 'Inventory valuation',
    columns: [
      { key: 'sku', header: 'SKU' },
      { key: 'name', header: 'Product' },
      { key: 'status', header: 'Status' },
      { key: 'quantity', header: 'On hand' },
      { key: 'lowStockThreshold', header: 'Threshold' },
      { key: 'lowStock', header: 'Low stock' },
      { key: 'price', header: 'Unit price' },
      { key: 'stockValue', header: 'Stock value' },
    ],
    async run(organizationId, filters) {
      const rows = await sequelize.query(
        `SELECT p.sku, p.name, p.status, i.quantity, i.low_stock_threshold AS lowStockThreshold,
                (i.quantity <= i.low_stock_threshold) AS lowStock, p.price, (i.quantity * p.price) AS stockValue
           FROM products p
           JOIN inventory i ON i.product_id = p.id
          WHERE p.organization_id = :organizationId
            AND p.deleted_at IS NULL
            ${filters.lowStockOnly ? 'AND i.quantity <= i.low_stock_threshold' : ''}
          ORDER BY p.sku`,
        { replacements: { organizationId }, type: QueryTypes.SELECT },
      );
      const data = rows.map((r) => ({
        ...r,
        lowStock: Number(r.lowStock) ? 'yes' : 'no',
        price: money(r.price),
        stockValue: money(r.stockValue),
      }));
      return {
        rows: data,
        summary: {
          products: data.length,
          lowStock: data.filter((r) => r.lowStock === 'yes').length,
          totalStockValue: money(data.reduce((s, r) => s + Number(r.stockValue), 0)),
        },
      };
    },
  },
};

module.exports = { REPORTS, MAX_EXPORT_ROWS };
