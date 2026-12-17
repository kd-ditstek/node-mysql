'use strict';

const {
  sequelize,
  Organization,
  User,
  Role,
  UserRole,
  Product,
  Inventory,
  InventoryMovement,
  Category,
  Post,
} = require('../models');
const password = require('../../services/password');
const env = require('../../config/env');
const logger = require('../../utils/logger');

/** Password shared by every demo account. Documented in README; never used outside development. */
const DEMO_PASSWORD = 'Password@123';

const ORGS = [
  {
    name: 'Acme Retail',
    slug: 'acme',
    email: 'contact@acme.test',
    users: [
      ['Alice', 'Admin', 'admin@acme.test', 'admin'],
      ['Mark', 'Manager', 'manager@acme.test', 'manager'],
      ['Eve', 'Employee', 'employee@acme.test', 'employee'],
      ['Carl', 'Customer', 'customer@acme.test', 'customer'],
    ],
    products: [
      ['ACME-LAP-001', 'Ultrabook 14"', 'Lightweight 14 inch laptop', '1199.00', 25],
      ['ACME-MON-002', '4K Monitor 27"', 'IPS 4K display', '349.99', 40],
      ['ACME-KEY-003', 'Mechanical Keyboard', 'Hot-swappable switches', '89.50', 120],
      ['ACME-MOU-004', 'Wireless Mouse', 'Ergonomic wireless mouse', '39.90', 3],
      ['ACME-DOC-005', 'USB-C Dock', '11-in-1 docking station', '159.00', 0],
    ],
  },
  {
    name: 'Globex Corporation',
    slug: 'globex',
    email: 'contact@globex.test',
    users: [
      ['Gina', 'Admin', 'admin@globex.test', 'admin'],
      ['Gary', 'Customer', 'customer@globex.test', 'customer'],
    ],
    products: [['GLX-WID-001', 'Globex Widget', 'The original widget', '9.99', 500]],
  },
];

async function up() {
  if (env.isProduction && process.env.SEED_DEMO_DATA !== 'true') {
    logger.info('Skipping demo data in production (set SEED_DEMO_DATA=true to force)');
    return;
  }

  const roles = Object.fromEntries((await Role.findAll({ where: { organizationId: null } })).map((r) => [r.slug, r]));
  const passwordHash = await password.hash(DEMO_PASSWORD);

  for (const def of ORGS) {
    await sequelize.transaction(async (transaction) => {
      const [org] = await Organization.findOrCreate({
        where: { slug: def.slug },
        defaults: { name: def.name, slug: def.slug, email: def.email },
        transaction,
      });

      for (const [firstName, lastName, email, role] of def.users) {
        const [user, created] = await User.findOrCreate({
          where: { email },
          defaults: {
            organizationId: org.id,
            firstName,
            lastName,
            email,
            passwordHash,
            status: 'active',
            emailVerifiedAt: new Date(),
            passwordChangedAt: new Date(),
          },
          transaction,
        });
        if (created) await UserRole.create({ userId: user.id, roleId: roles[role].id }, { transaction });
      }

      for (const [sku, name, description, price, qty] of def.products) {
        const [product, created] = await Product.findOrCreate({
          where: { organizationId: org.id, sku },
          defaults: { organizationId: org.id, sku, name, description, price },
          transaction,
        });
        if (created) {
          await Inventory.create(
            {
              organizationId: org.id,
              productId: product.id,
              quantity: qty,
              lowStockThreshold: env.LOW_STOCK_THRESHOLD,
            },
            { transaction },
          );
          await InventoryMovement.create(
            {
              organizationId: org.id,
              productId: product.id,
              change: qty,
              quantityAfter: qty,
              reason: 'initial',
              note: 'Demo seed',
            },
            { transaction },
          );
        }
      }

      const [category] = await Category.findOrCreate({
        where: { organizationId: org.id, title: 'Announcements' },
        defaults: { organizationId: org.id, title: 'Announcements' },
        transaction,
      });
      await Post.findOrCreate({
        where: { organizationId: org.id, title: `Welcome to ${def.name}` },
        defaults: {
          organizationId: org.id,
          categoryId: category.id,
          title: `Welcome to ${def.name}`,
          description: 'This post was created by the demo seeder.',
        },
        transaction,
      });
    });
  }
  logger.info('Demo data seeded (password for all demo users: %s)', DEMO_PASSWORD);
}

module.exports = { up, DEMO_PASSWORD };
