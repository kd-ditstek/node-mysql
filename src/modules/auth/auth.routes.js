'use strict';

const { createRouter } = require('../../utils/router');
const { success } = require('../../utils/response');
const { authLimiter } = require('../../middlewares/rate-limit');
const service = require('./auth.service');
const schemas = require('./auth.schemas');

const r = createRouter({ basePath: '/auth', tag: 'Auth' });
const meta = (req) => ({ ip: req.ip, userAgent: req.get('user-agent') });

const GENERIC_EMAIL_MESSAGE = 'If an account exists for this email, you will receive a message shortly';

r.post(
  '/register',
  { public: true, limiter: authLimiter, summary: 'Register a customer account', body: schemas.register, status: 201 },
  async (req, res) => {
    const result = await service.register(req.validated.body, meta(req));
    success(res, {
      statusCode: 201,
      message: result.activationRequired
        ? 'Registration successful. Check your email to activate your account'
        : 'Registration successful',
      data: result,
    });
  },
);

r.post(
  '/activate',
  { public: true, limiter: authLimiter, summary: 'Activate an account with the emailed token', body: schemas.token },
  async (req, res) => {
    const user = await service.activate(req.validated.body.token);
    success(res, { message: 'Account activated', data: { id: user.id, email: user.email, status: user.status } });
  },
);

r.post(
  '/resend-activation',
  { public: true, limiter: authLimiter, summary: 'Resend the activation email', body: schemas.emailOnly },
  async (req, res) => {
    await service.resendActivation(req.validated.body.email);
    success(res, { message: GENERIC_EMAIL_MESSAGE });
  },
);

r.post(
  '/login',
  { public: true, limiter: authLimiter, summary: 'Log in and obtain access + refresh tokens', body: schemas.login },
  async (req, res) => {
    const result = await service.login(req.validated.body, meta(req));
    success(res, { message: 'Login successful', data: result });
  },
);

r.post(
  '/refresh',
  {
    public: true,
    limiter: authLimiter,
    summary: 'Rotate a refresh token and obtain a new token pair',
    description: 'Each refresh token can be used once. Re-using a rotated token revokes the whole session family.',
    body: schemas.refresh,
  },
  async (req, res) => {
    const tokens = await service.refresh(req.validated.body.refreshToken, meta(req));
    success(res, { message: 'Token refreshed', data: { tokens } });
  },
);

r.post(
  '/logout',
  { summary: 'Log out the current session (or all sessions)', body: schemas.logout },
  async (req, res) => {
    await service.logout(req.user, req.validated.body);
    success(res, { message: 'Logged out' });
  },
);

r.post(
  '/forgot-password',
  { public: true, limiter: authLimiter, summary: 'Request a password reset email', body: schemas.emailOnly },
  async (req, res) => {
    await service.forgotPassword(req.validated.body.email);
    success(res, { message: GENERIC_EMAIL_MESSAGE });
  },
);

r.post(
  '/reset-password',
  { public: true, limiter: authLimiter, summary: 'Reset password with the emailed token', body: schemas.resetPassword },
  async (req, res) => {
    await service.resetPassword(req.validated.body);
    success(res, { message: 'Password has been reset. Please log in again' });
  },
);

r.post(
  '/change-password',
  { summary: 'Change own password (revokes all sessions, returns new tokens)', body: schemas.changePassword },
  async (req, res) => {
    const tokens = await service.changePassword(req.user, req.validated.body, meta(req));
    success(res, { message: 'Password changed', data: { tokens } });
  },
);

r.get('/me', { summary: 'Current user profile with roles and permissions' }, async (req, res) => {
  success(res, { message: 'Profile fetched successfully', data: await service.profile(req.user.id) });
});

r.get('/sessions', { summary: 'List active sessions of the current user' }, async (req, res) => {
  success(res, { message: 'Sessions fetched successfully', data: await service.listSessions(req.user) });
});

r.delete(
  '/sessions/:sessionId',
  { summary: 'Revoke one of your sessions', params: schemas.sessionParams },
  async (req, res) => {
    await service.revokeSession(req.user, req.validated.params.sessionId);
    success(res, { message: 'Session revoked' });
  },
);

module.exports = r;
