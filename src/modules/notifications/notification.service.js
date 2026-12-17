'use strict';

const { Op } = require('sequelize');
const { Notification, User, Role, Permission } = require('../../database/models');
const { renderTemplate } = require('./templates');
const { redact } = require('../../utils/sanitize');
const { NotFoundError } = require('../../utils/errors');
const { toFindOptions } = require('../../utils/pagination');
const queues = require('../../queues');
const logger = require('../../utils/logger');

const SENSITIVE_BODY = '[Content withheld: contains a security link]';

/**
 * Creates notifications for a user on one or more channels.
 *  - in_app: stored and immediately visible ("sent").
 *  - email:  stored as "pending" and delivered asynchronously by the email queue.
 * When a transaction is given, email jobs are enqueued only after commit.
 */
async function notify({ userId, organizationId = null, template, data = {}, channels = ['in_app'], transaction }) {
  const rendered = renderTemplate(template, data);
  const created = [];

  for (const channel of channels) {
    const row = await Notification.create(
      {
        userId,
        organizationId,
        channel,
        template,
        title: rendered.title,
        body: rendered.sensitive ? SENSITIVE_BODY : rendered.text,
        data: rendered.sensitive ? null : redact(data),
        status: channel === 'in_app' ? 'sent' : 'pending',
        sentAt: channel === 'in_app' ? new Date() : null,
      },
      { transaction },
    );
    created.push(row);

    if (channel === 'email') {
      const job = () =>
        queues.enqueue(
          queues.QUEUES.EMAIL,
          'send',
          // Secrets travel only inside the job payload, which is deleted once processed.
          { notificationId: row.id, data: rendered.sensitive ? data : undefined },
          {
            jobId: `notification-${row.id}`,
            attempts: 5,
            ...(rendered.sensitive ? { removeOnComplete: true, removeOnFail: { age: 3600 } } : {}),
          },
        );
      if (transaction) {
        // afterCommit hooks must never throw (the data is already committed); a failed enqueue is
        // logged and the notification stays "pending" so it can be re-driven.
        transaction.afterCommit(() =>
          job().catch((err) => logger.error({ err, notificationId: row.id }, 'Failed to enqueue email')),
        );
      } else await job();
    }
  }
  return created;
}

/** Fan-out via the notifications queue so large audiences never block the request. */
async function notifyMany({ userIds, organizationId, template, data, channels }) {
  if (!userIds.length) return null;
  return queues.enqueue(queues.QUEUES.NOTIFICATIONS, 'fanout', { userIds, organizationId, template, data, channels });
}

/** Active users of an organization that hold a permission (e.g. who should get low-stock alerts). */
async function usersWithPermission(organizationId, permissionKey) {
  const users = await User.findAll({
    where: { organizationId, status: 'active' },
    attributes: ['id'],
    include: [
      {
        model: Role,
        as: 'roles',
        attributes: [],
        through: { attributes: [] },
        required: true,
        include: [
          {
            model: Permission,
            as: 'permissions',
            attributes: [],
            through: { attributes: [] },
            where: { key: permissionKey },
            required: true,
          },
        ],
      },
    ],
  });
  return users.map((u) => u.id);
}

async function listForUser(userId, query) {
  const { page, limit, findOptions } = toFindOptions(query, ['createdAt'], 'createdAt');
  const where = { userId, channel: 'in_app' };
  if (query.unread === true) where.readAt = null;
  if (query.unread === false) where.readAt = { [Op.ne]: null };
  const { rows, count } = await Notification.findAndCountAll({ ...findOptions, where });
  return { rows, total: count, page, limit };
}

async function unreadCount(userId) {
  return Notification.count({ where: { userId, channel: 'in_app', readAt: null } });
}

async function markRead(userId, id, read = true) {
  const n = await Notification.findOne({ where: { id, userId, channel: 'in_app' } });
  if (!n) throw new NotFoundError('Notification');
  await n.update({ readAt: read ? (n.readAt ?? new Date()) : null });
  return n;
}

async function markAllRead(userId) {
  const [updated] = await Notification.update(
    { readAt: new Date() },
    { where: { userId, channel: 'in_app', readAt: null } },
  );
  return updated;
}

/** Delivery history (all channels) for admins. */
async function history(organizationId, query) {
  const { page, limit, findOptions } = toFindOptions(query, ['createdAt'], 'createdAt');
  const where = {};
  if (organizationId) where.organizationId = organizationId;
  if (query.userId) where.userId = query.userId;
  if (query.channel) where.channel = query.channel;
  if (query.status) where.status = query.status;
  const { rows, count } = await Notification.findAndCountAll({ ...findOptions, where });
  return { rows, total: count, page, limit };
}

module.exports = { notify, notifyMany, usersWithPermission, listForUser, unreadCount, markRead, markAllRead, history };
