'use strict';

const fs = require('node:fs');
const { Sequelize } = require('sequelize');
const env = require('../config/env');
const logger = require('../utils/logger');

/** TLS options shared by Sequelize and raw mysql2 connections. */
function sslOptions() {
  if (!env.DB_SSL) return undefined;
  return {
    rejectUnauthorized: env.DB_SSL_REJECT_UNAUTHORIZED,
    ...(env.DB_SSL_CA ? { ca: fs.readFileSync(env.DB_SSL_CA, 'utf8') } : {}),
  };
}

/**
 * Single Sequelize instance (backed by the mysql2 driver) shared by the whole app.
 * Schema changes are applied exclusively through migrations, never sequelize.sync().
 */
const sequelize = new Sequelize(env.DB_NAME, env.DB_USER, env.DB_PASSWORD, {
  host: env.DB_HOST,
  port: env.DB_PORT,
  dialect: 'mysql',
  timezone: '+00:00',
  logging: env.DB_LOGGING ? (sql, ms) => logger.debug({ sql, ms }, 'sql') : false,
  benchmark: env.DB_LOGGING,
  pool: { max: env.DB_POOL_MAX, min: env.DB_POOL_MIN, acquire: 30_000, idle: 10_000 },
  dialectOptions: {
    // Return DECIMAL columns as strings to avoid floating point surprises; services convert explicitly.
    decimalNumbers: false,
    supportBigNumbers: true,
    bigNumberStrings: false,
    dateStrings: false,
    multipleStatements: false,
    ssl: sslOptions(),
  },
  define: {
    underscored: true,
    timestamps: true,
    charset: 'utf8mb4',
    collate: 'utf8mb4_unicode_ci',
  },
});

module.exports = { sequelize, Sequelize, sslOptions };
