'use strict';

const request = require('supertest');
const { createApp } = require('../../src/app');
const models = require('../../src/database/models');
const { sequelize } = require('../../src/database/connection');
const redis = require('../../src/services/redis');
const password = require('../../src/services/password');
const mailer = require('../../src/services/mailer');
const seedRbac = require('../../src/database/seeders/01-permissions-and-roles');
const { closeResources } = require('../../src/lifecycle');
const { registerSubscribers } = require('../../src/events/subscribers');

const PASSWORD = 'Password@123';
let app;
let sequence = 0;

function getApp() {
  registerSubscribers();
  app ??= createApp();
  return app;
}

/** Truncates every table, re-seeds permissions/roles and flushes the test Redis database. */
async function resetDatabase() {
  const tables = (await sequelize.getQueryInterface().showAllTables()).filter((t) => t !== 'schema_migrations');
  await sequelize.query('SET FOREIGN_KEY_CHECKS = 0');
  for (const table of tables) await sequelize.query(`TRUNCATE TABLE \`${table}\``);
  await sequelize.query('SET FOREIGN_KEY_CHECKS = 1');
  await seedRbac.up();
  await redis.getClient().flushdb();
}

/** In-memory email transport capturing sent messages. */
function fakeMailer() {
  const sent = [];
  mailer.setTransport({
    sendMail: async (msg) => {
      sent.push(msg);
      return { messageId: `<test-${sent.length}@local>` };
    },
  });
  return sent;
}

const unique = (prefix) => `${prefix}-${Date.now().toString(36)}-${(sequence += 1)}`;

async function createOrganization(overrides = {}) {
  const slug = overrides.slug || unique('org');
  return models.Organization.create({ name: `Org ${slug}`, slug, status: 'active', ...overrides });
}

async function roleBySlug(slug) {
  return models.Role.findOne({ where: { slug, organizationId: null } });
}

/** Creates an active user with the given system role(s) and returns it. */
async function createUser({ organization, role = 'customer', roles, status = 'active', email, ...rest } = {}) {
  const user = await models.User.create({
    organizationId: organization ? organization.id : null,
    firstName: 'Test',
    lastName: role,
    email: email || `${unique(role)}@example.test`,
    passwordHash: await password.hash(PASSWORD),
    status,
    passwordChangedAt: new Date(Date.now() - 5000),
    ...rest,
  });
  for (const slug of roles || [role]) {
    await models.UserRole.create({ userId: user.id, roleId: (await roleBySlug(slug)).id });
  }
  return user;
}

async function login(email, pwd = PASSWORD) {
  const res = await request(getApp()).post('/api/v1/auth/login').send({ email, password: pwd });
  if (res.status !== 200) throw new Error(`Login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data.tokens;
}

/** Creates a user and returns { user, token, tokens, api } where api is an authenticated agent. */
async function actor(options = {}) {
  const user = await createUser(options);
  const tokens = await login(user.email);
  return { user, tokens, token: tokens.accessToken, api: authed(tokens.accessToken, options.headers) };
}

/** Thin wrapper around supertest that always sends the bearer token (and optional headers). */
function authed(token, headers = {}) {
  const agent = request(getApp());
  const wrap = (method) => (url) => {
    let req = agent[method](url).set('Authorization', `Bearer ${token}`);
    for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
    return req;
  };
  return { get: wrap('get'), post: wrap('post'), put: wrap('put'), patch: wrap('patch'), delete: wrap('delete') };
}

async function createProduct(organization, { quantity = 10, price = '10.00', ...rest } = {}) {
  const product = await models.Product.create({
    organizationId: organization.id,
    sku: unique('SKU'),
    name: 'Test product',
    price,
    ...rest,
  });
  await models.Inventory.create({
    organizationId: organization.id,
    productId: product.id,
    quantity,
    lowStockThreshold: 2,
  });
  return product;
}

/** Polls until fn returns a truthy value (for asynchronous background work). */
async function waitFor(fn, { timeout = 10_000, interval = 50 } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, interval));
  }
}

module.exports = {
  PASSWORD,
  request: () => request(getApp()),
  getApp,
  resetDatabase,
  fakeMailer,
  unique,
  createOrganization,
  createUser,
  roleBySlug,
  login,
  actor,
  authed,
  createProduct,
  waitFor,
  closeResources,
  models,
};
