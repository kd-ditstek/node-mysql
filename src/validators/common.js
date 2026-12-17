'use strict';

const { z } = require('zod');

const id = z.coerce.number().int().positive();

const idParams = z.object({ id });

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(191)
  .pipe(z.email({ message: 'Valid email is required' }));

/** Password policy: 8-128 chars with upper, lower, digit and symbol. */
const password = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters')
  .regex(/[a-z]/, 'Password must contain a lowercase letter')
  .regex(/[A-Z]/, 'Password must contain an uppercase letter')
  .regex(/\d/, 'Password must contain a number')
  .regex(/[^A-Za-z0-9]/, 'Password must contain a symbol');

const name = z.string().trim().min(1).max(100);

const booleanString = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((v) => v === true || v === 'true' || v === '1');

const isoDate = z.iso.date().or(z.iso.datetime({ offset: true }));

/**
 * Standard list query: pagination, whitelisted sorting and free-text search.
 * @param {string[]} sortable
 * @param {object} extra additional filter fields
 */
function listQuery(sortable = ['createdAt'], extra = {}) {
  return z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    sortBy: z.enum(sortable).optional(),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
    search: z.string().trim().max(100).optional(),
    ...extra,
  });
}

const dateRange = {
  from: isoDate.optional(),
  to: isoDate.optional(),
};

module.exports = { z, id, idParams, email, password, name, booleanString, isoDate, listQuery, dateRange };
