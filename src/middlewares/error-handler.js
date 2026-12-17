'use strict';

const multer = require('multer');
const {
  BaseError: SequelizeBaseError,
  UniqueConstraintError,
  ForeignKeyConstraintError,
  ValidationError: SequelizeValidationError,
  ConnectionError,
  TimeoutError,
  DatabaseError,
} = require('sequelize');
const env = require('../config/env');
const logger = require('../utils/logger');
const { failure } = require('../utils/response');
const {
  AppError,
  BadRequestError,
  ConflictError,
  ValidationError,
  PayloadTooLargeError,
  ServiceUnavailableError,
} = require('../utils/errors');

const toCamel = (s) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

/** Maps library errors (Sequelize, Multer, body-parser) to application errors. */
function normalize(err) {
  if (err instanceof AppError) return err;

  if (err instanceof UniqueConstraintError) {
    const fields = Object.keys(err.fields || {}).map(toCamel);
    return new ConflictError('A record with the same value already exists', {
      errors: fields.map((field) => ({ field, message: `${field} must be unique` })),
      cause: err,
    });
  }
  if (err instanceof ForeignKeyConstraintError) {
    return new ConflictError('The operation conflicts with related records', { cause: err });
  }
  if (err instanceof SequelizeValidationError) {
    return new ValidationError(err.errors.map((e) => ({ field: e.path, message: e.message })));
  }
  if (err instanceof ConnectionError || err instanceof TimeoutError) {
    return new ServiceUnavailableError('Database is temporarily unavailable');
  }
  if (err instanceof DatabaseError && err.parent?.code === 'ER_CHECK_CONSTRAINT_VIOLATED') {
    return new ConflictError('The operation would violate a data integrity rule');
  }
  if (err instanceof DatabaseError && err.parent?.code === 'ER_LOCK_DEADLOCK') {
    return new ConflictError('The resource is busy, please retry', { code: 'RETRYABLE_CONFLICT' });
  }

  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') return new PayloadTooLargeError('File exceeds the maximum allowed size');
    return new BadRequestError(`Upload error: ${err.message}`);
  }

  // body-parser / express.json errors
  if (err.type === 'entity.parse.failed') return new BadRequestError('Malformed JSON request body');
  if (err.type === 'entity.too.large') return new PayloadTooLargeError('Request body too large');
  if (err.status && err.status >= 400 && err.status < 500 && err.expose) {
    return new AppError(err.message, { statusCode: err.status, code: 'BAD_REQUEST' });
  }

  return null; // unknown / programmer error
}

function errorHandler(err, req, res, next) {
  const appErr = normalize(err);

  if (!appErr) {
    logger.error({ err }, 'Unhandled error');
    return failure(res, {
      statusCode: 500,
      code: 'INTERNAL_ERROR',
      message: env.isProduction ? 'Internal server error' : err.message || 'Internal server error',
    });
  }

  const log = appErr.statusCode >= 500 ? logger.error.bind(logger) : logger.debug.bind(logger);
  log(
    { err: appErr.statusCode >= 500 || err instanceof SequelizeBaseError ? err : undefined, code: appErr.code },
    appErr.message,
  );

  return failure(res, {
    statusCode: appErr.statusCode,
    code: appErr.code,
    message: appErr.message,
    errors: appErr.errors,
  });
}

module.exports = { errorHandler, normalize };
