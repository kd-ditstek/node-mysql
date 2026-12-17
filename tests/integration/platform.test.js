'use strict';

const express = require('express');
const request = require('supertest');
const h = require('../helpers');
const { createLimiter } = require('../../src/middlewares/rate-limit');
const { errorHandler } = require('../../src/middlewares/error-handler');

describe('Platform: errors, security, health, docs', () => {
  let org;

  beforeAll(async () => {
    await h.resetDatabase();
    org = await h.createOrganization();
  });
  afterAll(() => h.closeResources());

  describe('response and error format', () => {
    test('success envelope with meta.timestamp and meta.requestId', async () => {
      const res = await h.request().get('/');
      expect(res.body).toMatchObject({ success: true, message: expect.any(String), data: expect.any(Object) });
      expect(res.body.meta).toEqual({ timestamp: expect.any(String), requestId: res.headers['x-request-id'] });
    });

    test('incoming well-formed request ids are propagated; malformed ones replaced', async () => {
      expect((await h.request().get('/').set('X-Request-Id', 'trace-1234567890')).headers['x-request-id']).toBe(
        'trace-1234567890',
      );
      expect((await h.request().get('/').set('X-Request-Id', 'bad id <script>')).headers['x-request-id']).toMatch(
        /^req_/,
      );
    });

    test('unknown routes return a structured 404', async () => {
      const res = await h.request().get('/api/v1/nope');
      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({
        success: false,
        code: 'ROUTE_NOT_FOUND',
        message: 'Route GET /api/v1/nope not found',
      });
    });

    test('malformed JSON returns 400', async () => {
      const res = await h
        .request()
        .post('/api/v1/auth/login')
        .set('Content-Type', 'application/json')
        .send('{"email":');
      expect(res.status).toBe(400);
      expect(res.body.message).toBe('Malformed JSON request body');
    });

    test('validation errors list every invalid field with its location', async () => {
      const res = await h.request().post('/api/v1/auth/register').send({ email: 'nope' });
      expect(res.status).toBe(422);
      expect(res.body.message).toBe('Validation failed');
      expect(res.body.errors).toEqual(
        expect.arrayContaining([{ field: 'email', message: 'Valid email is required', location: 'body' }]),
      );
      expect(res.body.errors.map((e) => e.field)).toEqual(
        expect.arrayContaining(['firstName', 'password', 'organizationSlug']),
      );
    });

    test('invalid path params are rejected before reaching the database', async () => {
      const { api } = await h.actor({ organization: org, role: 'admin' });
      const res = await api.get('/api/v1/users/1%20OR%201=1');
      expect(res.status).toBe(422);
    });

    test('nested query objects are not parsed (no operator injection)', async () => {
      const { api } = await h.actor({ organization: org, role: 'admin' });
      const res = await api.get('/api/v1/users?status[$ne]=active');
      expect(res.status).toBe(200); // ignored as an unknown flat key, not interpreted as an operator
    });
  });

  describe('security', () => {
    test('security headers are set and x-powered-by is hidden', async () => {
      const res = await h.request().get('/health');
      expect(res.headers['x-powered-by']).toBeUndefined();
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['strict-transport-security']).toBeDefined();
      expect(res.headers['content-security-policy']).toBeDefined();
    });

    test('CORS allows configured origins only', async () => {
      const ok = await h
        .request()
        .options('/api/v1/auth/login')
        .set('Origin', 'http://localhost:3000')
        .set('Access-Control-Request-Method', 'POST');
      expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:3000');
      const evil = await h
        .request()
        .options('/api/v1/auth/login')
        .set('Origin', 'https://evil.example')
        .set('Access-Control-Request-Method', 'POST');
      expect(evil.headers['access-control-allow-origin']).toBeUndefined();
    });

    test('rate limiter (Redis store) returns 429 with the standard envelope', async () => {
      const app = express();
      app.use(createLimiter({ name: `test-${Date.now()}`, limit: 2, windowMs: 60_000, enabled: true }));
      app.get('/', (req, res) => res.json({ ok: true }));
      app.use(errorHandler);
      const agent = request(app);
      expect((await agent.get('/')).status).toBe(200);
      expect((await agent.get('/')).status).toBe(200);
      const limited = await agent.get('/');
      expect(limited.status).toBe(429);
      expect(limited.body).toMatchObject({ success: false, code: 'TOO_MANY_REQUESTS' });
      expect(limited.headers.ratelimit).toBeDefined();
    });
  });

  describe('health, metrics and docs', () => {
    test('liveness and readiness', async () => {
      expect((await h.request().get('/health')).body).toMatchObject({ success: true, status: 'ok' });
      const ready = await h.request().get('/health/ready');
      expect(ready.status).toBe(200);
      expect(ready.body.checks.map((c) => [c.name, c.status])).toEqual([
        ['mysql', 'up'],
        ['redis', 'up'],
      ]);
    });

    test('prometheus metrics', async () => {
      await h.request().get('/health');
      const res = await h.request().get('/metrics');
      expect(res.status).toBe(200);
      expect(res.text).toContain('app_http_request_duration_seconds');
      expect(res.text).toContain('app_process_cpu_user_seconds_total');
    });

    test('OpenAPI document and Swagger UI are served', async () => {
      const spec = await h.request().get('/docs/openapi.json');
      expect(spec.status).toBe(200);
      expect(spec.body.paths['/api/v1/orders'].post.parameters.map((p) => p.name)).toContain('Idempotency-Key');
      expect((await h.request().get('/docs/')).text).toContain('swagger-ui');
    });
  });

  describe('posts (original CRUD feature)', () => {
    test('categories and posts CRUD', async () => {
      const { api } = await h.actor({ organization: org, role: 'employee' });
      const cat = await api.post('/api/v1/categories').send({ title: 'News' });
      expect(cat.status).toBe(201);
      const post = await api
        .post('/api/v1/posts')
        .send({ title: 'Hello', description: 'World', categoryId: cat.body.data.id });
      expect(post.status).toBe(201);
      expect(post.body.data.category).toMatchObject({ title: 'News' });
      const id = post.body.data.id;
      expect((await api.patch(`/api/v1/posts/${id}`).send({ title: 'Hello again' })).body.data.title).toBe(
        'Hello again',
      );
      expect((await api.get(`/api/v1/posts?categoryId=${cat.body.data.id}`)).body.data).toHaveLength(1);
      expect((await api.delete(`/api/v1/categories/${cat.body.data.id}`)).status).toBe(409);
      expect((await api.delete(`/api/v1/posts/${id}`)).status).toBe(200);
      expect((await api.delete(`/api/v1/categories/${cat.body.data.id}`)).status).toBe(200);
      expect((await api.post('/api/v1/posts').send({ title: 'x', description: 'y', categoryId: 999999 })).status).toBe(
        400,
      );
    });
  });
});
