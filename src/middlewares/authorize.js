'use strict';

const { ForbiddenError, UnauthorizedError } = require('../utils/errors');

/**
 * Requires the authenticated principal to hold at least one of the given permissions.
 * Super admins implicitly hold every permission.
 */
function authorize(...permissions) {
  const required = permissions.flat().filter(Boolean);
  return (req, res, next) => {
    if (!req.user) return next(new UnauthorizedError());
    if (!required.length || req.user.isSuperAdmin) return next();
    if (required.some((p) => req.user.permissions.includes(p))) return next();
    return next(new ForbiddenError());
  };
}

/** Helper for services/handlers: does the principal hold a permission? */
function can(user, permission) {
  return Boolean(user && (user.isSuperAdmin || user.permissions.includes(permission)));
}

module.exports = { authorize, can };
