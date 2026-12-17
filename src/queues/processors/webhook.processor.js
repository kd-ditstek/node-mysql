'use strict';

const webhooks = require('../../modules/webhooks/webhook.service');

module.exports = async function webhookProcessor(job) {
  return webhooks.deliver(job.data.deliveryId, { attemptsMade: job.attemptsMade });
};
