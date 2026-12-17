# Deployment

## Build artefact

One Docker image (`Dockerfile`, multi-stage) is used for every role:

| Role | Command | Scaling |
|---|---|---|
| API | `node src/server.js` (default) | Horizontally, behind a load balancer |
| Worker | `node src/worker.js` | Horizontally, by queue load |
| Migrations | `node scripts/migrate.js up && node scripts/seed.js --base` | One-off job before each rollout |

The image runs as the non-root `node` user, contains production dependencies only (`npm ci --omit=dev`),
and defines a `HEALTHCHECK` on `/health`. The `verify` stage (`docker build --target verify .`) runs the
build check.

```bash
docker build -t registry.example.com/node-mysql-starter:1.0.0 .
```

## Local / staging with Docker Compose

```bash
cp .env.example .env     # set secrets
docker compose up -d --build
```

The stack has `mysql`, `redis`, `mailpit`, a one-shot `migrate` service (migrations + seeds), `api`
(port `PORT`), `worker` and, optionally, `s3` (SeaweedFS, `--profile s3`). Uploads persist in the `uploads`
volume. The api and worker start only after `migrate` completes successfully.

## CI/CD (GitHub Actions)

`.github/workflows/ci.yml` runs on every push and pull request:

1. **Lint & format**: `npm ci`, `npm run lint`, `npm run format:check`
2. **Tests** on Node 22 and 24 against MySQL 8.4 and Redis 7 service containers: unit,
   integration and end-to-end suites, plus a coverage report artifact
3. **Security**: `npm audit` of production dependencies (fails on high/critical), and GitHub
   dependency review on pull requests
4. **Build**: `npm run build`, check that `docs/openapi.json` and the Postman collection are up to date,
   then a Docker image build (not pushed)

Releases are separate and controlled. `.github/workflows/release.yml` runs only for a `vX.Y.Z` tag
or a manual dispatch, and requires the `production` GitHub environment. Configure **required reviewers**
on that environment so a person approves every release. It publishes the image to GHCR. Add your
platform-specific deploy step (ECS, Kubernetes, VM) after the approval gate, and run migrations as a
one-off task first.

Dependabot (`.github/dependabot.yml`) keeps npm packages, actions and the base image current.

## Health checks

| Endpoint | Use |
|---|---|
| `GET /health` | **Liveness**: process responsive. Restart the container if this fails |
| `GET /health/ready` | **Readiness**: MySQL and Redis reachable (2s timeout each). Route traffic only when 200 |
| `GET /metrics` | Prometheus scrape (protect with `METRICS_TOKEN` or network policy) |

Kubernetes example:

```yaml
livenessProbe: { httpGet: { path: /health, port: 4000 }, periodSeconds: 15 }
readinessProbe: { httpGet: { path: /health/ready, port: 4000 }, periodSeconds: 10, failureThreshold: 3 }
```

On `SIGTERM` the API stops accepting connections, finishes in-flight requests, closes workers,
queues, MySQL and Redis, and exits (hard timeout 15s). Keep-alive timeouts are set above typical load
balancer idle timeouts.

## Production checklist

- [ ] `NODE_ENV=production`, `LOG_PRETTY=false`, `DOCS_ENABLED=false` (or protect `/docs`)
- [ ] Unique random `JWT_ACCESS_SECRET` (≥ 48 bytes) and `ENCRYPTION_KEY` (32 bytes hex) from a secret manager
- [ ] MySQL over TLS (`DB_SSL=true`, `DB_SSL_CA`, `DB_SSL_REJECT_UNAUTHORIZED=true`), least-privilege
      runtime user, separate migration user (see [database.md](database.md#database-permissions-production))
- [ ] Redis with authentication and TLS (`rediss://`), `maxmemory-policy noeviction` (required by BullMQ),
      persistence enabled
- [ ] `TRUST_PROXY` matches your load balancer setup; HTTPS terminates at the edge
- [ ] `CORS_ORIGINS` lists only your front-end origins
- [ ] `WEBHOOK_ALLOW_PRIVATE_URLS=false`
- [ ] `STORAGE_DRIVER=s3` with a private bucket (block public access, SSE enabled)
- [ ] Real SMTP provider with SPF/DKIM for `MAIL_FROM`
- [ ] Worker service deployed (`RUN_WORKERS_IN_API=false`)
- [ ] `SEED_SUPER_ADMIN_EMAIL/PASSWORD` set for the first deploy, then removed. Change the password after first login
- [ ] `/metrics` scraped and alerts set on 5xx rate, p95 latency, failed jobs and readiness
- [ ] Database backups and restore drills
- [ ] Log shipping (stdout JSON) to your log platform. Search by `requestId`

## Scaling notes

- The API is stateless: sessions live in MySQL, and the denylist, cache and rate limits live in Redis.
- BullMQ guarantees each job is processed by one worker. Add workers for throughput.
- The connection pool is per process: `instances × DB_POOL_MAX` must stay below MySQL `max_connections`.
- Report exports run in the worker, which keeps heavy work off the request path.
