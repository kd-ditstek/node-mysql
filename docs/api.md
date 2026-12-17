# API guide

Base URL: `http://localhost:4000/api/v1` (`API_PREFIX`). Interactive documentation: `/docs`.
The machine-readable spec is in [`openapi.json`](openapi.json) and the Postman collection is in
[`postman/collection.json`](postman/collection.json). Both are generated from the route definitions
by `npm run docs:generate`.

## Conventions

| Topic | Convention |
|---|---|
| Format | JSON request and response bodies (`Content-Type: application/json`), UTF-8 |
| Auth | `Authorization: Bearer <accessToken>` on every endpoint except the public `/auth/*` ones |
| Tenant | Implicit from the token. Super admins may send `X-Organization-Id: <id>` |
| Tracing | Every response carries `X-Request-Id`. Send your own (8-64 chars `[A-Za-z0-9_.:-]`) to correlate logs |
| Money | Decimal strings with 2 decimals (`"19.99"`), never floats |
| Dates | ISO 8601 UTC (`2026-12-17T10:00:00.000Z`). Filters accept `YYYY-MM-DD` or full timestamps |
| IDs | Positive integers. Session ids and event ids are UUIDs |
| Idempotency | `POST /orders` requires an `Idempotency-Key` header |

## Response envelope

Success:

```json
{
  "success": true,
  "message": "User fetched successfully",
  "data": { "id": 101, "firstName": "John", "email": "john@example.com" },
  "meta": { "timestamp": "2026-12-17T10:00:00.000Z", "requestId": "req_5f1c2b7e-1c4e-4d27-9a59-0f3d1d2c7a10" }
}
```

Paginated lists add `meta.pagination`:

```json
"meta": {
  "timestamp": "...", "requestId": "...",
  "pagination": { "page": 1, "limit": 20, "total": 57, "totalPages": 3 }
}
```

Errors:

```json
{
  "success": false,
  "message": "Validation failed",
  "code": "VALIDATION_ERROR",
  "errors": [{ "field": "email", "message": "Valid email is required", "location": "body" }],
  "meta": { "timestamp": "2026-12-17T10:00:00.000Z", "requestId": "req_..." }
}
```

## Status codes and error codes

| HTTP | `code` | When |
|---|---|---|
| 400 | `BAD_REQUEST`, `IDEMPOTENCY_KEY_REQUIRED`, `ORGANIZATION_REQUIRED`, `INVALID_TOKEN`, `FILE_TYPE_MISMATCH`, `UNSUPPORTED_FILE_TYPE`, `INVALID_STATUS_TRANSITION` | Malformed or semantically invalid request |
| 401 | `UNAUTHORIZED`, `TOKEN_EXPIRED`, `INVALID_CREDENTIALS`, `INVALID_REFRESH_TOKEN`, `REFRESH_TOKEN_REUSED`, `REFRESH_TOKEN_REVOKED`, `REFRESH_TOKEN_EXPIRED` | Missing or invalid credentials |
| 403 | `FORBIDDEN`, `ACCOUNT_NOT_ACTIVATED`, `ACCOUNT_DISABLED`, `ORGANIZATION_DISABLED` | Authenticated but not allowed |
| 404 | `NOT_FOUND`, `ROUTE_NOT_FOUND` | Unknown resource. Also returned for records of another tenant |
| 409 | `CONFLICT`, `INSUFFICIENT_STOCK`, `IDEMPOTENCY_KEY_REUSED`, `RETRYABLE_CONFLICT` | State conflict, duplicates |
| 413 | `PAYLOAD_TOO_LARGE` | Body or upload too large |
| 422 | `VALIDATION_ERROR` | Input failed validation, with field errors in `errors[]` |
| 423 | `ACCOUNT_LOCKED` | Too many failed logins |
| 429 | `TOO_MANY_REQUESTS` | Rate limited (see `RateLimit` / `Retry-After` headers) |
| 500 | `INTERNAL_ERROR` | Unexpected error (logged with the request id) |
| 503 | `SERVICE_UNAVAILABLE` | Database unavailable |

## Lists: pagination, sorting, search, filters

Every list endpoint accepts:

| Param | Default | Notes |
|---|---|---|
| `page` | 1 | 1-based |
| `limit` | 20 | max 100 |
| `sortBy` | `createdAt` | Whitelisted per endpoint (see Swagger). Anything else returns 422 |
| `sortOrder` | `desc` | `asc` / `desc` |
| `search` | | Free-text over the endpoint's search fields (e.g. users: name/email; products: name/SKU) |

Plus endpoint-specific filters, for example `GET /users?status=active&role=manager`,
`GET /products?minPrice=10&inStock=true`, `GET /orders?status=confirmed&from=2026-12-01&to=2026-12-31`,
`GET /audit-logs?entity=order&action=create&userId=5`.

## Endpoint overview

