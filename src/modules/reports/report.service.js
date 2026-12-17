'use strict';

const { REPORTS } = require('./report.definitions');
const exporter = require('./report.exporter');
const audit = require('../audit-logs/audit.service');
const queues = require('../../queues');
const { NotFoundError, ForbiddenError, BadRequestError } = require('../../utils/errors');

function definition(type) {
  const def = REPORTS[type];
  if (!def) throw new NotFoundError('Report');
  return def;
}

function requireTenant(tenantId) {
  if (!tenantId)
    throw new BadRequestError('An organization context is required (send X-Organization-Id)', {
      code: 'ORGANIZATION_REQUIRED',
    });
  return tenantId;
}

/** JSON report (orders report is paginated). */
async function run(tenantId, type, filters, pagination) {
  const def = definition(type);
  const result = await def.run(requireTenant(tenantId), filters, pagination);
  return { report: type, name: def.name, columns: def.columns, ...result };
}

/** Generates an export file in memory. Used by synchronous downloads and the reports worker. */
async function exportReport(organizationId, type, format, filters) {
  const def = definition(type);
  const { rows, summary } = await def.run(organizationId, filters);
  return exporter.render(format, { key: type, name: def.name, columns: def.columns, rows, summary });
}

async function download(user, tenantId, type, format, filters) {
  const organizationId = requireTenant(tenantId);
  const file = await exportReport(organizationId, type, format, filters);
  await audit.record({
    action: audit.ACTIONS.EXPORT,
    entity: 'report',
    entityId: type,
    organizationId,
    metadata: { format, filters },
  });
  return file;
}

/** Queues a large export; the worker stores the file and notifies the user when ready. */
async function requestExport(user, tenantId, type, format, filters) {
  const organizationId = requireTenant(tenantId);
  definition(type);
  const job = await queues.enqueue(queues.QUEUES.REPORTS, 'export', {
    organizationId,
    userId: user.id,
    type,
    format,
    filters,
  });
  await audit.record({
    action: audit.ACTIONS.EXPORT,
    entity: 'report',
    entityId: type,
    organizationId,
    metadata: { format, filters, async: true, jobId: job.id },
  });
  return { jobId: job.id, status: 'queued' };
}

async function exportStatus(user, jobId) {
  const job = await queues.getQueue(queues.QUEUES.REPORTS).getJob(jobId);
  if (!job) throw new NotFoundError('Export job');
  if (job.data.userId !== user.id && !user.isSuperAdmin) throw new ForbiddenError();
  const state = await job.getState();
  return {
    jobId: job.id,
    status: state,
    type: job.data.type,
    format: job.data.format,
    fileId: job.returnvalue?.fileId ?? null,
    error: state === 'failed' ? job.failedReason : null,
    createdAt: new Date(job.timestamp).toISOString(),
    finishedAt: job.finishedOn ? new Date(job.finishedOn).toISOString() : null,
  };
}

module.exports = { run, exportReport, download, requestExport, exportStatus, REPORT_TYPES: Object.keys(REPORTS) };
