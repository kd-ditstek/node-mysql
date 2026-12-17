'use strict';

const passport = require('passport');
const { Strategy: JwtStrategy, ExtractJwt } = require('passport-jwt');
const env = require('./env');
const authContext = require('../modules/auth/auth-context.service');
const sessions = require('../modules/auth/session-revocation');

/**
 * Stateless JWT access-token strategy. The verify callback still checks the live account state
 * so deactivated users, deactivated organizations, revoked sessions and tokens issued before a
 * password change are rejected immediately rather than at token expiry.
 */
passport.use(
  'jwt',
  new JwtStrategy(
    {
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: env.JWT_ACCESS_SECRET,
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      algorithms: ['HS256'],
    },
    async (payload, done) => {
      try {
        if (payload.typ !== 'access') return done(null, false, { message: 'Invalid token type' });
        if (payload.sid && (await sessions.isRevoked(payload.sid))) {
          return done(null, false, { message: 'Session has been revoked' });
        }
        const principal = await authContext.buildPrincipal(Number(payload.sub));
        if (!principal) return done(null, false, { message: 'User no longer exists' });
        if (principal.status !== 'active') return done(null, false, { message: 'Account is not active' });
        if (!principal.isSuperAdmin && principal.organizationStatus !== 'active') {
          return done(null, false, { message: 'Organization is not active' });
        }
        // 2s tolerance: JWT iat has second precision and MySQL DATETIME rounds fractional seconds.
        if (principal.passwordChangedAt && payload.iat * 1000 < principal.passwordChangedAt - 2000) {
          return done(null, false, { message: 'Token issued before the last password change' });
        }
        principal.sessionId = payload.sid;
        return done(null, principal);
      } catch (err) {
        return done(err);
      }
    },
  ),
);

module.exports = passport;
