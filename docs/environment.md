# Configuration

All configuration comes from environment variables, validated at startup by
[`src/config/env.js`](../src/config/env.js) (zod). An invalid or missing required value stops the
process with a list of problems. In production, placeholder-looking secrets (`change-me`, `dev-...`,
all zeros) are refused.

Locally, copy `.env.example` to `.env`. In deployed environments inject variables through your
platform's secret manager. **Never commit `.env`**: it is git-ignored.

## Application

| Variable | Default | Description |
|---|---|---|
| `NODE_ENV` | `development` | `development`, `test` or `production` |
| `PORT` | `4000` | HTTP port |
| `APP_NAME` | `DITSTEK Backend Starter` | Used in logs, emails and docs |
| `APP_URL` | `http://localhost:4000` | Public API URL (OpenAPI server) |
| `FRONTEND_URL` | `http://localhost:3000` | Base for activation / reset links in emails |
| `API_PREFIX` | `/api/v1` | Mount point of the API |
| `TRUST_PROXY` | `loopback` | Express `trust proxy`: `true`, `false`, hop count or comma list. Set it correctly behind a load balancer so client IPs (rate limits, audit) are right |
| `CORS_ORIGINS` | `http://localhost:3000` | Comma-separated allowed origins (`*` allows any origin, without credentials) |
| `DOCS_ENABLED` | `true` except production | Serve `/docs` and `/docs/openapi.json` |

## MySQL

| Variable | Default | Description |
|---|---|---|
| `DB_HOST` / `DB_PORT` | `localhost` / `3306` | Server (docker compose exposes 3317 on the host) |
| `DB_USER` / `DB_PASSWORD` / `DB_NAME` | `root` / empty / `node_mysql` | Credentials and schema |
| `DB_POOL_MAX` / `DB_POOL_MIN` | `10` / `0` | Connection pool size per process |
| `DB_LOGGING` | `false` | Log SQL at debug level |
| `DB_SSL` | `false` | Use TLS. Required by MySQL 8's `caching_sha2_password` unless the server key is pinned |
| `DB_SSL_CA` | | Path to the CA bundle (e.g. the RDS global bundle) |
| `DB_SSL_REJECT_UNAUTHORIZED` | `true` | Keep `true` in production. Local docker uses a self-signed certificate (`false`) |

## Redis, cache and queues

| Variable | Default | Description |
|---|---|---|
| `REDIS_URL` | `redis://localhost:6379` | `redis://[:password@]host:port[/db]`, or `rediss://` for TLS |
| `REDIS_KEY_PREFIX` | `nms:` | Prefix for cache, rate-limit and session keys |
| `CACHE_TTL_SECONDS` | `300` | Default cache TTL |
| `QUEUE_PREFIX` | `nms-queue` | BullMQ key prefix |
| `RUN_WORKERS_IN_API` | `false` | Process jobs inside the API process (convenient locally; use the worker service in production) |
| `WORKER_CONCURRENCY` | `5` | Concurrent jobs per queue per worker |

## Authentication

| Variable | Default | Description |
|---|---|---|
| `JWT_ACCESS_SECRET` | **required** | ≥ 32 chars. Generate: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `JWT_ACCESS_EXPIRES_IN` | `15m` | Access token lifetime |
| `JWT_ISSUER` / `JWT_AUDIENCE` | `ditstek-backend-starter` / `ditstek-api` | Validated on every request |
| `REFRESH_TOKEN_TTL_DAYS` | `30` | Refresh token (session) lifetime |
| `AUTH_MAX_LOGIN_ATTEMPTS` / `AUTH_LOCK_MINUTES` | `5` / `15` | Account lockout policy |
| `AUTH_REQUIRE_ACTIVATION` | `true` | New registrations must confirm their email |
| `PASSWORD_RESET_TTL_MINUTES` / `ACTIVATION_TTL_HOURS` | `30` / `48` | Token lifetimes |
| `ENCRYPTION_KEY` | **required** | 64 hex chars (32 bytes) for AES-256-GCM encryption of webhook secrets. Generate: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Rotating it makes stored webhook secrets unreadable: rotate those secrets afterwards |

