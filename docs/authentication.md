# Authentication, authorization and tenancy

## Tokens

| Token | Format | Lifetime | Storage |
|---|---|---|---|
| Access token | JWT (HS256) with claims `sub`, `org`, `sid` (session id), `typ: "access"`, `jti`, `iss`, `aud` | `JWT_ACCESS_EXPIRES_IN` (15m) | Client memory only |
| Refresh token | 64-character random string (opaque) | `REFRESH_TOKEN_TTL_DAYS` (30d) | Client secure storage. The server stores only its SHA-256 hash |

Passwords are hashed with **Argon2id** (19 MiB memory, 2 iterations: the OWASP baseline).

## Flows

```mermaid
sequenceDiagram
  participant C as Client
  participant A as API
  participant DB as MySQL
  participant R as Redis
  C->>A: POST /auth/login {email, password}
  A->>DB: user + argon2 verify (dummy hash when the user doesn't exist: constant time)
  A->>DB: INSERT refresh_tokens (hash, family_id = new session)
  A-->>C: accessToken (sid=family) + refreshToken
  C->>A: GET /... Authorization: Bearer accessToken
  A->>R: session denylisted? principal cached?
  A-->>C: 200
  C->>A: POST /auth/refresh {refreshToken}
  A->>DB: SELECT ... FOR UPDATE by hash; mark old "rotated"; INSERT new token in the same family
  A-->>C: new accessToken + new refreshToken
```

- **Rotation.** Every refresh token can be used once. Using it returns a new pair in the same family (session).
- **Reuse detection.** Presenting an already-rotated refresh token means a copy is in two hands.
  The whole family is revoked, outstanding access tokens for that session are denylisted, and an
  `auth.refresh_token_reuse` audit entry is written. The client receives `401 REFRESH_TOKEN_REUSED`.
- **Logout** revokes the current session (or the session of the supplied refresh token). Set
  `allSessions: true` to log out everywhere. The session id is put on a Redis denylist, so its access
  tokens stop working **immediately** instead of at expiry.
- **Sessions.** `GET /auth/sessions` lists active sessions (IP, user agent, current flag).
  `DELETE /auth/sessions/:id` signs one out.
- **Password change** (`POST /auth/change-password`) verifies the current password, revokes all
  sessions and returns a fresh token pair. Access tokens issued before `password_changed_at` are rejected.
- **Forgot and reset password.** The response is always generic (no user enumeration). The reset token is
  single-use, expires after `PASSWORD_RESET_TTL_MINUTES`, is stored hashed, and only travels inside the
  email job payload, never in MySQL notifications. A successful reset revokes every session.
- **Activation.** With `AUTH_REQUIRE_ACTIVATION=true`, registrations start as `pending` and log in
  only after `POST /auth/activate` with the emailed token.
- **Login protection.** After `AUTH_MAX_LOGIN_ATTEMPTS` consecutive failures the account is locked for
  `AUTH_LOCK_MINUTES` (`423 ACCOUNT_LOCKED`). Credential endpoints also have a stricter, Redis-backed
  IP rate limit (`AUTH_RATE_LIMIT_MAX` per window). Successful and failed logins and lockouts are audited.

Every request re-checks live account state (user active, organization active, session not revoked,
token newer than the last password change). The principal (roles and permissions) is cached in Redis
and invalidated whenever roles, permissions or status change, so changes apply on the next request.

## Role-based access control

Permissions are `module:action` strings defined in
[`permissions.catalog.js`](../src/modules/permissions/permissions.catalog.js). The seeder syncs that
catalogue and the system roles into MySQL. Routes declare the permission they need:

```js
r.post('/', { summary: 'Create a product', permission: 'products:manage', body: createSchema }, handler);
r.get('/', { permission: ['orders:read', 'orders:read_own'] /* any of */ }, handler);
```

| Role | Scope | Highlights |
|---|---|---|
| Super Admin | Platform | Every permission, including `organizations:manage` and `queues:monitor` |
| Admin | Organization | All organization permissions: users, roles, webhooks, audit and more |
| Manager | Organization | Catalogue, inventory, orders, reports, audit (read), files, notifications |
| Employee | Organization | Read catalogue, inventory and orders; files; posts |
| Customer | Organization | Browse products, place and view **own** orders |

- Organizations can create **custom roles** (`POST /roles`). Rules: platform permissions can never be
  granted, and non super admins can only grant permissions they hold themselves (no escalation).
- System roles are read-only through the API. Super Admin cannot be assigned to organization users.
- Authorization is always enforced server-side. Services add finer rules, such as customers seeing
  only their own orders, private files, and status transitions.

## Multi-tenancy

- Each user belongs to one **organization** (tenant). Super admins have none and operate at platform level.
- The tenant comes from the authenticated user, never from the request body. Organization-owned
  tables carry `organization_id`, and every query goes through `TenantRepository.scope()`.
- Records of other tenants return **404**, not 403, so their existence is not revealed.
- Sending `X-Organization-Id` for a different organization returns **403** for regular users. Super
  admins use the header to act inside a tenant. Creating tenant data without it returns `400 ORGANIZATION_REQUIRED`.
- Deactivating an organization revokes all of its members' sessions immediately.
- Isolation is covered by `tests/integration/organizations-and-tenancy.test.js` (reads, writes,
  cross-tenant orders, roles, audit logs).
