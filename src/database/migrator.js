'use strict';

const path = require('node:path');
const mysql = require('mysql2/promise');
const { Umzug, SequelizeStorage } = require('umzug');
const { Sequelize } = require('sequelize');
const env = require('../config/env');
const logger = require('../utils/logger');
const { sequelize, sslOptions } = require('./connection');

function createMigrator(instance = sequelize) {
  return new Umzug({
    migrations: {
      glob: ['migrations/*.js', { cwd: __dirname }],
      resolve: ({ name, path: file, context }) => {
        const migration = require(file);
        return {
          name,
          up: async () => migration.up(context, Sequelize),
          down: async () => migration.down(context, Sequelize),
        };
      },
    },
    context: instance.getQueryInterface(),
    storage: new SequelizeStorage({ sequelize: instance, tableName: 'schema_migrations' }),
    logger: {
      info: (m) => logger.info(m),
      warn: (m) => logger.warn(m),
      error: (m) => logger.error(m),
      debug: () => {},
    },
  });
}

function createSeeder() {
  return new Umzug({
    migrations: {
      glob: ['seeders/*.js', { cwd: __dirname }],
      resolve: ({ name, path: file }) => {
        const seeder = require(file);
        return { name, up: async () => seeder.up(), down: async () => (seeder.down ? seeder.down() : undefined) };
      },
    },
    // Seeders are idempotent and re-runnable, so we don't record them.
    storage: { executed: async () => [], logMigration: async () => {}, unlogMigration: async () => {} },
    logger: {
      info: (m) => logger.info(m),
      warn: (m) => logger.warn(m),
      error: (m) => logger.error(m),
      debug: () => {},
    },
  });
}

/** Creates the configured database when it does not exist (development / test convenience). */
async function ensureDatabase(name = env.DB_NAME) {
  if (!/^[\w-]+$/.test(name)) throw new Error(`Unsafe database name: ${name}`);
  const conn = await mysql.createConnection({
    host: env.DB_HOST,
    port: env.DB_PORT,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    ssl: sslOptions(),
  });
  try {
    await conn.query(`CREATE DATABASE IF NOT EXISTS \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  } finally {
    await conn.end();
  }
}

module.exports = { createMigrator, createSeeder, ensureDatabase, migrationsDir: path.join(__dirname, 'migrations') };
