'use strict';

/** Every API module router, mounted under API_PREFIX + basePath. */
module.exports = [
  require('./modules/auth/auth.routes'),
  require('./modules/users/user.routes'),
  require('./modules/roles/role.routes'),
  require('./modules/permissions/permission.routes'),
  require('./modules/organizations/organization.routes'),
  require('./modules/products/product.routes'),
  require('./modules/inventory/inventory.routes'),
  require('./modules/orders/order.routes'),
  require('./modules/reports/report.routes'),
  require('./modules/files/file.routes'),
  require('./modules/notifications/notification.routes'),
  require('./modules/webhooks/webhook.routes'),
  require('./modules/audit-logs/audit-log.routes'),
  require('./modules/posts/post.routes').categories,
  require('./modules/posts/post.routes').posts,
  require('./modules/admin/admin.routes'),
];
