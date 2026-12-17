'use strict';

const { createRouter } = require('../../utils/router');
const { success } = require('../../utils/response');
const { z } = require('../../validators/common');
const queues = require('../../queues');
const { NotFoundError } = require('../../utils/errors');

const r = createRouter({ basePath: '/admin', tag: 'Admin' });
const queueParams = z.object({ name: z.enum(Object.values(queues.QUEUES)) });

r.get('/queues', { summary: 'Background job counts per queue', permission: 'queues:monitor' }, async (req, res) => {
  success(res, { message: 'Queue stats fetched successfully', data: await queues.stats() });
});

r.get(
  '/queues/:name/jobs',
  {
    summary: 'Recent jobs of a queue by state',
    permission: 'queues:monitor',
    params: queueParams,
    query: z.object({
      state: z.enum(['failed', 'completed', 'waiting', 'active', 'delayed']).default('failed'),
      limit: z.coerce.number().int().min(1).max(100).default(20),
    }),
  },
  async (req, res) => {
    const { state, limit } = req.validated.query;
    const jobs = await queues.getQueue(req.validated.params.name).getJobs([state], 0, limit - 1);
    success(res, {
      message: 'Jobs fetched successfully',
      data: jobs.filter(Boolean).map((j) => ({
        id: j.id,
        name: j.name,
        attemptsMade: j.attemptsMade,
        failedReason: j.failedReason,
        timestamp: new Date(j.timestamp).toISOString(),
        finishedOn: j.finishedOn ? new Date(j.finishedOn).toISOString() : null,
      })),
    });
  },
);

r.post(
  '/queues/:name/jobs/:jobId/retry',
  {
    summary: 'Retry a failed job',
    permission: 'queues:monitor',
    params: queueParams.extend({ jobId: z.string().max(100) }),
  },
  async (req, res) => {
    const job = await queues.getQueue(req.validated.params.name).getJob(req.validated.params.jobId);
    if (!job) throw new NotFoundError('Job');
    await job.retry('failed');
    success(res, { message: 'Job re-queued' });
  },
);

module.exports = r;
