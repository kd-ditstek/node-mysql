'use strict';

const env = require('../../config/env');
const { render } = require('../../utils/template');

/**
 * Notification templates. `sensitive` templates carry secrets (activation/reset links): their
 * rendered content is never persisted, only passed to the email job, which is removed on completion.
 *
 * Each template defines a title, a plain-text body (used for in-app notifications and as the
 * text part of emails) and optionally an HTML body.
 */
const TEMPLATES = {
  account_activation: {
    sensitive: true,
    title: 'Activate your {{appName}} account',
    text: 'Hi {{firstName}},\n\nActivate your account using this link (valid for {{expiresInHours}} hours):\n{{activationUrl}}\n\nIf you did not create an account you can ignore this email.',
    html: '<p>Hi {{firstName}},</p><p>Activate your account (link valid for {{expiresInHours}} hours):</p><p><a href="{{activationUrl}}">Activate account</a></p><p>If you did not create an account you can ignore this email.</p>',
  },
  password_reset: {
    sensitive: true,
    title: 'Reset your {{appName}} password',
    text: 'Hi {{firstName}},\n\nReset your password using this link (valid for {{expiresInMinutes}} minutes):\n{{resetUrl}}\n\nIf you did not request this you can ignore this email.',
    html: '<p>Hi {{firstName}},</p><p>Reset your password (link valid for {{expiresInMinutes}} minutes):</p><p><a href="{{resetUrl}}">Reset password</a></p><p>If you did not request this you can ignore this email.</p>',
  },
  password_changed: {
    title: 'Your password was changed',
    text: 'Hi {{firstName}},\n\nThe password of your {{appName}} account was just changed and all sessions were signed out. If this was not you, reset your password immediately and contact support.',
  },
  order_confirmation: {
    title: 'Order {{orderNumber}} confirmed',
    text: 'Hi {{firstName}},\n\nThank you for your order {{orderNumber}}.\nItems: {{itemCount}}\nTotal: {{total}} {{currency}}\n\nWe will let you know when it ships.',
    html: '<p>Hi {{firstName}},</p><p>Thank you for your order <strong>{{orderNumber}}</strong>.</p><p>Items: {{itemCount}}<br>Total: <strong>{{total}} {{currency}}</strong></p><p>We will let you know when it ships.</p>',
  },
  order_status_changed: {
    title: 'Order {{orderNumber}} is now {{status}}',
    text: 'Hi {{firstName}},\n\nYour order {{orderNumber}} status changed to "{{status}}".',
  },
  low_stock_alert: {
    title: 'Low stock: {{sku}}',
    text: 'Product "{{name}}" ({{sku}}) is low on stock: {{quantity}} left (threshold {{threshold}}).',
  },
  report_ready: {
    title: 'Your {{reportName}} export is ready',
    text: 'Your {{reportName}} report ({{format}}) is ready. File id: {{fileId}}.',
  },
  generic: {
    title: '{{title}}',
    text: '{{body}}',
  },
};

function renderTemplate(name, data = {}) {
  const tpl = TEMPLATES[name];
  if (!tpl) throw new Error(`Unknown notification template: ${name}`);
  const ctx = { appName: env.APP_NAME, ...data };
  const text = render(tpl.text, ctx);
  return {
    sensitive: Boolean(tpl.sensitive),
    title: render(tpl.title, ctx),
    text,
    html: tpl.html
      ? render(tpl.html, ctx, { html: true })
      : `<p>${render(tpl.text, ctx, { html: true }).replace(/\n/g, '<br>')}</p>`,
  };
}

module.exports = { TEMPLATES, renderTemplate };
