'use strict';

const { z, email, password, name } = require('../../validators/common');

const register = z.object({
  firstName: name,
  lastName: name,
  email,
  password,
  organizationSlug: z
    .string()
    .trim()
    .min(2)
    .max(100)
    .describe('Slug of the organization (store) to join as a customer'),
});

const login = z.object({ email, password: z.string().min(1).max(128) });

const refresh = z.object({ refreshToken: z.string().min(20).max(200) });

const logout = z.object({
  refreshToken: z.string().min(20).max(200).optional(),
  allSessions: z.boolean().optional().default(false),
});

const token = z.object({ token: z.string().min(20).max(200) });

const emailOnly = z.object({ email });

const resetPassword = z.object({ token: z.string().min(20).max(200), password });

const changePassword = z.object({ currentPassword: z.string().min(1).max(128), newPassword: password });

const sessionParams = z.object({ sessionId: z.uuid() });

module.exports = { register, login, refresh, logout, token, emailOnly, resetPassword, changePassword, sessionParams };
