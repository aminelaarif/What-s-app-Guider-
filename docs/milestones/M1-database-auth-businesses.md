# M1: Database, authentication and businesses

**Status:** done (approved 2026-12-18). 37 automated tests pass, and the manual checks below were run against the Docker stack.

## Goal

A person can create an account and log in. Creating the account also creates their first business, with them as its owner. Every later feature hangs off two things built here: "who is this user?" (authentication) and "which business are they allowed to act for, with which role?" (tenant isolation).

There's still no UI for any of this. M2 builds the login page and dashboard shell. M1 is tested through the API and automated tests.

## What you'll learn

- **Migrations:** how the database schema is versioned in code, and applied or rolled back with one command.
- **Password hashing with argon2id:** why we never store or log a password, and why hashing is deliberately slow.
- **Cookie sessions:** a random token in an `httpOnly` cookie. The database stores only its SHA-256 hash, so even a leaked database can't be used to log in. Logging out deletes the session for real (decision D5).
- **Middleware chains:** `requireAuth → requireMembership → requireRole → validate → controller`. Each step does one check and either stops the request or passes it on.
- **Tenant isolation in practice:** the business ID comes from the URL, gets checked against the user's memberships, and repositories accept only that verified ID.
- **Integration tests** against a real PostgreSQL test database.

## Database tables (migrations)

As designed in [02 §6.3](../02-database-schema.md):

| Migration | Tables |
|---|---|
| `001_extensions.js` | `pgcrypto` (for `gen_random_uuid()`), `citext` (case-insensitive emails) |
| `002_users_and_sessions.js` | `users`, `user_sessions` |
| `003_businesses_and_members.js` | `businesses`, `business_members` (with `UNIQUE (business_id, id)` for the composite foreign keys used later) |
| `004_audit_logs.js` | `audit_logs` (the app may only insert into it and read it) |

The API runs `migrate:latest` automatically at startup in development. In production it's a separate step in the deploy.

## API endpoints

| Method | Path | Who | What |
|---|---|---|---|
| POST | `/api/v1/auth/register` | public, rate-limited | Creates the user and their first business in one transaction, then logs them in |
| POST | `/api/v1/auth/login` | public, rate-limited | Sets the session cookie. A wrong email and a wrong password get the same generic error. |
| POST | `/api/v1/auth/logout` | logged in | Revokes the session and clears the cookie |
| GET | `/api/v1/auth/me` | logged in | Returns the user, their businesses with roles, and a CSRF token |
| POST | `/api/v1/auth/password` | logged in | Changes the password and logs out every other session |
| GET | `/api/v1/businesses` | logged in | The businesses this user belongs to |
| POST | `/api/v1/businesses` | logged in | Creates another business, with the user as owner |
| GET | `/api/v1/businesses/:businessId` | any member | Business profile |
| PATCH | `/api/v1/businesses/:businessId` | owner, admin | Name, timezone, default and enabled languages, contact info |

Inviting employees by email waits until there's an email-sending milestone. The `business_members` table and role checks are built now, so nothing has to change later.

## Security built in now

- argon2id password hashing. Passwords need at least 10 characters and are checked against a short list of very common passwords.
- Session cookie: `httpOnly`, `SameSite=Lax`, `Secure` in production, 7-day sliding expiry.
- CSRF protection on every request that changes something: the `X-CSRF-Token` header must match the token tied to the session.
- Rate limits stored in Redis: login is limited to 5 attempts per minute per IP and 10 per hour per email. Register is limited to 5 per hour per IP.
- `helmet` security headers, and request body size limits.
- Audit log entries for register, login success, login failure, logout, password change and business update.
- A user who isn't a member of a business gets **404, not 403**, so the API doesn't reveal which business IDs exist.

## Files to be created or changed

