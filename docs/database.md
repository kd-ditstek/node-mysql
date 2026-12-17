# Database

MySQL 8 (utf8mb4, UTC timestamps), accessed through Sequelize 6 with the `mysql2` driver: a single
data-access layer. Models are camelCase and columns are snake_case (`underscored: true`).

## Entity-relationship diagram

```mermaid
erDiagram
  organizations ||--o{ users : has
  organizations ||--o{ roles : "custom roles"
  users }o--o{ roles : user_roles
  roles }o--o{ permissions : role_permissions
  users ||--o{ refresh_tokens : sessions
  users ||--o{ user_tokens : "activation / reset"
  organizations ||--o{ products : owns
  products ||--|| inventory : stock
  products ||--o{ inventory_movements : history
  organizations ||--o{ orders : owns
  users ||--o{ orders : "customer"
  orders ||--o{ order_items : contains
  products ||--o{ order_items : "ordered as"
  organizations ||--o{ files : owns
  users ||--o{ notifications : receives
  organizations ||--o{ webhook_endpoints : owns
  webhook_endpoints ||--o{ webhook_deliveries : attempts
  organizations ||--o{ categories : owns
  categories ||--o{ posts : contains
  organizations ||--o{ audit_logs : "activity (no FK)"
```

## Tables

| Table | Purpose / notable constraints |
|---|---|
| `organizations` | Tenants. Unique `slug`. Soft delete |
| `users` | Unique `email`. `organization_id` is NULL only for super admins. Status `pending/active/inactive`. Lockout fields. Soft delete |
| `roles` | System roles (`organization_id` NULL) and organization custom roles. Unique `(org_scope, slug)` via a generated column |
| `permissions`, `role_permissions`, `user_roles` | RBAC catalogue and assignments |
| `refresh_tokens` | SHA-256 `token_hash` (unique), `family_id` = session, rotation chain (`replaced_by_id`), revocation reason |
| `user_tokens` | Single-use activation and reset tokens (hashed, expiring) |
| `audit_logs` | Append-only, BIGINT id, millisecond timestamps, JSON metadata. Deliberately no foreign keys, so history survives deletions |
| `products` | Unique `(organization_id, sku)`. `DECIMAL(12,2)` price. Soft delete |
| `inventory` | One row per product. `CHECK (quantity >= 0)` |
| `inventory_movements` | Ledger of every stock change (initial, adjustment, restock, order, order_cancelled) with `quantity_after` |
| `orders` | Unique `(organization_id, order_number)` and `(organization_id, customer_id, idempotency_key)`. `request_hash` detects key reuse with a different payload |
| `order_items` | Price and SKU snapshot at purchase time |
| `files` | Metadata, SHA-256 checksum, storage driver and key, visibility, optional entity link |
| `notifications` | In-app and email notifications with delivery status, attempts and read state |
| `webhook_endpoints` | URL, subscribed events (JSON), AES-256-GCM encrypted secret, retry limit |
| `webhook_deliveries` | One row per delivery, with attempts, response status/body, error, timing and next retry |
| `categories`, `posts` | The repository's original CRUD feature, now tenant-scoped |
| `schema_migrations` | Executed migrations (managed by Umzug) |

## Migrations

```bash
npm run db:migrate            # apply pending migrations (creates the database if missing)
npm run db:migrate:status     # list executed/pending
npm run db:migrate:down       # revert the last migration (node scripts/migrate.js down 3 for three)
npm run db:reset              # revert all, migrate, seed (refused when NODE_ENV=production)
```

- Files live in `src/database/migrations/`, named `YYYYMMDDHHMMSS-description.js`. Each exports
  `up(queryInterface, Sequelize)` and `down(queryInterface, Sequelize)`.
- **Never edit a migration that has run anywhere shared.** Add a new one instead.
- The test suite runs every `down` and then every `up` on each run, which keeps down migrations working.
- The old `sequelize.sync({ force: true })` (which dropped all tables on every start) has been removed.
  Schema changes happen only through migrations.

## Seeders

`npm run db:seed` runs `src/database/seeders/*` in order. Every seeder is idempotent:

1. `01-permissions-and-roles`: syncs the permission catalogue and system roles. Run it on every deploy.
2. `02-super-admin`: creates the platform super admin once, from `SEED_SUPER_ADMIN_EMAIL/PASSWORD`
   (development defaults to `superadmin@example.com` / `SuperAdmin@123`).
3. `03-demo-data`: two organizations (Acme Retail, Globex), users for every role, products, stock and
   a sample post. Skipped in production unless `SEED_DEMO_DATA=true`.

`npm run db:seed:base` runs only 1 and 2.

## Transactions and concurrency

- `withTransaction(fn)` (`src/database/transaction.js`) wraps a managed Sequelize transaction and
  retries automatically on `ER_LOCK_DEADLOCK` and `ER_LOCK_WAIT_TIMEOUT`.
- Stock changes lock inventory rows with `SELECT ... FOR UPDATE` in ascending product id order, which
  prevents deadlocks between concurrent orders.
- Audit entries for business changes are written in the same transaction (`audit.record({ transaction })`).
- Side effects (events, emails, cache invalidation) run in `afterCommit` hooks and never run for
  rolled-back work. Those hooks must not throw, because Sequelize would report a failure for already-committed data.

## Database permissions (production)

Use separate MySQL accounts:

```sql
-- Runtime account: data access only, no DDL
CREATE USER 'app_rw'@'%' IDENTIFIED BY '<strong password>';
GRANT SELECT, INSERT, UPDATE, DELETE ON node_mysql.* TO 'app_rw'@'%';

-- Migration account: used only by the migrate job in CI/CD
CREATE USER 'app_migrator'@'%' IDENTIFIED BY '<strong password>';
GRANT ALL PRIVILEGES ON node_mysql.* TO 'app_migrator'@'%';
```

To make `audit_logs` tamper-resistant, give `app_rw` table-level grants instead of the schema-wide
one, with only `SELECT, INSERT` on `audit_logs`. The application never updates or deletes audit
rows. MySQL cannot subtract a table privilege from a schema-wide grant unless `partial_revokes` is
enabled, which is why table-level grants are needed.
