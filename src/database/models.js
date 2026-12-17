'use strict';

const { DataTypes } = require('sequelize');
const { sequelize } = require('./connection');

/**
 * Central model registry. Each module owns its model definitions; associations are wired here
 * so that there is exactly one place describing how the domain fits together.
 */
const Organization = require('../modules/organizations/organization.model')(sequelize, DataTypes);
const User = require('../modules/users/user.model')(sequelize, DataTypes);
const Permission = require('../modules/permissions/permission.model')(sequelize, DataTypes);
const { Role, RolePermission, UserRole } = require('../modules/roles/role.model')(sequelize, DataTypes);
const { RefreshToken, UserToken } = require('../modules/auth/auth.models')(sequelize, DataTypes);
const AuditLog = require('../modules/audit-logs/audit-log.model')(sequelize, DataTypes);
const File = require('../modules/files/file.model')(sequelize, DataTypes);
const Notification = require('../modules/notifications/notification.model')(sequelize, DataTypes);
const { WebhookEndpoint, WebhookDelivery } = require('../modules/webhooks/webhook.models')(sequelize, DataTypes);
const Product = require('../modules/products/product.model')(sequelize, DataTypes);
const { Inventory, InventoryMovement } = require('../modules/inventory/inventory.models')(sequelize, DataTypes);
const { Order, OrderItem } = require('../modules/orders/order.models')(sequelize, DataTypes);
const { Category, Post } = require('../modules/posts/post.models')(sequelize, DataTypes);

// Tenancy
Organization.hasMany(User, { foreignKey: 'organizationId', as: 'users' });
User.belongsTo(Organization, { foreignKey: 'organizationId', as: 'organization' });

// RBAC
User.belongsToMany(Role, { through: UserRole, foreignKey: 'userId', otherKey: 'roleId', as: 'roles' });
Role.belongsToMany(User, { through: UserRole, foreignKey: 'roleId', otherKey: 'userId', as: 'users' });
Role.belongsToMany(Permission, {
  through: RolePermission,
  foreignKey: 'roleId',
  otherKey: 'permissionId',
  as: 'permissions',
});
Permission.belongsToMany(Role, {
  through: RolePermission,
  foreignKey: 'permissionId',
  otherKey: 'roleId',
  as: 'roles',
});
Role.belongsTo(Organization, { foreignKey: 'organizationId', as: 'organization' });

// Auth
User.hasMany(RefreshToken, { foreignKey: 'userId', as: 'refreshTokens' });
RefreshToken.belongsTo(User, { foreignKey: 'userId', as: 'user' });
UserToken.belongsTo(User, { foreignKey: 'userId', as: 'user' });

// Audit
AuditLog.belongsTo(User, { foreignKey: 'userId', as: 'user', constraints: false });

// Files & notifications
File.belongsTo(User, { foreignKey: 'uploadedBy', as: 'uploader' });
Notification.belongsTo(User, { foreignKey: 'userId', as: 'user' });

// Webhooks
WebhookEndpoint.hasMany(WebhookDelivery, { foreignKey: 'endpointId', as: 'deliveries' });
WebhookDelivery.belongsTo(WebhookEndpoint, { foreignKey: 'endpointId', as: 'endpoint' });

// Catalog & orders
Product.hasOne(Inventory, { foreignKey: 'productId', as: 'inventory' });
Inventory.belongsTo(Product, { foreignKey: 'productId', as: 'product' });
Product.hasMany(InventoryMovement, { foreignKey: 'productId', as: 'movements' });
InventoryMovement.belongsTo(Product, { foreignKey: 'productId', as: 'product' });
Order.hasMany(OrderItem, { foreignKey: 'orderId', as: 'items' });
OrderItem.belongsTo(Order, { foreignKey: 'orderId', as: 'order' });
OrderItem.belongsTo(Product, { foreignKey: 'productId', as: 'product' });
Order.belongsTo(User, { foreignKey: 'customerId', as: 'customer' });

// Posts (original feature)
Category.hasMany(Post, { foreignKey: 'categoryId', as: 'posts' });
Post.belongsTo(Category, { foreignKey: 'categoryId', as: 'category' });

module.exports = {
  sequelize,
  Organization,
  User,
  Permission,
  Role,
  RolePermission,
  UserRole,
  RefreshToken,
  UserToken,
  AuditLog,
  File,
  Notification,
  WebhookEndpoint,
  WebhookDelivery,
  Product,
  Inventory,
  InventoryMovement,
  Order,
  OrderItem,
  Category,
  Post,
};
