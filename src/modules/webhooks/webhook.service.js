'use strict';

const crypto = require('node:crypto');
const env = require('../../config/env');
const { WebhookEndpoint, WebhookDelivery } = require('../../database/models');
const { TenantRepository } = require('../../repositories/tenant.repository');
const { encrypt, decrypt, randomToken } = require('../../utils/crypto');
const { assertSafeUrl } = require('../../utils/url-guard');
const { webhookDeliveries } = require('../../services/metrics');
const signature = require('./signature');
const audit = require('../audit-logs/audit.service');
const events = require('../../events/event-bus');
const queues = require('../../queues');
const logger = require('../../utils/logger');
const { NotFoundError, BadRequestError } = require('../../utils/errors');
const { toFindOptions } = require('../../utils/pagination');

const SUBSCRIBABLE_EVENTS = Object.values(events.EVENTS);
const TEST_EVENT = 'webhook.test';

const repo = new TenantRepository(WebhookEndpoint, {
  entityName: 'Webhook endpoint',
  sortable: ['createdAt', 'url'],
  searchFields: ['url', 'description'],
});

const newSecret = () => `whsec_${randomToken(32)}`;

function validateEvents(list) {
  const unknown = list.filter((e) => e !== '*' && !SUBSCRIBABLE_EVENTS.includes(e));
  if (unknown.length) {
    throw new BadRequestError('Unknown events', {
      errors: unknown.map((e) => ({ field: 'events', message: `Unknown event ${e}` })),
    });
  }
}

async function list(tenantId, query) {
  return repo.paginate(tenantId, query, { where: query.isActive !== undefined ? { isActive: query.isActive } : {} });
}

async function get(tenantId, id) {
  return repo.findById(tenantId, id);
}

/** Registers an endpoint. The signing secret is returned exactly once and stored encrypted. */
async function create(actor, tenantId, data) {
  const organizationId = repo.requireTenant(tenantId);
  validateEvents(data.events);
  await assertSafeUrl(data.url);
  const secret = newSecret();
  const endpoint = await WebhookEndpoint.create({
    organizationId,
    url: data.url,
    description: data.description,
    events: [...new Set(data.events)],
    isActive: data.isActive ?? true,
    maxRetries: data.maxRetries ?? env.WEBHOOK_DEFAULT_MAX_RETRIES,
    secretEncrypted: encrypt(secret),
    createdBy: actor.id,
  });
  await audit.record({
    action: audit.ACTIONS.CREATE,
    entity: 'webhook_endpoint',
    entityId: endpoint.id,
    organizationId,
    metadata: { url: data.url, events: data.events },
  });
  return { ...endpoint.toJSON(), secret };
}

async function update(tenantId, id, data) {
  const endpoint = await get(tenantId, id);
  if (data.events) validateEvents(data.events);
  if (data.url) await assertSafeUrl(data.url);
  const before = endpoint.get({ plain: true, clone: true });
  await endpoint.update(data);
  await audit.record({
    action: audit.ACTIONS.UPDATE,
    entity: 'webhook_endpoint',
    entityId: id,
    organizationId: endpoint.organizationId,
    metadata: { changes: audit.diff(before, data) },
  });
  return endpoint;
}

async function rotateSecret(tenantId, id) {
  const endpoint = await get(tenantId, id);
  const secret = newSecret();
  await WebhookEndpoint.update({ secretEncrypted: encrypt(secret) }, { where: { id: endpoint.id } });
  await audit.record({
    action: audit.ACTIONS.UPDATE,
    entity: 'webhook_endpoint',
    entityId: id,
    organizationId: endpoint.organizationId,
    metadata: { secretRotated: true },
  });
  return { ...endpoint.toJSON(), secret };
}

async function remove(tenantId, id) {
  const endpoint = await get(tenantId, id);
  await endpoint.destroy();
  await audit.record({
    action: audit.ACTIONS.DELETE,
    entity: 'webhook_endpoint',
    entityId: id,
    organizationId: endpoint.organizationId,
    metadata: { url: endpoint.url },
  });
}

/** Creates a delivery record and enqueues it with the endpoint's retry policy. */
async function scheduleDelivery(endpoint, envelope) {
  const maxAttempts = endpoint.maxRetries + 1;
  const delivery = await WebhookDelivery.create({
    endpointId: endpoint.id,
    organizationId: endpoint.organizationId,
    eventId: envelope.id,
    event: envelope.event,
    payload: envelope,
    status: 'pending',
    maxAttempts,
  });
  await queues.enqueue(
    queues.QUEUES.WEBHOOKS,
    'deliver',
    { deliveryId: delivery.id },
    {
      jobId: `delivery-${delivery.id}-${Date.now()}`,
      attempts: maxAttempts,
      backoff: { type: 'exponential', delay: env.WEBHOOK_RETRY_BASE_DELAY_MS },
    },
  );
  return delivery;
}

