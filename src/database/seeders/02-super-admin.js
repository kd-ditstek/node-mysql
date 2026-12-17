'use strict';

const { User, Role, UserRole } = require('../models');
const password = require('../../services/password');
const env = require('../../config/env');
const logger = require('../../utils/logger');

/**
 * Creates the platform super admin once. In production the credentials must be supplied
 * through SEED_SUPER_ADMIN_EMAIL / SEED_SUPER_ADMIN_PASSWORD.
 */
async function up() {
  const email = process.env.SEED_SUPER_ADMIN_EMAIL || (env.isProduction ? null : 'superadmin@example.com');
  const plain = process.env.SEED_SUPER_ADMIN_PASSWORD || (env.isProduction ? null : 'SuperAdmin@123');
  if (!email || !plain) {
    logger.warn('Skipping super admin seed: SEED_SUPER_ADMIN_EMAIL / SEED_SUPER_ADMIN_PASSWORD not set');
    return;
  }

  const existing = await User.findOne({ where: { email: email.toLowerCase() }, paranoid: false });
  if (existing) return;

  const role = await Role.findOne({ where: { slug: 'super_admin', organizationId: null } });
  const user = await User.create({
    organizationId: null,
    firstName: 'Super',
    lastName: 'Admin',
    email,
    passwordHash: await password.hash(plain),
    status: 'active',
    emailVerifiedAt: new Date(),
    passwordChangedAt: new Date(),
  });
  await UserRole.create({ userId: user.id, roleId: role.id });
  logger.info({ email }, 'Super admin created');
}

module.exports = { up };
