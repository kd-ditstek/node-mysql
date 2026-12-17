'use strict';

const reports = require('../../modules/reports/report.service');
const files = require('../../modules/files/file.service');
const notifications = require('../../modules/notifications/notification.service');
const events = require('../../events/event-bus');
const { REPORTS } = require('../../modules/reports/report.definitions');

/** Generates a report export, stores it as a private file and notifies the requester. */
module.exports = async function reportProcessor(job) {
  const { organizationId, userId, type, format, filters } = job.data;
  const output = await reports.exportReport(organizationId, type, format, filters || {});
  const file = await files.store({
    organizationId,
    userId,
    buffer: output.buffer,
    originalName: output.filename,
    mimeType: output.mime,
    visibility: 'private',
    entity: 'report_export',
    entityId: job.id,
    metadata: { type, format, filters },
  });
  await notifications.notify({
    userId,
    organizationId,
    template: 'report_ready',
    data: { reportName: REPORTS[type].name, format: format.toUpperCase(), fileId: file.id },
    channels: ['in_app'],
  });
  await events.publish(
    events.EVENTS.REPORT_READY,
    { type, format, fileId: file.id, requestedBy: userId },
    { organizationId },
  );
  return { fileId: file.id };
};