/** Event bus subscriber: fans an event out to every matching active endpoint of the organization. */
async function dispatch(envelope) {
  if (!envelope.organizationId) return [];
  const endpoints = await WebhookEndpoint.findAll({
    where: { organizationId: envelope.organizationId, isActive: true },
  });
  const matching = endpoints.filter((e) => e.events.includes('*') || e.events.includes(envelope.event));
  return Promise.all(matching.map((e) => scheduleDelivery(e, envelope)));
}

async function sendTest(tenantId, id) {
  const endpoint = await get(tenantId, id);
  return scheduleDelivery(endpoint, {
    id: crypto.randomUUID(),
    event: TEST_EVENT,
    organizationId: endpoint.organizationId,
    occurredAt: new Date().toISOString(),
    data: { message: 'This is a test webhook delivery' },
  });
}

async function listDeliveries(tenantId, endpointId, query) {
  await get(tenantId, endpointId);
  const { page, limit, findOptions } = toFindOptions(query, ['createdAt'], 'createdAt');
  const where = { endpointId };
  if (query.status) where.status = query.status;
  if (query.event) where.event = query.event;
  const { rows, count } = await WebhookDelivery.findAndCountAll({ ...findOptions, where });
  return { rows, total: count, page, limit };
}

async function getDelivery(tenantId, deliveryId) {
  const delivery = await WebhookDelivery.findOne({
    where: { id: deliveryId, ...(tenantId ? { organizationId: tenantId } : {}) },
  });
  if (!delivery) throw new NotFoundError('Webhook delivery');
  return delivery;
}

/** Manually re-sends a delivery (e.g. after fixing the receiving endpoint). */
async function redeliver(tenantId, deliveryId) {
  const original = await getDelivery(tenantId, deliveryId);
  const endpoint = await WebhookEndpoint.findByPk(original.endpointId);
  if (!endpoint) throw new NotFoundError('Webhook endpoint');
  return scheduleDelivery(endpoint, original.payload);
}

/**
 * Performs one delivery attempt (called by the webhooks queue worker).
 * Throws on failure so BullMQ retries with exponential backoff; marks the delivery as failed
 * after the last attempt.
 * @returns {Promise<{status: string}>}
 */
async function deliver(deliveryId, { attemptsMade = 0 } = {}) {
  const delivery = await WebhookDelivery.findByPk(deliveryId);
  if (!delivery) return { status: 'missing' };
  if (delivery.status === 'succeeded') return { status: 'succeeded' };

  const endpoint = await WebhookEndpoint.scope('withSecret').findByPk(delivery.endpointId);
  const attempt = attemptsMade + 1;
  const isLast = attempt >= delivery.maxAttempts;

  if (!endpoint || !endpoint.isActive) {
    await delivery.update({ status: 'failed', attempts: attempt, error: 'Endpoint deleted or disabled' });
    return { status: 'failed', final: true };
  }

  const body = JSON.stringify(delivery.payload);
  const { header, timestamp } = signature.sign(decrypt(endpoint.secretEncrypted), body);
  const started = Date.now();
  let responseStatus = null;
  let responseBody = null;
  let error = null;

  try {
    await assertSafeUrl(endpoint.url); // re-checked at send time (DNS may have changed)
    const res = await fetch(endpoint.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': `${env.APP_NAME.replace(/\s+/g, '-')}-Webhooks/1.0`,
        'X-Webhook-Id': String(delivery.id),
        'X-Webhook-Event': delivery.event,
        'X-Webhook-Event-Id': delivery.eventId,
        'X-Webhook-Timestamp': String(timestamp),
        'X-Webhook-Signature': header,
      },
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(env.WEBHOOK_TIMEOUT_MS),
    });
    responseStatus = res.status;
    responseBody = (await res.text().catch(() => '')).slice(0, 1000);
    if (!res.ok) error = `Endpoint responded with HTTP ${res.status}`;
  } catch (err) {
    error =
      err.name === 'TimeoutError' ? `Timed out after ${env.WEBHOOK_TIMEOUT_MS}ms` : String(err.message).slice(0, 500);
  }

  const durationMs = Date.now() - started;
  if (!error) {
    await delivery.update({
      status: 'succeeded',
      attempts: attempt,
      responseStatus,
      responseBody,
      error: null,
      durationMs,
      deliveredAt: new Date(),
      nextRetryAt: null,
    });
    webhookDeliveries.inc({ status: 'succeeded' });
    return { status: 'succeeded' };
  }

  const backoff = env.WEBHOOK_RETRY_BASE_DELAY_MS * 2 ** (attempt - 1);
  await delivery.update({
    status: isLast ? 'failed' : 'retrying',
    attempts: attempt,
    responseStatus,
    responseBody,
    error,
    durationMs,
    nextRetryAt: isLast ? null : new Date(Date.now() + backoff),
  });
  webhookDeliveries.inc({ status: isLast ? 'failed' : 'retrying' });
  logger.warn({ deliveryId, attempt, error }, 'Webhook delivery failed');
  const failure = new Error(error);
  failure.final = isLast;
  throw failure;
}

module.exports = {
  SUBSCRIBABLE_EVENTS,
  list,
  get,
  create,
  update,
  rotateSecret,
  remove,
  dispatch,
  sendTest,
  listDeliveries,
  getDelivery,
  redeliver,
  deliver,
};