| Module | Endpoints |
|---|---|
| Auth | `POST /auth/register` `activate` `resend-activation` `login` `refresh` `logout` `forgot-password` `reset-password` `change-password`, `GET /auth/me`, `GET/DELETE /auth/sessions[/:sessionId]` |
| Users | `GET/POST /users`, `GET/PATCH/DELETE /users/:id`, `PATCH /users/:id/status`, `PUT /users/:id/roles`, `GET/PATCH /users/me/profile` |
| Roles & permissions | `GET/POST /roles`, `GET/PATCH/DELETE /roles/:id`, `PUT /roles/:id/permissions`, `GET /permissions` |
| Organizations | `GET/POST /organizations`, `GET /organizations/current`, `GET/PATCH/DELETE /organizations/:id`, `PATCH /organizations/:id/status`, `GET/POST /organizations/:id/users`, `DELETE /organizations/:id/users/:userId`, `POST/DELETE /organizations/:id/admins/:userId` |
| Products | `GET/POST /products`, `GET/PATCH/DELETE /products/:id` |
| Inventory | `GET /inventory`, `GET/PATCH /inventory/:productId`, `POST /inventory/:productId/adjust`, `GET /inventory/:productId/movements` |
| Orders | `GET/POST /orders`, `GET /orders/:id`, `PATCH /orders/:id/status`, `POST /orders/:id/cancel` |
| Reports | `GET /reports`, `GET /reports/:type?format=json\|csv\|xlsx\|pdf`, `POST /reports/:type/exports`, `GET /reports/exports/:jobId` |
| Files | `POST /files` (multipart), `GET /files`, `GET/PATCH/DELETE /files/:id`, `GET /files/:id/download` |
| Notifications | `GET /notifications`, `GET /notifications/unread-count`, `PATCH /notifications/read-all`, `PATCH /notifications/:id/read\|unread`, `POST /notifications`, `GET /notifications/history` |
| Webhooks | `GET /webhooks/events`, `GET/POST /webhooks`, `GET/PATCH/DELETE /webhooks/:id`, `POST /webhooks/:id/rotate-secret\|test`, `GET /webhooks/:id/deliveries`, `GET /webhooks/deliveries/:deliveryId`, `POST /webhooks/deliveries/:deliveryId/redeliver` |
| Audit logs | `GET /audit-logs`, `GET /audit-logs/:id` |
| Posts | `GET/POST /categories`, `PATCH/DELETE /categories/:id`, `GET/POST /posts`, `GET/PATCH/DELETE /posts/:id` |
| Admin | `GET /admin/queues`, `GET /admin/queues/:name/jobs`, `POST /admin/queues/:name/jobs/:jobId/retry` |
| Ops (no prefix) | `GET /health`, `GET /health/ready`, `GET /metrics`, `GET /docs`, `GET /docs/openapi.json` |

## Examples

Log in:

```bash
curl -s http://localhost:4000/api/v1/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"admin@acme.test","password":"Password@123"}'
```

Create a product with initial stock:

```bash
curl -s -X POST http://localhost:4000/api/v1/products -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"sku":"ACME-HDP-006","name":"Headphones","price":"129.00","initialQuantity":25,"lowStockThreshold":5}'
```

Place an order (idempotent):

```bash
curl -s -X POST http://localhost:4000/api/v1/orders -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -H 'Idempotency-Key: 6f1c0d2e-cart-42' \
  -d '{"items":[{"productId":1,"quantity":1},{"productId":3,"quantity":2}],"notes":"Leave at reception"}'
```

Response `201` (the same request again returns `200` with header `Idempotent-Replayed: true`):

```json
{
  "success": true,
  "message": "Order placed successfully",
  "data": {
    "id": 12, "orderNumber": "ORD-20261217-919F6553", "status": "confirmed", "currency": "USD",
    "subtotal": "1378.00", "total": "1378.00",
    "items": [
      { "productId": 1, "sku": "ACME-LAP-001", "quantity": 1, "unitPrice": "1199.00", "lineTotal": "1199.00" },
      { "productId": 3, "sku": "ACME-KEY-003", "quantity": 2, "unitPrice": "89.50", "lineTotal": "179.00" }
    ]
  },
  "meta": { "timestamp": "2026-12-17T10:00:00.000Z", "requestId": "req_..." }
}
```

Upload a file:

```bash
curl -s -X POST http://localhost:4000/api/v1/files -H "Authorization: Bearer $TOKEN" \
  -F file=@logo.png -F entity=product -F entityId=1
```

Download a report:

```bash
curl -s -o sales.xlsx "http://localhost:4000/api/v1/reports/sales?format=xlsx&from=2026-12-01&groupBy=day" \
  -H "Authorization: Bearer $TOKEN"
```

## Webhooks

Register an endpoint with `POST /webhooks` and `{ "url": "https://...", "events": ["order.created"] }`,
or `["*"]` for every event. The response contains `secret` (`whsec_...`). **It is shown only once.**

Each delivery is a `POST` with the event envelope as its body:

```json
{ "id": "1f6c...uuid", "event": "order.created", "organizationId": 1,
  "occurredAt": "2026-12-17T10:00:00.000Z", "requestId": "req_...", "data": { "id": 12, "orderNumber": "ORD-..." } }
```

Headers: `X-Webhook-Id` (delivery id), `X-Webhook-Event`, `X-Webhook-Event-Id` (stable across retries,
so you can use it to deduplicate), `X-Webhook-Timestamp`, and
`X-Webhook-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`.

To verify a delivery (Node.js):

```js
const crypto = require('crypto');
function verify(secret, rawBody, header, toleranceSec = 300) {
  const { t, v1 } = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  if (Math.abs(Date.now() / 1000 - Number(t)) > toleranceSec) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(v1));
}
```

Any non-2xx response or a timeout is retried with exponential backoff, up to the endpoint's
`maxRetries`. Every attempt is recorded and visible at `GET /webhooks/:id/deliveries`.
Events: `user.created`, `user.registered`, `product.created|updated|deleted`, `inventory.adjusted`,
`inventory.low_stock`, `order.created|status_changed|cancelled`, `report.ready`, plus `webhook.test`.
