'use strict';

const { AuditLog } = require('../../database/models');
const requestContext = require('../../utils/request-context');
const { redact } = require('../../utils/sanitize');
const logger = require('../../utils/logger');

/** Canonical audit action names. */
const ACTIONS = Object.freeze({
  LOGIN: 'auth.login',
  LOGIN_FAILED: 'auth.login_failed',
  LOGOUT: 'auth.logout',
  REGISTER: 'auth.register',
  ACTIVATE: 'auth.activate',
  PASSWORD_CHANGE: 'auth.password_change',
  PASSWORD_RESET_REQUEST: 'auth.password_reset_request',
  PASSWORD_RESET: 'auth.password_reset',
  TOKEN_REUSE: 'auth.refresh_token_reuse',
  ACCOUNT_LOCKED: 'auth.account_locked',
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  STATUS_CHANGE: 'status_change',
  ROLE_ASSIGN: 'role.assign',
  PERMISSIONS_UPDATE: 'role.permissions_update',
  ORDER_CANCEL: 'order.cancel',
  INVENTORY_ADJUST: 'inventory.adjust',
  EXPORT: 'export',
});

/**
 * Records an audit entry. Request id, IP, user agent, user and organization are taken from the
 * request context automatically; metadata is redacted so secrets never reach the audit trail.
 *
 * When a transaction is passed, the entry is written atomically with the business change and
 * errors propagate. Otherwise failures are logged but never break the calling operation.
 */
async function record({ action, entity, entityId, metadata, userId, organizationId, transaction }) {
  const ctx = requestContext.get();
  const row = {
    action,
    entity,
    entityId: entityId != null ? String(entityId) : null,
    userId: userId !== undefined ? userId : (ctx.user?.id ?? null),
    organizationId: organizationId !== undefined ? organizationId : (ctx.organizationId ?? null),
    requestId: ctx.requestId ?? null,
    ipAddress: ctx.ip ?? null,
    userAgent: ctx.userAgent ?? null,
    metadata: metadata ? redact(metadata) : null,
  };
  if (transaction) return AuditLog.create(row, { transaction });
  try {
    return await AuditLog.create(row);
  } catch (err) {
    logger.error({ err, action, entity }, 'Failed to write audit log');
    return null;
  }
}

/** Shallow diff of changed fields, for update audit entries. */
function diff(before, after) {
  const changes = {};
  for (const key of Object.keys(after)) {
    const a = before?.[key];
    const b = after[key];
    if (JSON.stringify(a) !== JSON.stringify(b)) changes[key] = { from: a ?? null, to: b ?? null };
  }
  return changes;
}

module.exports = { record, diff, ACTIONS };
