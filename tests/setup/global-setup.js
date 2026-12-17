'use strict';

/**
 * Runs once before the integration / e2e suites: recreates the test schema from scratch by
 * reverting and re-applying every migration (which also exercises the down migrations).
 */
module.exports = async function globalSetup() {
  require('./env');
  const env = require('../../src/config/env');
  if (!/test/.test(env.DB_NAME)) throw new Error(`Refusing to run tests against non-test database "${env.DB_NAME}"`);
  const { ensureDatabase, createMigrator } = require('../../src/database/migrator');
  const { sequelize } = require('../../src/database/connection');
  await ensureDatabase();
  const migrator = createMigrator();
  await migrator.down({ to: 0 });
  await migrator.up();
  await sequelize.close();
};
