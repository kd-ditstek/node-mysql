# Node.js + MySQL Enterprise Backend Starter

A production-oriented backend foundation for CRM, ERP, inventory, order management, SaaS and admin
portal projects. It ships with authentication, RBAC, multi-tenancy, audit logging, background jobs,
file storage, notifications, webhooks, reporting and a complete order and inventory workflow, all tested and
documented.

| | |
|---|---|
| Runtime | Node.js 22+ (LTS), Express 5, CommonJS |
| Database | MySQL 8 via Sequelize 6 + `mysql2`, migrations with Umzug |
| Auth | Passport.js (JWT strategy), Argon2id, rotating refresh tokens |
| Validation | Zod (the same schemas also generate the OpenAPI docs) |
| Infrastructure | Redis (cache, rate limits, session denylist), BullMQ (jobs) |
| Files & mail | Multer, local disk or S3-compatible storage, Nodemailer |
| Observability | Pino structured logs with request ids, Prometheus metrics, health/readiness probes |
| Quality | Jest + Supertest (unit, integration, e2e), ESLint, Prettier, GitHub Actions |

---

## Quick start

Prerequisites: Node.js 22+ and Docker.

```bash
cp .env.example .env                       # then replace JWT_ACCESS_SECRET and ENCRYPTION_KEY (see comments)
npm ci
docker compose up -d mysql redis mailpit   # MySQL :3317, Redis :6380, Mailpit :8025
npm run db:migrate
npm run db:seed
npm run dev                                # API on http://localhost:4000
```

| URL | What |
|---|---|
| http://localhost:4000/docs | Swagger UI (interactive API docs) |
| http://localhost:4000/health/ready | Readiness probe (MySQL + Redis) |
| http://localhost:4000/metrics | Prometheus metrics |
| http://localhost:8025 | Mailpit: every email the app sends locally |

To run the whole stack (API, worker, migrations, MySQL, Redis, Mailpit) in containers:

```bash
docker compose up -d --build
docker compose --profile s3 up -d s3       # optional S3-compatible storage (SeaweedFS), then:
STORAGE_DRIVER=s3 npm run storage:init    # create the bucket
```

### Demo accounts (created by `npm run db:seed`)

| Email | Password | Role |
|---|---|---|
| `superadmin@example.com` | `SuperAdmin@123` | Super Admin (platform) |
| `admin@acme.test` | `Password@123` | Admin, Acme Retail |
| `manager@acme.test` | `Password@123` | Manager, Acme Retail |
| `employee@acme.test` | `Password@123` | Employee, Acme Retail |
| `customer@acme.test` | `Password@123` | Customer, Acme Retail |
| `admin@globex.test`, `customer@globex.test` | `Password@123` | Second tenant, for isolation demos |

Demo data is never seeded in production unless `SEED_DEMO_DATA=true`. The production super admin comes
from `SEED_SUPER_ADMIN_EMAIL` / `SEED_SUPER_ADMIN_PASSWORD`.

---

## The demo workflow in 60 seconds

```bash
API=http://localhost:4000/api/v1
TOKEN=$(curl -s $API/auth/login -H 'content-type: application/json' \
  -d '{"email":"customer@acme.test","password":"Password@123"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).data.tokens.accessToken')

curl -s "$API/products?inStock=true" -H "authorization: Bearer $TOKEN"

curl -s -X POST $API/orders -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -H 'Idempotency-Key: checkout-0001' -d '{"items":[{"productId":2,"quantity":1}]}'
```

The order is created and inventory is decremented in a single MySQL transaction. The audit trail
records it, and the confirmation email is delivered by a BullMQ worker (check Mailpit). Repeating the
request with the same `Idempotency-Key` returns the original order. As `admin@acme.test`, open
`GET /api/v1/orders`, `GET /api/v1/reports/sales?format=xlsx` and `GET /api/v1/audit-logs`.

The full flow is automated in [`tests/e2e/order-workflow.test.js`](tests/e2e/order-workflow.test.js).

---

## Scripts

| Command | Description |
|---|---|
| `npm run dev` / `npm start` | API with file watching / production start |
| `npm run worker` | Background worker process (or set `RUN_WORKERS_IN_API=true` locally) |
| `npm run db:migrate` · `db:migrate:down` · `db:migrate:status` | Schema migrations |
| `npm run db:seed` · `db:seed:base` | All seed data · permissions, roles and super admin only |
| `npm run db:reset` | Revert all migrations, migrate and seed again (refuses in production) |
| `npm test` · `test:unit` · `test:integration` · `test:e2e` | Test suites (isolated `node_mysql_test` DB) |
| `npm run lint` · `format:check` | ESLint · Prettier |
| `npm run build` | Syntax check + application/OpenAPI load verification |
| `npm run docs:generate` | Regenerate `docs/openapi.json` and the Postman collection |
| `npm run audit:deps` | Fail on high/critical vulnerabilities in production dependencies |

---

## Project structure

```text
src/
├── app.js / server.js / worker.js   Express app, API process, worker process
├── config/                          env validation (zod), Passport strategy
├── database/                        connection, model registry, migrations/, seeders/, transaction helper
├── modules/<module>/                model, schemas, service, routes per business module
│   auth · users · roles · permissions · organizations · products · inventory · orders
│   reports · files · notifications · webhooks · audit-logs · posts · health · admin
├── middlewares/                     request context, authentication, authorization, validation, errors, rate limits, uploads
├── repositories/                    TenantRepository: tenant-scoped queries for every org-owned model
├── services/                        redis, cache, mailer, storage (local/S3), password hashing, metrics
├── queues/                          BullMQ queues, worker bootstrap, processors/
├── events/                          domain event bus + subscribers (webhooks, notifications)
├── validators/                      shared zod schemas
├── docs/                            OpenAPI generation from route definitions
└── utils/                           errors, responses, logger, crypto, csv, file-type, url-guard ...
tests/   unit/ · integration/ · e2e/ · helpers/ · setup/
docs/    architecture, API, auth, database, deployment and environment guides; openapi.json; postman/
```

---

## Documentation

- [Architecture](docs/architecture.md): layers, request lifecycle, events and jobs, diagrams
- [API guide](docs/api.md): conventions, response envelope, pagination, errors, examples
- [Authentication](docs/authentication.md): tokens, rotation, sessions, RBAC, tenancy
- [Database](docs/database.md): schema, ER diagram, migrations, transactions
- [Environment](docs/environment.md): every configuration variable
- [Deployment](docs/deployment.md): Docker, CI/CD, production checklist
- [Security policy](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)
- Swagger UI at `/docs`, raw spec in [`docs/openapi.json`](docs/openapi.json), Postman collection in
  [`docs/postman/collection.json`](docs/postman/collection.json)
