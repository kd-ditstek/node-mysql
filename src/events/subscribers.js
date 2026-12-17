'use strict';

const { User } = require('../database/models');
const { EVENTS, subscribe } = require('./event-bus');
const notifications = require('../modules/notifications/notification.service');
const webhooks = require('../modules/webhooks/webhook.service');

let registered = false;

/** Wires domain events to their side effects. Called once per process (API and worker). */
function registerSubscribers() {
  if (registered) return;
  registered = true;

  // Every organization-scoped event is offered to the webhook engine.
  subscribe('*', (envelope) => webhooks.dispatch(envelope));

  subscribe(EVENTS.ORDER_CREATED, async ({ organizationId, data }) => {
    const customer = await User.findByPk(data.customerId, { attributes: ['id', 'firstName'] });
    if (!customer) return;
    await notifications.notify({
      userId: customer.id,
      organizationId,
      template: 'order_confirmation',
      channels: ['in_app', 'email'],
      data: {
        firstName: customer.firstName,
        orderNumber: data.orderNumber,
        itemCount: data.items.reduce((n, i) => n + i.quantity, 0),
        total: data.total,
        currency: data.currency,
      },
    });
  });

  const notifyStatus = async ({ organizationId, data }, status) => {
    const customer = await User.findByPk(data.customerId, { attributes: ['id', 'firstName'] });
    if (!customer) return;
    await notifications.notify({
      userId: customer.id,
      organizationId,
      template: 'order_status_changed',
      channels: ['in_app'],
      data: { firstName: customer.firstName, orderNumber: data.orderNumber, status },
    });
  };
  subscribe(EVENTS.ORDER_STATUS_CHANGED, (e) => notifyStatus(e, e.data.to));
  subscribe(EVENTS.ORDER_CANCELLED, (e) => notifyStatus(e, 'cancelled'));

  subscribe(EVENTS.INVENTORY_LOW_STOCK, async ({ organizationId, data }) => {
    const userIds = await notifications.usersWithPermission(organizationId, 'inventory:manage');
    await notifications.notifyMany({
      userIds,
      organizationId,
      template: 'low_stock_alert',
      data,
      channels: ['in_app', 'email'],
    });
  });
}

module.exports = { registerSubscribers };