## Rate limiting

| Variable | Default | Description |
|---|---|---|
| `RATE_LIMIT_ENABLED` | `true` | Global switch |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Window size |
| `RATE_LIMIT_MAX` | `300` | Requests per IP per window, whole API |
| `AUTH_RATE_LIMIT_MAX` | `20` | Requests per IP per window on credential endpoints |

## Logging and monitoring

| Variable | Default | Description |
|---|---|---|
| `LOG_LEVEL` | `info` | `fatal` … `trace`, `silent` |
| `LOG_PRETTY` | `false` | Human-readable logs (development only; production logs are JSON) |
| `METRICS_ENABLED` | `true` | Expose `/metrics` |
| `METRICS_TOKEN` | | When set, `/metrics` requires `Authorization: Bearer <token>` |

## Email

| Variable | Default | Description |
|---|---|---|
| `MAIL_HOST` / `MAIL_PORT` | `localhost` / `1025` | SMTP server (Mailpit locally) |
| `MAIL_SECURE` | `false` | Implicit TLS (port 465). STARTTLS is negotiated automatically when available |
| `MAIL_USER` / `MAIL_PASSWORD` | | SMTP credentials |
| `MAIL_FROM` | `DITSTEK Starter <no-reply@example.com>` | Sender |

## File storage

| Variable | Default | Description |
|---|---|---|
| `STORAGE_DRIVER` | `local` | `local` or `s3` |
| `STORAGE_LOCAL_PATH` | `storage/uploads` | Root directory for the local driver |
| `S3_BUCKET` / `S3_REGION` | / `us-east-1` | Bucket (required for `s3`) and region |
| `S3_ENDPOINT` | | Custom endpoint for S3-compatible services (SeaweedFS, MinIO, R2, Spaces). Leave empty for AWS |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | | Omit on AWS to use the default credential chain (IAM role) |
| `S3_FORCE_PATH_STYLE` | `false` | `true` for most self-hosted S3 services (SeaweedFS, MinIO) |
| `UPLOAD_MAX_FILE_SIZE_MB` | `10` | Maximum upload size |
| `UPLOAD_ALLOWED_TYPES` | png, jpeg, gif, webp, pdf, csv, txt, xlsx | Comma-separated MIME allowlist. Content is verified by magic bytes |

## Webhooks and domain settings

| Variable | Default | Description |
|---|---|---|
| `WEBHOOK_TIMEOUT_MS` | `10000` | Per-attempt HTTP timeout |
| `WEBHOOK_ALLOW_PRIVATE_URLS` | `false` | Allow endpoints resolving to private/loopback addresses. **Development only** (SSRF protection) |
| `WEBHOOK_DEFAULT_MAX_RETRIES` | `5` | Default retry limit for new endpoints (0-20) |
| `WEBHOOK_RETRY_BASE_DELAY_MS` | `10000` | Backoff base: retry *n* waits `base × 2^(n-1)` |
| `LOW_STOCK_THRESHOLD` | `5` | Default low-stock threshold for new products |

## Seeding (scripts only)

| Variable | Description |
|---|---|
| `SEED_SUPER_ADMIN_EMAIL` / `SEED_SUPER_ADMIN_PASSWORD` | Initial super admin (required in production for the seeder to create one) |
| `SEED_DEMO_DATA` | `true` to load demo organizations in production (not recommended) |

## Docker compose only

`MYSQL_ROOT_PASSWORD`, `MYSQL_HOST_PORT` (3317), `REDIS_HOST_PORT` (6380), `MAILPIT_SMTP_PORT` (1025),
`MAILPIT_UI_PORT` (8025), `S3_HOST_PORT` (8333), `S3_ENDPOINT_INTERNAL`.

## Tests

`tests/setup/env.js` defines an isolated test configuration: database `node_mysql_test`, Redis
logical DB 1, separate key and queue prefixes, rate limits off, and fast webhook backoff. Any value can be
overridden by a normal environment variable (as CI does) or by a `TEST_`-prefixed one, for example
`TEST_DB_PORT=3306`. The global setup refuses to run against a database whose name does not contain `test`.
