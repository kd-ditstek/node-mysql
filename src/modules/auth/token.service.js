'use strict';

const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const { Op } = require('sequelize');
const env = require('../../config/env');
const { RefreshToken, UserToken, sequelize } = require('../../database/models');
const { randomToken, sha256 } = require('../../utils/crypto');
const { UnauthorizedError } = require('../../utils/errors');
const sessions = require('./session-revocation');
const audit = require('../audit-logs/audit.service');
const logger = require('../../utils/logger');

const DAY_MS = 24 * 60 * 60 * 1000;

function signAccessToken(user, sessionId) {
  return jwt.sign({ typ: 'access', org: user.organizationId ?? null, sid: sessionId }, env.JWT_ACCESS_SECRET, {
    subject: String(user.id),
    expiresIn: env.JWT_ACCESS_EXPIRES_IN,
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
    algorithm: 'HS256',
    jwtid: crypto.randomUUID(),
  });
}

/**
 * Issues an access token and a new refresh token. The refresh token is returned once in plain
 * text and stored only as a SHA-256 hash. `familyId` groups all rotations of one login session.
 */
async function issueTokens(user, { familyId = crypto.randomUUID(), ip, userAgent, transaction } = {}) {
  const refreshToken = randomToken(48);
  const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * DAY_MS);
  const record = await RefreshToken.create(
    {
      userId: user.id,
      tokenHash: sha256(refreshToken),
      familyId,
      expiresAt,
      ipAddress: ip?.slice(0, 45),
      userAgent: userAgent?.slice(0, 255),
    },
    { transaction },
  );
  const accessToken = signAccessToken(user, familyId);
  const { exp, iat } = jwt.decode(accessToken);
  return {
    record,
    tokens: {
      tokenType: 'Bearer',
      accessToken,
      expiresIn: exp - iat,
      refreshToken,
      refreshTokenExpiresAt: expiresAt.toISOString(),
    },
  };
}

/** Revokes every live token of the given families and blocks their outstanding access tokens. */
async function revokeFamilies(familyIds, reason, transaction) {
  if (!familyIds.length) return;
  await RefreshToken.update(
    { revokedAt: new Date(), revokedReason: reason },
    { where: { familyId: { [Op.in]: familyIds }, revokedAt: null }, transaction },
  );
  const after = () =>
    sessions.revoke(...familyIds).catch((err) => logger.error({ err }, 'Failed to add sessions to the denylist'));
  if (transaction) transaction.afterCommit(after);
  else await after();
}

async function revokeAllForUser(userId, reason, { exceptFamilyId, transaction } = {}) {
  const where = { userId, revokedAt: null, expiresAt: { [Op.gt]: new Date() } };
  if (exceptFamilyId) where.familyId = { [Op.ne]: exceptFamilyId };
  const live = await RefreshToken.findAll({ where, attributes: ['familyId'], transaction });
  await revokeFamilies([...new Set(live.map((t) => t.familyId))], reason, transaction);
}

/**
 * Rotates a refresh token. Presenting a token that was already rotated indicates theft
 * (the legitimate client and an attacker both hold it): the whole family is revoked.
 * @param {string} raw
 * @param {(userId:number, transaction) => Promise<object>} loadActiveUser throws if the user may not log in
 */
async function rotate(raw, { ip, userAgent, loadActiveUser }) {
  const outcome = await sequelize.transaction(async (transaction) => {
    const current = await RefreshToken.findOne({
      where: { tokenHash: sha256(String(raw)) },
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!current) throw new UnauthorizedError('Invalid refresh token', { code: 'INVALID_REFRESH_TOKEN' });

    if (current.revokedAt) {
      if (current.revokedReason === 'rotated') {
        // Revocation must be committed, so we return instead of throwing (a throw would roll it back).
        await revokeFamilies([current.familyId], 'reuse_detected', transaction);
        return { reused: current };
      }
      throw new UnauthorizedError('Refresh token has been revoked', { code: 'REFRESH_TOKEN_REVOKED' });
    }
    if (current.expiresAt <= new Date()) {
      throw new UnauthorizedError('Refresh token has expired', { code: 'REFRESH_TOKEN_EXPIRED' });
    }

    const user = await loadActiveUser(current.userId, transaction);
    const { record, tokens } = await issueTokens(user, {
      familyId: current.familyId,
      ip,
      userAgent,
      transaction,
    });
    await current.update(
      { revokedAt: new Date(), revokedReason: 'rotated', replacedById: record.id, lastUsedAt: new Date() },
      { transaction },
    );
    return { user, tokens };
  });

  if (outcome.reused) {
    const { userId, familyId } = outcome.reused;
    logger.warn({ userId, familyId }, 'Refresh token reuse detected');
    await audit.record({
      action: audit.ACTIONS.TOKEN_REUSE,
      entity: 'user',
      entityId: userId,
      userId,
      metadata: { familyId },
    });
    throw new UnauthorizedError('Refresh token reuse detected; all sessions in this family were revoked', {
      code: 'REFRESH_TOKEN_REUSED',
    });
  }
  return outcome;
}

async function findRefreshToken(raw) {
  return RefreshToken.findOne({ where: { tokenHash: sha256(String(raw)) } });
}

/** Creates a single-use token (activation / password reset), invalidating earlier unused ones. */
async function createUserToken(userId, type, ttlMs, transaction) {
  await UserToken.update({ usedAt: new Date() }, { where: { userId, type, usedAt: null }, transaction });
  const raw = randomToken(32);
  await UserToken.create(
    { userId, type, tokenHash: sha256(raw), expiresAt: new Date(Date.now() + ttlMs) },
    { transaction },
  );
  return raw;
}

/** Atomically consumes a single-use token; returns the record or null when invalid/expired/used. */
async function consumeUserToken(raw, type, transaction) {
  const token = await UserToken.findOne({
    where: { tokenHash: sha256(String(raw)), type, usedAt: null, expiresAt: { [Op.gt]: new Date() } },
    lock: transaction ? transaction.LOCK.UPDATE : undefined,
    transaction,
  });
  if (!token) return null;
  await token.update({ usedAt: new Date() }, { transaction });
  return token;
}

module.exports = {
  signAccessToken,
  issueTokens,
  rotate,
  revokeFamilies,
  revokeAllForUser,
  findRefreshToken,
  createUserToken,
  consumeUserToken,
};