### Backend (`backend/`)
| File | Purpose |
|---|---|
| `package.json` | Adds `argon2`, `cookie-parser`, `helmet`, `express-rate-limit`, `rate-limit-redis`. For tests: `supertest`, using Node's built-in test runner (no extra framework). |
| `migrations/001…004_*.js` | The tables above |
| `src/app.js` | Builds the Express app (split out of `api.js` so tests can load it without opening ports) |
| `src/api.js` | Changed: uses `app.js` and runs migrations in development |
| `src/lib/errors.js` | `AppError` class + error codes (`VALIDATION_FAILED`, `UNAUTHENTICATED`, `NOT_FOUND`…) |
| `src/lib/crypto.js` | Random tokens, SHA-256, timing-safe comparison |
| `src/middleware/errorHandler.js` | Turns errors into consistent JSON (`{ error: { code, message, details } }`) without leaking stack traces |
| `src/middleware/validate.js` | zod validation for body, query and params |
| `src/middleware/requireAuth.js` | Cookie → session → `req.user` |
| `src/middleware/csrf.js` | Checks the CSRF header on POST, PUT, PATCH and DELETE |
| `src/middleware/requireMembership.js` | `:businessId` → `req.business` + `req.membership.role`, or 404 |
| `src/middleware/requireRole.js` | `requireRole('owner', 'admin')` |
| `src/middleware/rateLimit.js` | Redis-backed limiters |
| `src/modules/auth/` | `auth.routes.js`, `auth.schemas.js`, `auth.controller.js`, `auth.service.js`, `sessions.repository.js`, `users.repository.js`, `passwordPolicy.js` |
| `src/modules/businesses/` | `businesses.routes.js`, `.schemas.js`, `.controller.js`, `.service.js`, `.repository.js`, `members.repository.js` |
| `src/modules/audit/audit.service.js` | `audit.record({ businessId, actor, action, target, changes })`, which removes secrets before saving |
| `tests/helpers/testApp.js` | Starts the app against a separate `wa_platform_test` database and resets it between tests |
| `tests/integration/auth.test.js` | Register, login, me, logout, password change, wrong password, rate limiting, CSRF |
| `tests/integration/tenancy.test.js` | **User A can't read or edit business B (404). An agent can't edit settings (403).** |
| `tests/unit/passwordPolicy.test.js`, `tests/unit/crypto.test.js` | Small pure-function tests |

### Root
| File | Purpose |
|---|---|
| `docker-compose.yml` | Changed: mounts `backend/tests` into the API container so `npm test` runs there |
| `docs/api/auth-and-businesses.http` | Ready-made requests you can run from VS Code's REST Client or adapt for Postman |

*Change from the plan:* instead of a Postgres init script, the test helper creates the `wa_platform_test` database when it's missing. Init scripts only run on a brand-new volume, so the script wouldn't have worked on the volume you already created in M0. Tests also use Redis database 15, so they never touch development data.

## How you'll test it

1. `docker compose up --build`. The API logs show the migrations being applied.
2. `docker compose exec api npm test`. All unit and integration tests pass.
3. Manual check with `curl` or the `.http` file:
   - Register → the response sets a cookie and returns your user and business, with you as owner.
   - `GET /auth/me` with the cookie returns your data. Without the cookie you get 401.
   - Log in with the wrong password 6 times in a minute. The 6th attempt returns 429 (too many requests).
   - Register a second user, then try `GET /api/v1/businesses/<first user's business id>` with the second user's cookie. You get 404.
   - Send a `PATCH` without the `X-CSRF-Token` header. You get 403.
4. Look inside the database (`docker compose exec postgres psql …`): `users.password_hash` starts with `$argon2id$`, `user_sessions.token_hash` doesn't match the cookie value, and `audit_logs` has a row for each action.
5. `docker compose exec api npm run migrate:rollback` followed by `npm run migrate` works without errors.

## Not in M1

The login page and dashboard (M2), employee invitations by email (later, once email sending exists), password reset (same), and anything to do with WhatsApp (M3).
