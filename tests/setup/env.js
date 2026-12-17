'use strict';

/**
 * Test environment. Uses an isolated database (node_mysql_test), a separate Redis logical
 * database and distinct key/queue prefixes, so tests never touch development or production data.
 * Any value can be overridden from the outside (CI sets DB_* and REDIS_URL).
 */
const defaults = {
  NODE_ENV: 'test',
  DB_HOST: '127.0.0.1',
  DB_PORT: '3317',
  DB_USER: 'app',
  DB_PASSWORD: 'app_password',
  DB_NAME: 'node_mysql_test',
  DB_SSL: 'true',
  DB_SSL_REJECT_UNAUTHORIZED: 'false',
  REDIS_URL: 'redis://127.0.0.1:6380/1',
  REDIS_KEY_PREFIX: 'nms-test:',
  QUEUE_PREFIX: 'nms-test-queue',
  JWT_ACCESS_SECRET: 'test-secret-that-is-definitely-longer-than-32-characters',
  ENCRYPTION_KEY: 'a'.repeat(64),
  RATE_LIMIT_ENABLED: 'false',
  AUTH_REQUIRE_ACTIVATION: 'false',
  STORAGE_DRIVER: 'local',
  STORAGE_LOCAL_PATH: 'storage/test-uploads',
  UPLOAD_MAX_FILE_SIZE_MB: '1',
  WEBHOOK_ALLOW_PRIVATE_URLS: 'true',
  WEBHOOK_RETRY_BASE_DELAY_MS: '50',
  WEBHOOK_TIMEOUT_MS: '2000',
  MAIL_HOST: '127.0.0.1',
  MAIL_PORT: '1025',
  DOCS_ENABLED: 'true',
  RUN_WORKERS_IN_API: 'false',
  LOG_LEVEL: 'silent',
};

process.env.NODE_ENV = 'test';
for (const [key, value] of Object.entries(defaults)) {
  if (process.env[key] === undefined || key === 'NODE_ENV') process.env[key] = value;
}
// Test-only overrides use a TEST_ prefix so a developer's .env cannot leak into tests.
for (const key of Object.keys(defaults)) {
  if (process.env[`TEST_${key}`]) process.env[key] = process.env[`TEST_${key}`];
}
