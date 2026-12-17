'use strict';

const { Notification, User } = require('../../database/models');
const { renderTemplate } = require('../../modules/notifications/templates');
const mailer = require('../../services/mailer');

/**
 * Sends the email for a notification. Sensitive templates receive their data via the job
 * payload; others re-render from the stored (redacted-safe) data.
 */
module.exports = async function emailProcessor(job) {
  const notification = await Notification.findByPk(job.data.notificationId, {
    include: [{ model: User, as: 'user', attributes: ['email', 'firstName'], paranoid: false }],
  });
  if (!notification) return { skipped: 'missing' };
  if (notification.status === 'sent') return { skipped: 'already_sent' };

  const rendered = renderTemplate(notification.template, job.data.data ?? notification.data ?? {});
  try {
    const info = await mailer.send({
      to: notification.user.email,
      subject: rendered.title,
      text: rendered.text,
      html: rendered.html,
    });
    await notification.update({ status: 'sent', sentAt: new Date(), attempts: job.attemptsMade + 1, error: null });
    return { messageId: info.messageId };
  } catch (err) {
    const final = job.attemptsMade + 1 >= (job.opts.attempts || 1);
    await notification.update({
      status: final ? 'failed' : 'pending',
      attempts: job.attemptsMade + 1,
      error: String(err.message).slice(0, 500),
    });
    throw err;
  }
};
