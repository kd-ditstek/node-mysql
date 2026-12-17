'use strict';

const notifications = require('../../modules/notifications/notification.service');

/** Fan-out: delivers one template to many users without blocking the originating request. */
module.exports = async function notificationProcessor(job) {
  const { userIds, organizationId, template, data, channels } = job.data;
  for (const userId of userIds) {
    await notifications.notify({ userId, organizationId, template, data, channels });
  }
  return { notified: userIds.length };
};
