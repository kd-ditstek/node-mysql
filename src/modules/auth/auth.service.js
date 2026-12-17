'use strict';

const { Op } = require('sequelize');
const env = require('../../config/env');
const { sequelize, User, Organization, Role, UserRole, RefreshToken } = require('../../database/models');
const password = require('../../services/password');
const tokens = require('./token.service');
const authContext = require('./auth-context.service');
const audit = require('../audit-logs/audit.service');
const notifications = require('../notifications/notification.service');
const events = require('../../events/event-bus');
const {
  AppError,
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} = require('../../utils/errors');

const INVALID_CREDENTIALS = 'Invalid email or password';
const MINUTE = 60 * 1000;

/** Public profile returned by login/me. */
async function profile(userId) {
  const principal = await authContext.buildPrincipal(userId);
  const user = await User.findByPk(userId, {
    include: [{ model: Organization, as: 'organization', attributes: ['id', 'name', 'slug'] }],
  });
  return { ...user.toJSON(), roles: principal.roles, permissions: principal.permissions };
}

/** Ensures a user may (still) obtain tokens. Used by login and refresh. */
async function assertCanAuthenticate(user, transaction) {
  if (user.status === 'pending') {
    throw new ForbiddenError('Account has not been activated yet', { code: 'ACCOUNT_NOT_ACTIVATED' });
  }
  if (user.status !== 'active') throw new ForbiddenError('Account is deactivated', { code: 'ACCOUNT_DISABLED' });
  if (user.organizationId) {
    const org = await Organization.findByPk(user.organizationId, { attributes: ['status'], transaction });
    if (!org || org.status !== 'active') {
      throw new ForbiddenError('Organization is deactivated', { code: 'ORGANIZATION_DISABLED' });
    }
  }
}

async function register(
  { firstName, lastName, email, password: plain, organizationSlug },
  meta = {},
  { requireActivation = env.AUTH_REQUIRE_ACTIVATION } = {},
) {
  const org = await Organization.findOne({ where: { slug: organizationSlug, status: 'active' } });
  if (!org) throw new NotFoundError('Organization');
  if (await User.findOne({ where: { email }, paranoid: false })) {
    throw new ConflictError('Email is already registered', {
      errors: [{ field: 'email', message: 'Email is already registered' }],
    });
  }
  const customerRole = await Role.findOne({ where: { slug: 'customer', organizationId: null } });
  const passwordHash = await password.hash(plain);

  return sequelize.transaction(async (transaction) => {
    const user = await User.create(
      {
        organizationId: org.id,
        firstName,
        lastName,
        email,
        passwordHash,
        status: requireActivation ? 'pending' : 'active',
        emailVerifiedAt: requireActivation ? null : new Date(),
        passwordChangedAt: new Date(),
      },
      { transaction },
    );
    await UserRole.create({ userId: user.id, roleId: customerRole.id }, { transaction });
    await audit.record({
      action: audit.ACTIONS.REGISTER,
      entity: 'user',
      entityId: user.id,
      userId: user.id,
      organizationId: org.id,
      metadata: { email, ip: meta.ip },
      transaction,
    });

    if (requireActivation) {
      const raw = await tokens.createUserToken(
        user.id,
        'activation',
        env.ACTIVATION_TTL_HOURS * 60 * MINUTE,
        transaction,
      );
      await notifications.notify({
        userId: user.id,
        organizationId: org.id,
        template: 'account_activation',
        channels: ['email'],
        data: {
          firstName,
          activationUrl: `${env.FRONTEND_URL}/activate?token=${encodeURIComponent(raw)}`,
          token: raw,
          expiresInHours: env.ACTIVATION_TTL_HOURS,
        },
        transaction,
      });
    }
    events.publish(
      events.EVENTS.USER_REGISTERED,
      { id: user.id, email: user.email, firstName, lastName },
      { organizationId: org.id, transaction },
    );
    return { user: user.toJSON(), activationRequired: requireActivation };
  });
}

async function activate(rawToken) {
  return sequelize.transaction(async (transaction) => {
    const token = await tokens.consumeUserToken(rawToken, 'activation', transaction);
    if (!token) throw new BadRequestError('Activation link is invalid or has expired', { code: 'INVALID_TOKEN' });
    const user = await User.findByPk(token.userId, { transaction });
    if (user.status === 'pending') {
      await user.update({ status: 'active', emailVerifiedAt: new Date() }, { transaction });
    }
    await audit.record({
      action: audit.ACTIONS.ACTIVATE,
      entity: 'user',
      entityId: user.id,
      userId: user.id,
      organizationId: user.organizationId,
      transaction,
    });
    transaction.afterCommit(() => authContext.invalidateUser(user.id));
    return user.toJSON();
  });
}

