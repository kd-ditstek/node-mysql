'use strict';

const crypto = require('node:crypto');
const path = require('node:path');
const { Op } = require('sequelize');
const { sequelize, File } = require('../../database/models');
const storage = require('../../services/storage');
const { TenantRepository } = require('../../repositories/tenant.repository');
const audit = require('../audit-logs/audit.service');
const fileType = require('../../utils/file-type');
const { can } = require('../../middlewares/authorize');
const { BadRequestError, NotFoundError } = require('../../utils/errors');
const logger = require('../../utils/logger');

const repo = new TenantRepository(File, {
  entityName: 'File',
  searchFields: ['originalName'],
  sortable: ['createdAt', 'size', 'originalName'],
});

const EXTENSIONS = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
  'text/csv': '.csv',
  'text/plain': '.txt',
  'application/json': '.json',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
};

/** Strips paths and control characters from client-supplied names. */
function sanitizeName(name) {
  const base = path
    .basename(String(name || 'file'))
    .replace(/[\u0000-\u001f\u007f"\\/<>:|?*]/g, '_')
    .trim();
  return (base || 'file').slice(0, 255);
}

/** Private files are visible to their uploader and to users allowed to manage files. */
function visibilityWhere(user) {
  if (can(user, 'files:delete')) return {};
  return { [Op.or]: [{ visibility: 'organization' }, { uploadedBy: user.id }] };
}

/**
 * Stores a buffer and records its metadata. Used both by HTTP uploads and by background jobs
 * (e.g. generated report exports).
 */
async function store({
  organizationId,
  userId,
  buffer,
  originalName,
  mimeType,
  visibility = 'organization',
  entity,
  entityId,
  metadata,
}) {
  const now = new Date();
  const key = [
    `org-${organizationId ?? 'platform'}`,
    now.getUTCFullYear(),
    String(now.getUTCMonth() + 1).padStart(2, '0'),
    `${crypto.randomUUID()}${EXTENSIONS[mimeType] || ''}`,
  ].join('/');
  const driver = storage.driver();
  await driver.put(key, buffer, { contentType: mimeType });

  try {
    return await sequelize.transaction(async (transaction) => {
      const file = await File.create(
        {
          organizationId,
          uploadedBy: userId,
          originalName: sanitizeName(originalName),
          mimeType,
          size: buffer.length,
          checksum: crypto.createHash('sha256').update(buffer).digest('hex'),
          storageDriver: driver.name,
          storageKey: key,
          visibility,
          entity,
          entityId: entityId != null ? String(entityId) : null,
          metadata,
        },
        { transaction },
      );
      await audit.record({
        action: audit.ACTIONS.CREATE,
        entity: 'file',
        entityId: file.id,
        organizationId,
        userId,
        metadata: { name: file.originalName, mimeType, size: file.size },
        transaction,
      });
      return file;
    });
  } catch (err) {
    await driver.delete(key).catch(() => {}); // don't leave orphaned objects behind
    throw err;
  }
}

async function upload(user, tenantId, file, fields) {
  const organizationId = repo.requireTenant(tenantId);
  if (!file)
    throw new BadRequestError('No file uploaded (multipart field "file")', {
      errors: [{ field: 'file', message: 'File is required' }],
    });
  if (file.size === 0) throw new BadRequestError('Uploaded file is empty');
  if (!fileType.matchesDeclaredType(file.buffer, file.mimetype)) {
    throw new BadRequestError('File content does not match its declared type', { code: 'FILE_TYPE_MISMATCH' });
  }
  const stored = await store({
    organizationId,
    userId: user.id,
    buffer: file.buffer,
    originalName: file.originalname,
    mimeType: file.mimetype,
    ...fields,
  });
  return File.findByPk(stored.id);
}

async function list(user, tenantId, query) {
  const where = { ...visibilityWhere(user) };
  if (query.entity) where.entity = query.entity;
  if (query.entityId) where.entityId = query.entityId;
  if (query.mimeType) where.mimeType = query.mimeType;
  return repo.paginate(tenantId, query, { where });
}

async function get(user, tenantId, id) {
  return repo.findById(tenantId, id, { where: visibilityWhere(user) });
}

/** Returns metadata plus a readable stream of the content. */
async function download(user, tenantId, id) {
  const meta = await get(user, tenantId, id);
  const file = await File.scope('withStorage').findByPk(meta.id);
  try {
    const stream = await storage.driver(file.storageDriver).get(file.storageKey);
    return { file: meta, stream };
  } catch (err) {
    logger.error({ err, fileId: id }, 'Stored file content is missing');
    throw new NotFoundError('File content');
  }
}

async function updateMetadata(user, tenantId, id, data) {
  const file = await get(user, tenantId, id);
  const changes = { ...data };
  if (changes.originalName) changes.originalName = sanitizeName(changes.originalName);
  if (changes.entityId != null) changes.entityId = String(changes.entityId);
  await file.update(changes);
  await audit.record({
    action: audit.ACTIONS.UPDATE,
    entity: 'file',
    entityId: id,
    organizationId: file.organizationId,
    metadata: { changes: Object.keys(changes) },
  });
  return file;
}

async function remove(user, tenantId, id) {
  const meta = await get(user, tenantId, id);
  const file = await File.scope('withStorage').findByPk(meta.id);
  await file.destroy();
  await storage
    .driver(file.storageDriver)
    .delete(file.storageKey)
    .catch((err) => logger.error({ err, fileId: id }, 'Failed to delete stored object'));
  await audit.record({
    action: audit.ACTIONS.DELETE,
    entity: 'file',
    entityId: id,
    organizationId: file.organizationId,
    metadata: { name: file.originalName },
  });
}

module.exports = { store, upload, list, get, download, updateMetadata, remove, sanitizeName };
