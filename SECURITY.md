# Security Policy

## Reporting a vulnerability

Please **do not open public issues** for security problems. Report them privately through GitHub
(**Security → Report a vulnerability** on this repository) or to the DITSTEK security contact named
in your project agreement. Include:

- affected version or commit, and the endpoint or component
- reproduction steps or a proof of concept
- the impact you observed

We acknowledge reports within 3 business days and keep you informed until a fix is released.
Please give us reasonable time to remediate before any public disclosure.

## Supported versions

| Version | Supported |
|---|---|
| 1.x | ✅ |
| < 1.0 (legacy CRUD sample) | ❌ |

## Security controls in this starter

| Area | Control |
|---|---|
| Passwords | Argon2id (OWASP parameters), password policy, constant-time handling of unknown users |
| Sessions | Short-lived JWT access tokens. Rotating, hashed, revocable refresh tokens with reuse detection. Immediate logout via a session denylist. Tokens invalidated on password change |
| Brute force | Account lockout and Redis-backed rate limits (stricter on credential endpoints) |
| Authorization | Server-side RBAC on every route. No privilege escalation through custom roles. Platform permissions isolated |
| Multi-tenancy | Organization scoping enforced in a shared repository layer. Cross-tenant ids return 404. Covered by tests |
| Input | Zod validation of every body, query and param. Unknown fields stripped. Flat query parsing (no operator injection). Whitelisted sort fields |
| SQL injection | Sequelize parameterized queries. Raw report SQL uses bound replacements only |
| Headers | Helmet (CSP, HSTS, nosniff, frameguard...), `x-powered-by` disabled, CORS allowlist |
| Uploads | Size limits, MIME allowlist and magic-byte verification. Sanitized filenames. Random storage keys outside the web root. Private visibility. `Content-Disposition: attachment` + `nosniff` on download |
| Webhooks | HMAC-SHA256 signatures with timestamps. Secrets encrypted at rest (AES-256-GCM) and shown once. SSRF guard (private, loopback and metadata ranges blocked, re-checked at send time). No redirects followed |
| Secrets | Validated configuration. Placeholder secrets refused in production. `.env` git-ignored |
| Logging | Pino redaction of credentials, tokens and auth headers. Audit metadata sanitized |
| Exports | CSV formula-injection neutralisation |
| Supply chain | `npm audit` and dependency review in CI, Dependabot, lockfile installs (`npm ci`) |
| Container | Non-root user, production dependencies only, health check |

## Operator responsibilities

See the production checklist in [docs/deployment.md](docs/deployment.md#production-checklist): TLS
everywhere, secret management, least-privilege database accounts, Redis authentication, private
S3 buckets, backups and monitoring.
