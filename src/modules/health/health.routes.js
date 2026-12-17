'use strict';

const express = require('express');
const { sequelize } = require('../../database/connection');
const redis = require('../../services/redis');
const env = require('../../config/env');
const { register } = require('../../services/metrics');
const { safeEqual } = require('../../utils/crypto');
const pkg = require('../../../package.json');

const router = express.Router();

function withTimeout(promise, ms = 2000) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timeout after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function check(name, fn) {
  const started = Date.now();
  try {
    await withTimeout(fn());
    return { name, status: 'up', latencyMs: Date.now() - started };
  } catch (err) {
    return { name, status: 'down', latencyMs: Date.now() - started, error: err.message };
  }
}

/** Liveness: the process is running and the event loop responds. */
router.get('/health', (req, res) => {
  res.json({
    success: true,
    status: 'ok',
    version: pkg.version,
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

/** Readiness: dependencies are reachable; load balancers should only route traffic when this is 200. */
router.get('/health/ready', async (req, res) => {
  const checks = await Promise.all([
    check('mysql', () => sequelize.query('SELECT 1')),
    check('redis', async () => {
      if (!(await redis.ping())) throw new Error('unexpected PING reply');
    }),
  ]);
  const ready = checks.every((c) => c.status === 'up');
  res
    .status(ready ? 200 : 503)
    .json({ success: ready, status: ready ? 'ready' : 'not_ready', checks, timestamp: new Date().toISOString() });
});

/** Prometheus scrape endpoint, optionally protected by a bearer token. */
router.get('/metrics', async (req, res) => {
  if (!env.METRICS_ENABLED) return res.status(404).end();
  if (env.METRICS_TOKEN) {
    const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!safeEqual(token, env.METRICS_TOKEN)) return res.status(401).end();
  }
  res.set('Content-Type', register.contentType);
  return res.send(await register.metrics());
});

module.exports = router;
