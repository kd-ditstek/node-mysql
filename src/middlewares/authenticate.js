'use strict';

const passport = require('../config/passport');
const requestContext = require('../utils/request-context');
const { UnauthorizedError, ForbiddenError, BadRequestError } = require('../utils/errors');

/**
 * Resolves the tenant the request operates on.
 *  - Regular users are always pinned to their own organization. Sending X-Organization-Id for a
 *    different organization is rejected (explicit, auditable isolation failure).
 *  - Super admins may target any organization via X-Organization-Id, or none (platform scope).
 */
function resolveTenant(req) {
  const header = req.get('x-organization-id');
  let requested = null;
  if (header !== undefined && header !== '') {
    requested = Number(header);
    if (!Number.isInteger(requested) || requested <= 0) {
      throw new BadRequestError('X-Organization-Id must be a positive integer');
    }
  }
  if (req.user.isSuperAdmin) return requested ?? req.user.organizationId ?? null;
  if (requested && requested !== req.user.organizationId) {
    throw new ForbiddenError('You cannot access another organization');
  }
  return req.user.organizationId;
}

function authenticate(req, res, next) {
  passport.authenticate('jwt', { session: false }, (err, user, info) => {
    if (err) return next(err);
    if (!user) {
      const reason = info?.message;
      const expired = info?.name === 'TokenExpiredError';
      return next(
        new UnauthorizedError(
          expired
            ? 'Access token has expired'
            : reason && !/No auth token/i.test(reason)
              ? reason
              : 'Authentication required',
          { code: expired ? 'TOKEN_EXPIRED' : 'UNAUTHORIZED' },
        ),
      );
    }
    req.user = user;
    try {
      req.tenantId = resolveTenant(req);
    } catch (e) {
      return next(e);
    }
    requestContext.set({ user: { id: user.id }, organizationId: req.tenantId });
    return next();
  })(req, res, next);
}

module.exports = { authenticate, resolveTenant };
