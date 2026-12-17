'use strict';

/**
 * Single source of truth for permissions and system roles.
 * Seeders sync this catalogue into the database; route definitions reference the keys.
 */
const PERMISSIONS = {
  'organizations:read': 'View organization details',
  'organizations:update': 'Update own organization and manage its members',
  'organizations:manage': 'Create, update and delete any organization (platform)',
  'users:read': 'View users',
  'users:create': 'Create users',
  'users:update': 'Update users and account status',
  'users:delete': 'Delete users',
  'roles:read': 'View roles and permissions',
  'roles:manage': 'Create/update roles and assign them to users',
  'audit:read': 'View audit logs',
  'files:read': 'View and download files',
  'files:upload': 'Upload files',
  'files:delete': 'Delete files',
  'notifications:send': 'Send notifications to users',
  'webhooks:manage': 'Manage webhook endpoints and deliveries',
  'products:read': 'View products',
  'products:manage': 'Create, update and delete products',
  'inventory:read': 'View inventory levels and movements',
  'inventory:manage': 'Adjust inventory',
  'orders:create': 'Place orders',
  'orders:read_own': 'View own orders',
  'orders:read': 'View all orders in the organization',
  'orders:manage': 'Update order status and cancel orders',
  'reports:read': 'View and export reports',
  'posts:read': 'View posts and categories',
  'posts:manage': 'Create, update and delete posts and categories',
  'queues:monitor': 'View background job queues (platform)',
};

/** Permissions that only platform-level roles may hold. Organization roles can never include them. */
const PLATFORM_PERMISSIONS = ['organizations:manage', 'queues:monitor'];

const ALL = Object.keys(PERMISSIONS);
const ORG_ALL = ALL.filter((p) => !PLATFORM_PERMISSIONS.includes(p));

const ROLES = {
  super_admin: {
    name: 'Super Admin',
    description: 'Platform owner with unrestricted access across all organizations',
    permissions: ALL,
  },
  admin: {
    name: 'Admin',
    description: 'Organization administrator',
    permissions: ORG_ALL,
  },
  manager: {
    name: 'Manager',
    description: 'Manages catalogue, inventory, orders and reports',
    permissions: [
      'organizations:read',
      'users:read',
      'roles:read',
      'audit:read',
      'files:read',
      'files:upload',
      'files:delete',
      'notifications:send',
      'products:read',
      'products:manage',
      'inventory:read',
      'inventory:manage',
      'orders:read',
      'orders:manage',
      'reports:read',
      'posts:read',
      'posts:manage',
    ],
  },
  employee: {
    name: 'Employee',
    description: 'Day-to-day operations staff',
    permissions: [
      'organizations:read',
      'files:read',
      'files:upload',
      'products:read',
      'inventory:read',
      'orders:read',
      'posts:read',
      'posts:manage',
    ],
  },
  customer: {
    name: 'Customer',
    description: 'End customer who can browse products and place orders',
    permissions: ['products:read', 'orders:create', 'orders:read_own', 'posts:read'],
  },
};

const SUPER_ADMIN = 'super_admin';

module.exports = { PERMISSIONS, PLATFORM_PERMISSIONS, ROLES, SUPER_ADMIN };