async function resendActivation(email) {
  const user = await User.findOne({ where: { email, status: 'pending' } });
  if (!user) return; // do not reveal whether the account exists
  await sequelize.transaction(async (transaction) => {
    const raw = await tokens.createUserToken(
      user.id,
      'activation',
      env.ACTIVATION_TTL_HOURS * 60 * MINUTE,
      transaction,
    );
    await notifications.notify({
      userId: user.id,
      organizationId: user.organizationId,
      template: 'account_activation',
      channels: ['email'],
      data: {
        firstName: user.firstName,
        activationUrl: `${env.FRONTEND_URL}/activate?token=${encodeURIComponent(raw)}`,
        token: raw,
        expiresInHours: env.ACTIVATION_TTL_HOURS,
      },
      transaction,
    });
  });
}

async function login({ email, password: plain }, meta = {}) {
  const user = await User.scope('withPassword').findOne({ where: { email } });

  if (!user) {
    await password.verifyDummy(plain);
    await audit.record({
      action: audit.ACTIONS.LOGIN_FAILED,
      entity: 'user',
      userId: null,
      metadata: { email, reason: 'unknown_email' },
    });
    throw new UnauthorizedError(INVALID_CREDENTIALS, { code: 'INVALID_CREDENTIALS' });
  }

  if (user.lockedUntil && user.lockedUntil > new Date()) {
    await password.verifyDummy(plain);
    throw new AppError('Account is temporarily locked due to too many failed login attempts', {
      statusCode: 423,
      code: 'ACCOUNT_LOCKED',
    });
  }

  if (!(await password.verify(user.passwordHash, plain))) {
    await registerFailedAttempt(user);
    throw new UnauthorizedError(INVALID_CREDENTIALS, { code: 'INVALID_CREDENTIALS' });
  }

  await assertCanAuthenticate(user);

  const result = await sequelize.transaction(async (transaction) => {
    await user.update({ failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() }, { transaction });
    const issued = await tokens.issueTokens(user, { ip: meta.ip, userAgent: meta.userAgent, transaction });
    await audit.record({
      action: audit.ACTIONS.LOGIN,
      entity: 'user',
      entityId: user.id,
      userId: user.id,
      organizationId: user.organizationId,
      metadata: { sessionId: issued.record.familyId },
      transaction,
    });
    return issued.tokens;
  });

  return { tokens: result, user: await profile(user.id) };
}

async function registerFailedAttempt(user) {
  await User.increment('failedLoginAttempts', { by: 1, where: { id: user.id } });
  await user.reload({ attributes: ['id', 'failedLoginAttempts', 'organizationId'] });
  const locked = user.failedLoginAttempts >= env.AUTH_MAX_LOGIN_ATTEMPTS;
  if (locked) {
    await User.update(
      { failedLoginAttempts: 0, lockedUntil: new Date(Date.now() + env.AUTH_LOCK_MINUTES * MINUTE) },
      { where: { id: user.id } },
    );
  }
  await audit.record({
    action: locked ? audit.ACTIONS.ACCOUNT_LOCKED : audit.ACTIONS.LOGIN_FAILED,
    entity: 'user',
    entityId: user.id,
    userId: user.id,
    organizationId: user.organizationId,
    metadata: { reason: 'invalid_password', attempts: user.failedLoginAttempts },
  });
}

async function refresh(rawToken, meta = {}) {
  const { tokens: issued } = await tokens.rotate(rawToken, {
    ...meta,
    loadActiveUser: async (userId, transaction) => {
      const user = await User.findByPk(userId, { transaction });
      if (!user) throw new UnauthorizedError('Invalid refresh token', { code: 'INVALID_REFRESH_TOKEN' });
      await assertCanAuthenticate(user, transaction);
      return user;
    },
  });
  return issued;
}

/**
 * Logs out the current session (or the session owning the given refresh token),
 * or every session of the user when allSessions is true.
 */
async function logout(principal, { refreshToken, allSessions = false } = {}) {
  if (allSessions) {
    await tokens.revokeAllForUser(principal.id, 'logout_all');
  } else {
    let familyId = principal.sessionId;
    if (refreshToken) {
      const record = await tokens.findRefreshToken(refreshToken);
      if (record && record.userId === principal.id) familyId = record.familyId;
    }
    if (familyId) await tokens.revokeFamilies([familyId], 'logout');
  }
  await audit.record({
    action: audit.ACTIONS.LOGOUT,
    entity: 'user',
    entityId: principal.id,
    metadata: { allSessions },
  });
}

