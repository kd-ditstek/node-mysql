'use strict';

const { sequelize } = require('./connection');
const logger = require('../utils/logger');

const RETRYABLE = new Set(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT']);

/**
 * Runs `fn` in a managed transaction, retrying automatically when MySQL aborts it because of
 * a deadlock or lock wait timeout (expected under heavy concurrent writes to the same rows).
 * Everything inside `fn` is rolled back on error.
 */
async function withTransaction(fn, { retries = 3, isolationLevel } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await sequelize.transaction({ isolationLevel }, fn);
    } catch (err) {
      const code = err.parent?.code || err.original?.code;
      if (!RETRYABLE.has(code) || attempt > retries) throw err;
      const delay = 20 * 2 ** attempt + Math.floor(Math.random() * 20);
      logger.warn({ code, attempt, delay }, 'Retrying transaction after lock conflict');
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}

module.exports = { withTransaction };
