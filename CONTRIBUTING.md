# Contributing

## Setup

```bash
cp .env.example .env        # replace the two secrets
npm ci
docker compose up -d mysql redis mailpit
npm run db:migrate && npm run db:seed
npm run dev
```

The test suites use the isolated `node_mysql_test` database, created automatically in the compose
MySQL container. Run `npm test` before pushing.

## Workflow

1. Branch from `master`: `feature/<short-name>`, `fix/<short-name>` or `chore/<short-name>`.
2. Keep pull requests focused, and include tests and docs in the same PR.
3. Use [Conventional Commits](https://www.conventionalcommits.org/): `feat(orders): support partial cancellation`,
   `fix(auth): ...`, `docs: ...`, `test: ...`, `chore(deps): ...`.
4. CI must be green: lint, format, unit, integration, e2e, audit, build.
5. At least one reviewer approves. Squash-merge.

## Coding standards

- CommonJS, `'use strict'`, async/await. ESLint and Prettier are authoritative: `npm run lint:fix && npm run format`.
- Follow the module layout (`model`, `schemas`, `service`, `routes`), described in
  [docs/architecture.md](docs/architecture.md#extending-the-starter).
- Declare endpoints with `createRouter()` and always pass a `summary`, a `permission` (unless public) and
  zod schemas for every input. Read input from `req.validated`, never from raw `req.body`.
- Organization-owned data goes through `TenantRepository`. Never take `organizationId` from the client.
- Throw `AppError` subclasses (`NotFoundError`, `ConflictError`...). Never send ad-hoc error JSON.
- Respond with `success()` / `paginated()` from `utils/response.js`.
- Wrap multi-step writes in a transaction. Record audit entries for important changes in the same
  transaction, and publish side effects as events (they run after commit).
- Never log or audit secrets. Add new sensitive field names to `utils/sanitize.js` if needed.
- Schema changes need a new migration with a working `down`. Never edit an applied migration.
- New permissions go into `permissions.catalog.js` and the relevant roles.

## Tests

| Suite | Location | Needs |
|---|---|---|
| Unit | `tests/unit` | nothing |
| Integration | `tests/integration` | MySQL + Redis |
| End-to-end | `tests/e2e` | MySQL + Redis (starts BullMQ workers in-process) |

Use the helpers in `tests/helpers` (`actor()`, `createOrganization()`, `createProduct()`, `waitFor()`...).
Each test file starts with `resetDatabase()` and ends with `closeResources()`.

## Documentation

After changing routes, run `npm run docs:generate` and commit `docs/openapi.json` and
`docs/postman/collection.json`. CI fails if they are stale. Update the relevant guide in `docs/` and
add an entry to `CHANGELOG.md` under *Unreleased*.