async function forgotPassword(email) {
  const user = await User.findOne({ where: { email, status: { [Op.in]: ['active', 'pending'] } } });
  if (!user) return; // generic response either way: no user enumeration
  await sequelize.transaction(async (transaction) => {
    const raw = await tokens.createUserToken(
      user.id,
      'password_reset',
      env.PASSWORD_RESET_TTL_MINUTES * MINUTE,
      transaction,
    );
    await notifications.notify({
      userId: user.id,
      organizationId: user.organizationId,
      template: 'password_reset',
      channels: ['email'],
      data: {
        firstName: user.firstName,
        resetUrl: `${env.FRONTEND_URL}/reset-password?token=${encodeURIComponent(raw)}`,
        token: raw,
        expiresInMinutes: env.PASSWORD_RESET_TTL_MINUTES,
      },
      transaction,
    });
    await audit.record({
      action: audit.ACTIONS.PASSWORD_RESET_REQUEST,
      entity: 'user',
      entityId: user.id,
      userId: user.id,
      organizationId: user.organizationId,
      transaction,
    });
  });
}

async function setPassword(user, plain, transaction) {
  await User.update(
    {
      passwordHash: await password.hash(plain),
      passwordChangedAt: new Date(),
      failedLoginAttempts: 0,
      lockedUntil: null,
    },
    { where: { id: user.id }, transaction },
  );
  transaction.afterCommit(() => authContext.invalidateUser(user.id));
}

async function resetPassword({ token, password: plain }) {
  await sequelize.transaction(async (transaction) => {
    const record = await tokens.consumeUserToken(token, 'password_reset', transaction);
    if (!record) throw new BadRequestError('Reset link is invalid or has expired', { code: 'INVALID_TOKEN' });
    const user = await User.findByPk(record.userId, { transaction });
    await setPassword(user, plain, transaction);
    await tokens.revokeAllForUser(user.id, 'password_reset', { transaction });
    await audit.record({
      action: audit.ACTIONS.PASSWORD_RESET,
      entity: 'user',
      entityId: user.id,
      userId: user.id,
      organizationId: user.organizationId,
      transaction,
    });
    await notifications.notify({
      userId: user.id,
      organizationId: user.organizationId,
      template: 'password_changed',
      channels: ['email'],
      data: { firstName: user.firstName },
      transaction,
    });
  });
}

/** Changes the password, revokes every session, and returns fresh tokens for the caller. */
async function changePassword(principal, { currentPassword, newPassword }, meta = {}) {
  const user = await User.scope('withPassword').findByPk(principal.id);
  if (!(await password.verify(user.passwordHash, currentPassword))) {
    throw new BadRequestError('Current password is incorrect', {
      code: 'INVALID_CURRENT_PASSWORD',
      errors: [{ field: 'currentPassword', message: 'Current password is incorrect' }],
    });
  }
  if (await password.verify(user.passwordHash, newPassword)) {
    throw new BadRequestError('New password must be different from the current password', {
      errors: [{ field: 'newPassword', message: 'Must differ from the current password' }],
    });
  }
  return sequelize.transaction(async (transaction) => {
    await setPassword(user, newPassword, transaction);
    await tokens.revokeAllForUser(user.id, 'password_change', { transaction });
    await audit.record({ action: audit.ACTIONS.PASSWORD_CHANGE, entity: 'user', entityId: user.id, transaction });
    await notifications.notify({
      userId: user.id,
      organizationId: user.organizationId,
      template: 'password_changed',
      channels: ['email'],
      data: { firstName: user.firstName },
      transaction,
    });
    const fresh = await User.findByPk(user.id, { transaction });
    const { tokens: issued } = await tokens.issueTokens(fresh, { ip: meta.ip, userAgent: meta.userAgent, transaction });
    return issued;
  });
}

async function listSessions(principal) {
  const rows = await RefreshToken.findAll({
    where: { userId: principal.id, revokedAt: null, expiresAt: { [Op.gt]: new Date() } },
    order: [['createdAt', 'DESC']],
  });
  return rows.map((t) => ({
    id: t.familyId,
    ipAddress: t.ipAddress,
    userAgent: t.userAgent,
    lastRefreshedAt: t.createdAt,
    expiresAt: t.expiresAt,
    current: t.familyId === principal.sessionId,
  }));
}

async function revokeSession(principal, familyId) {
  const exists = await RefreshToken.findOne({ where: { userId: principal.id, familyId } });
  if (!exists) throw new NotFoundError('Session');
  await tokens.revokeFamilies([familyId], 'session_revoked');
  await audit.record({
    action: audit.ACTIONS.LOGOUT,
    entity: 'user',
    entityId: principal.id,
    metadata: { sessionId: familyId },
  });
}

module.exports = {
  register,
  activate,
  resendActivation,
  login,
  refresh,
  logout,
  forgotPassword,
  resetPassword,
  changePassword,
  listSessions,
  revokeSession,
  profile,
};
