'use strict';

const requestContext = require('./request-context');

function buildMeta(extra) {
  return {
    timestamp: new Date().toISOString(),
    requestId: requestContext.get().requestId,
    ...extra,
  };
}

/** Standard success envelope: { success, message, data, meta }. */
function success(res, { data = null, message = 'OK', statusCode = 200, meta } = {}) {
  return res.status(statusCode).json({ success: true, message, data, meta: buildMeta(meta) });
}

/** Paginated success envelope, pagination details live in meta.pagination. */
function paginated(res, { rows, total, page, limit }, message = 'OK') {
  return success(res, {
    data: rows,
    message,
    meta: { pagination: { page, limit, total, totalPages: Math.ceil(total / limit) || 0 } },
  });
}

/** Standard error envelope: { success:false, message, errors?, meta }. */
function failure(res, { statusCode = 500, message, code, errors }) {
  const body = { success: false, message, code };
  if (errors && errors.length) body.errors = errors;
  body.meta = buildMeta();
  return res.status(statusCode).json(body);
}

module.exports = { success, paginated, failure, buildMeta };
