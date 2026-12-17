# Architecture

## Overview

```mermaid
flowchart LR
  Client[Web / mobile / partner systems] -->|HTTPS + JWT| LB[Load balancer]
  LB --> API1[API instance]
  LB --> API2[API instance]
  subgraph App["Node.js (same image)"]
    API1
    API2
    W[Worker process]
  end
  API1 & API2 & W --> MySQL[(MySQL 8)]
  API1 & API2 & W --> Redis[(Redis)]
  Redis -->|BullMQ queues| W
  W -->|SMTP| Mail[Mail server / Mailpit]
  W -->|signed HTTP POST| Hooks[Customer webhook endpoints]
  API1 & API2 & W --> Storage[(Local disk / S3)]
  Prom[Prometheus] -->|/metrics| API1 & API2
```

- **API process** (`src/server.js`) serves HTTP. It is stateless, so you can scale it horizontally.
- **Worker process** (`src/worker.js`) runs BullMQ processors: email, notification fan-out, webhooks,
  report exports and scheduled maintenance. It runs the same image with a different command.
- **MySQL** is the system of record. Every schema change goes through migrations.
- **Redis** backs the cache, distributed rate limits, the session denylist and BullMQ queues.

## Layers inside a module

```text
routes  ->  service  ->  TenantRepository / Sequelize models  ->  MySQL
  |            |
  |            +-> audit.record()      (same transaction when possible)
  |            +-> events.publish()    (dispatched after commit)
  +-> createRouter(): authenticate -> authorize(permission) -> validate(zod) -> handler
```

- **Routes** declare each endpoint once with `createRouter()` (`src/utils/router.js`). The declaration
  wires authentication, permission checks and zod validation, and registers the endpoint for the
  OpenAPI document, so the docs cannot drift from the code.
- **Services** hold business rules and transactions. They never read `req` directly. They receive the
  principal (`req.user`) and the tenant id (`req.tenantId`).
- **TenantRepository** (`src/repositories/tenant.repository.js`) adds the organization filter to every
  query for organization-owned data.

## Request lifecycle

```mermaid
sequenceDiagram
  participant C as Client
  participant M as Middleware
  participant R as Route handler
  participant S as Service
  participant DB as MySQL
  participant E as Event bus
  participant Q as BullMQ
  C->>M: HTTP request
  M->>M: request id + AsyncLocalStorage context, access log, metrics, helmet, CORS, rate limit
  M->>M: Passport JWT -> principal (cached in Redis) -> tenant resolution
  M->>M: authorize(permission) -> zod validation
  M->>R: req.validated
  R->>S: call
  S->>DB: BEGIN ... business writes + audit row ... COMMIT
  S-->>E: afterCommit: publish domain event
  E->>Q: webhook deliveries, emails, notification fan-out
  R->>C: { success, message, data, meta: { timestamp, requestId } }
```

Errors at any step reach the global error handler (`src/middlewares/error-handler.js`). It maps
application, Sequelize, Multer and body-parser errors to the standard error envelope.

## Cross-cutting concerns

| Concern | Implementation |
|---|---|
| Request context | `AsyncLocalStorage` (`utils/request-context.js`) carries `requestId`, IP, user agent, user and tenant. Logs and audit entries read it automatically. |
| Logging | Pino JSON logs with automatic `requestId`/`userId`, and redaction of passwords, tokens, secrets and auth headers. |
| Errors | `AppError` hierarchy (`utils/errors.js`). Unknown errors become a 500 without internals in production. |
| Caching | `services/cache.js`: read-through `wrap()`, plus namespaced caches with O(1) version-bump invalidation (used for product listings and auth principals). Redis failures degrade to cache misses. |
| Rate limiting | `express-rate-limit` with a Redis store, so limits are shared across instances. A stricter limiter covers credential endpoints. |
| Metrics | `prom-client`: default process metrics, HTTP latency per route template, job outcomes and durations, webhook deliveries, orders created. |

## Domain events and background jobs

Services publish events (`src/events/event-bus.js`). When a transaction is passed, the event is
dispatched only after commit, so subscribers never see rolled-back data. Subscribers
(`src/events/subscribers.js`) translate events into side effects:

| Event | Side effects |
|---|---|
| any organization-scoped event | webhook deliveries to every matching endpoint |
| `order.created` | in-app + email order confirmation to the customer |
| `order.status_changed`, `order.cancelled` | in-app notification to the customer |
| `inventory.low_stock` | fan-out job: in-app + email alert to users holding `inventory:manage` |

Queues (`src/queues`): `email`, `notifications`, `webhooks`, `reports`, `maintenance`. Defaults are
3 attempts with exponential backoff and bounded completed/failed job history. Webhook jobs use the
endpoint's own retry limit. A scheduler purges expired tokens daily at 03:00. Super admins can inspect queues at
`GET /api/v1/admin/queues` and retry failed jobs.

## Order workflow (business demonstration)

```mermaid
sequenceDiagram
  participant Cu as Customer
  participant API
  participant DB as MySQL
  participant W as Worker
  Cu->>API: POST /orders (Idempotency-Key)
  API->>DB: existing order for (org, customer, key)? -> replay
  API->>DB: BEGIN
  API->>DB: SELECT products (tenant, active)
  API->>DB: SELECT inventory ... FOR UPDATE (ascending product id)
  API->>API: validate stock, compute totals in integer cents
  API->>DB: INSERT order, order_items, UPDATE inventory, INSERT inventory_movements, INSERT audit_logs
  API->>DB: COMMIT (deadlocks retried automatically)
  API-->>W: order.created -> email job, webhook deliveries
  API->>Cu: 201 order
  W->>Cu: confirmation email
```

Guarantees, each covered by tests in `tests/integration/orders-and-inventory.test.js`:

- **No overselling.** Row locks serialize concurrent orders for the same product. A `CHECK (quantity >= 0)`
  constraint is the last line of defence.
- **All or nothing.** Any failure inside the transaction rolls back the order, items, stock and audit rows.
- **Idempotency.** A unique index on `(organization_id, customer_id, idempotency_key)` makes concurrent
  duplicates replay the original order. The same key with a different payload returns 409.
- **Cancellation** restocks under a lock exactly once.

## Extending the starter

1. Create `src/modules/<name>/` with `<name>.model.js`, `<name>.schemas.js` (or inline zod),
   `<name>.service.js` and `<name>.routes.js`.
2. Register the model and its associations in `src/database/models.js`, then add a migration in
   `src/database/migrations/`.
3. Add permissions to `src/modules/permissions/permissions.catalog.js` and grant them to roles. Run `npm run db:seed:base`.
4. Use `TenantRepository` for organization-owned data, `audit.record()` for important changes and
   `events.publish()` for side effects.
5. Mount the router in `src/routes.js`, add tests and run `npm run docs:generate`.
