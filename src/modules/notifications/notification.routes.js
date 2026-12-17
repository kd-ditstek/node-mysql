'use strict';

const { createRouter } = require('../../utils/router');
const { success, paginated } = require('../../utils/response');
const { z, id, idParams, listQuery, booleanString } = require('../../validators/common');
const { User } = require('../../database/models');
const { NotFoundError } = require('../../utils/errors');
const service = require('./notification.service');

const r = createRouter({ basePath: '/notifications', tag: 'Notifications' });

r.get(
  '/',
  { summary: 'List my in-app notifications', query: listQuery(['createdAt'], { unread: booleanString.optional() }) },
  async (req, res) => {
    paginated(res, await service.listForUser(req.user.id, req.validated.query), 'Notifications fetched successfully');
  },
);

r.get('/unread-count', { summary: 'Number of unread notifications' }, async (req, res) => {
  success(res, {
    message: 'Unread count fetched successfully',
    data: { count: await service.unreadCount(req.user.id) },
  });
});

r.patch('/read-all', { summary: 'Mark all my notifications as read' }, async (req, res) => {
  success(res, { message: 'Notifications marked as read', data: { updated: await service.markAllRead(req.user.id) } });
});

r.patch('/:id/read', { summary: 'Mark a notification as read', params: idParams }, async (req, res) => {
  success(res, {
    message: 'Notification marked as read',
    data: await service.markRead(req.user.id, req.validated.params.id, true),
  });
});

r.patch('/:id/unread', { summary: 'Mark a notification as unread', params: idParams }, async (req, res) => {
  success(res, {
    message: 'Notification marked as unread',
    data: await service.markRead(req.user.id, req.validated.params.id, false),
  });
});

r.post(
  '/',
  {
    summary: 'Send a notification to a user of the organization',
    permission: 'notifications:send',
    body: z.object({
      userId: id,
      title: z.string().trim().min(1).max(255),
      body: z.string().trim().min(1).max(5000),
      channels: z
        .array(z.enum(['in_app', 'email']))
        .min(1)
        .default(['in_app']),
    }),
    status: 201,
  },
  async (req, res) => {
    const { userId, title, body, channels } = req.validated.body;
    const target = await User.findOne({
      where: { id: userId, ...(req.tenantId ? { organizationId: req.tenantId } : {}) },
    });
    if (!target) throw new NotFoundError('User');
    const created = await service.notify({
      userId,
      organizationId: target.organizationId,
      template: 'generic',
      data: { title, body },
      channels,
    });
    success(res, { statusCode: 201, message: 'Notification sent', data: created });
  },
);

r.get(
  '/history',
  {
    summary: 'Notification delivery history (all channels)',
    permission: 'notifications:send',
    query: listQuery(['createdAt'], {
      userId: id.optional(),
      channel: z.enum(['in_app', 'email']).optional(),
      status: z.enum(['pending', 'sent', 'failed']).optional(),
    }),
  },
  async (req, res) => {
    paginated(
      res,
      await service.history(req.tenantId, req.validated.query),
      'Notification history fetched successfully',
    );
  },
);

module.exports = r;
