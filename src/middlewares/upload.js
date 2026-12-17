'use strict';

const multer = require('multer');
const env = require('../config/env');
const { BadRequestError } = require('../utils/errors');

/**
 * Multer configured for in-memory uploads with size and declared-type limits.
 * Content is additionally verified against magic bytes in the files service.
 */
function upload({
  field = 'file',
  maxSizeMb = env.UPLOAD_MAX_FILE_SIZE_MB,
  allowedTypes = env.UPLOAD_ALLOWED_TYPES,
} = {}) {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: Math.floor(maxSizeMb * 1024 * 1024), files: 1, fields: 10, fieldSize: 64 * 1024 },
    fileFilter: (req, file, cb) => {
      if (!allowedTypes.includes(file.mimetype)) {
        return cb(new BadRequestError(`File type ${file.mimetype} is not allowed`, { code: 'UNSUPPORTED_FILE_TYPE' }));
      }
      return cb(null, true);
    },
  }).single(field);
}

module.exports = { upload };
