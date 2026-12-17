# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.0.0] - 2026-12-17

Upgrade of the original Post/Category CRUD sample into an enterprise backend starter kit.

### Added
- Modular architecture (`src/modules/*`) with declarative routing that also generates OpenAPI 3 docs
  (Swagger UI at `/docs`) and a Postman collection.
- Authentication: registration with email activation, login, logout (current or all sessions),
  rotating refresh tokens with reuse detection, session listing and revocation, forgot, reset and change
  password, account lockout, Argon2id hashing (Passport.js JWT strategy).
- RBAC: permission catalogue, system roles (Super Admin, Admin, Manager, Employee, Customer), custom
  organization roles, escalation guards, permission cache with instant invalidation.
- Multi-tenant organizations: tenant-scoped repository, member and administrator management,
  organization deactivation.
- User management with search, filters, pagination, sorting, status management and profiles.
- Audit logging with request correlation, field diffs and secret redaction.
- Products, inventory (row-locked adjustments, movement ledger, low-stock alerts) and orders
  (transactional, idempotent, concurrency-safe, cancellable with restock).
- Reporting: sales, orders and inventory reports with JSON, CSV, Excel and PDF output and background exports.
- File management with local and S3-compatible storage, type and size validation, magic-byte checks.
- Notifications: in-app and email with templates, read/unread state, history, background delivery.
- Webhooks: endpoint management, HMAC-signed deliveries, retries with backoff, delivery history,
  redelivery, secret rotation, SSRF protection.
- Infrastructure: Redis cache and distributed rate limiting, BullMQ queues with a standalone worker and
  scheduled maintenance, Pino structured logging, Prometheus metrics, health and readiness probes,
  graceful shutdown.
- Database migrations (Umzug) and idempotent seeders with demo data.
- Docker (multi-stage, non-root) and Docker Compose (MySQL, Redis, Mailpit, S3-compatible SeaweedFS, API, worker, migrations).
- GitHub Actions CI (lint, format, tests on Node 22/24, audit, build, Docker) and a gated release workflow.
- Unit, integration and end-to-end test suites. Documentation set in `docs/`.

### Changed
- **Breaking:** environment variables renamed (`HOST`, `DBUSER`, `DBPASS`, `DBNAME` → `DB_HOST`,
  `DB_USER`, `DB_PASSWORD`, `DB_NAME`). See `.env.example`.
- **Breaking:** posts and categories moved to `/api/v1/posts` and `/api/v1/categories`, are scoped to the
  caller's organization, require authentication, and use the standard response envelope. Body field
  `desc` is now `description`, and `catId` is now `categoryId`.
- Express 4 → 5. `body-parser` and the unused `mysql` driver removed. `nodemon` replaced by `node --watch`.

### Removed
- `sequelize.sync({ force: true })` on startup, which dropped every table on each restart.

### Security
- Fixed: the legacy routes accepted unvalidated input, returned raw errors and crashed on invalid ids.
