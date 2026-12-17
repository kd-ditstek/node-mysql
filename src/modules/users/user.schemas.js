'use strict';

const { z, email, password, name, listQuery, id } = require('../../validators/common');

const status = z.enum(['pending', 'active', 'inactive']);
const phone = z
  .string()
  .trim()
  .regex(/^\+?[0-9 ()-]{6,20}$/, 'Invalid phone number');

const list = listQuery(['createdAt', 'firstName', 'lastName', 'email', 'lastLoginAt', 'status'], {
  status: status.optional(),
  role: z.string().trim().max(100).optional().describe('Filter by role slug'),
});

const create = z.object({
  firstName: name,
  lastName: name,
  email,
  password,
  phone: phone.optional(),
  status: z.enum(['active', 'inactive']).optional(),
  roleIds: z.array(id).max(10).optional().describe('Defaults to the Employee role'),
});

const update = z
  .object({ firstName: name, lastName: name, email, phone: phone.nullable() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');

const updateStatus = z.object({ status: z.enum(['active', 'inactive']) });

const assignRoles = z.object({ roleIds: z.array(id).min(1).max(10) });

const profile = z
  .object({ firstName: name, lastName: name, phone: phone.nullable() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');

module.exports = { list, create, update, updateStatus, assignRoles, profile };
