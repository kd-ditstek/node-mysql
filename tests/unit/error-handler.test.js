'use strict';

const multer = require('multer');
const { UniqueConstraintError, ForeignKeyConstraintError, ConnectionError } = require('sequelize');
const { normalize, errorHandler } = require('../../src/middlewares/error-handler');
const { NotFoundError, ValidationError } = require('../../src/utils/errors');
const requestContext = require('../../src/utils/request-context');

function mockRes() {
  return {
    statusCode: 0,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

describe('error normalisation', () => {
  test('maps library errors to HTTP semantics', () => {
    expect(normalize(new UniqueConstraintError({ fields: { email: 'x' } })).statusCode).toBe(409);
    expect(normalize(new UniqueConstraintError({ fields: { email: 'x' } })).errors[0].field).toBe('email');
    expect(normalize(new ForeignKeyConstraintError({})).statusCode).toBe(409);
    expect(normalize(new ConnectionError(new Error('down'))).statusCode).toBe(503);
    expect(normalize(new multer.MulterError('LIMIT_FILE_SIZE')).statusCode).toBe(413);
    expect(normalize(Object.assign(new Error('bad json'), { type: 'entity.parse.failed' })).statusCode).toBe(400);
    expect(normalize(new Error('boom'))).toBeNull();
  });

  test('responds with the standard error envelope including the request id', () => {
    const res = mockRes();
    requestContext.run({ requestId: 'req_test_123' }, () =>
      errorHandler(new ValidationError([{ field: 'email', message: 'Valid email is required' }]), {}, res, () => {}),
    );
    expect(res.statusCode).toBe(422);
    expect(res.body).toEqual({
      success: false,
      message: 'Validation failed',
      code: 'VALIDATION_ERROR',
      errors: [{ field: 'email', message: 'Valid email is required' }],
      meta: { timestamp: expect.any(String), requestId: 'req_test_123' },
    });
  });

  test('unknown errors become a 500 without leaking internals in the envelope shape', () => {
    const res = mockRes();
    errorHandler(new Error('db password is hunter2'), {}, res, () => {});
    expect(res.statusCode).toBe(500);
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe('INTERNAL_ERROR');
  });

  test('operational errors keep their status and code', () => {
    const res = mockRes();
    errorHandler(new NotFoundError('User'), {}, res, () => {});
    expect(res.statusCode).toBe(404);
    expect(res.body.message).toBe('User not found');
  });
});
