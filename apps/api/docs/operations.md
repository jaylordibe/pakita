# Operational readiness

**What this document is.** An honest inventory of which operational controls
Pakita actually implements and which it merely gives you a place to put.
The distinction matters more than the list: a control that exists only as prose
is a control nobody is running, and a checklist that does not say which is which
converts documentation into a false sense of coverage.

Nothing below is claimed as "production-ready" on the strength of being written
down. Where the answer is "you have to do this", it says so.

---

## Legend

| | Meaning |
|---|---|
| ✅ **Implemented** | Code or configuration in this repository enforces it. It runs whether or not anyone remembers it. |
| ⚙️ **Scaffolded** | A script or hook exists, but **nothing schedules or verifies it**. It runs only if an operator wires it up. |
| ❌ **Operator-owned** | Not in this repository at all. Listed so it is a decision rather than an omission. |

---

## Data durability

| Control | Status | Where |
|---|---|---|
| Database and file backup | ⚙️ Scaffolded | `deploy/backup.sh` copies both, with checksums and the version that made them. |
| Backup **scheduling** | ❌ Operator-owned | `update.sh` takes one before every update. Beyond that, until you schedule `backup.sh`, **there are no regular backups.** |
| Off-site copy | ❌ Operator-owned | A backup kept on the same host as the database is lost with that host. |
| Backup **encryption** | ❌ Operator-owned | A plain dump contains every user's PII and bcrypt hashes in plaintext-at-rest. |
| Restore **verification** | ✅ Implemented for the kit | Every run of the API workflow, releases included, backs up, updates and restores a server from the built images (`.github/scripts/deploy-round-trip.sh`). Your own backups are only proven by restoring one. |
| Managed PITR | ❌ Operator-owned | Strongly preferred over plain dumps where a managed database is used — it is the only option here that gives a real RPO. |
| Redis durability | ✅ In the deploy kit | `deploy/compose.yaml` runs Redis with AOF on a volume. Elsewhere, enable it or use a managed Redis with persistence. **Queued jobs are exactly as durable as the Redis they live in**, and there is deliberately no in-memory fallback. |

### After any restore: rotate every workspace's sync epoch

`deploy/restore.sh` does this, and ends every sign-in from before the restore.
A database restored any other way needs it done by hand:

Pakita's desktops keep an offline copy of each workspace and ask only for
changes after the version they last saw. A restored database reuses version
numbers the desktops have already seen with different content, so it must
announce that its history was replaced. Run this once the restore completes
and before the API takes traffic:

```sql
UPDATE workspace_sync_states SET epoch = gen_random_uuid();
```

A desktop that sees a new epoch rebuilds its copy from the beginning, keeping
the old copy presentable until the new one is complete
(`apps/desktop/src/main/sync/sync-engine.ts`). Without this step a desktop that
was ahead of the restored point can silently miss changes.

### RPO / RTO

Neither is set here, because neither is a property of code. With the deploy
kit, the RPO is the time since the last `backup.sh` you ran and copied off the
machine, and the RTO is a restore (`deploy/README.md`, "Back up and restore").
Managed Postgres with PITR moves RPO to minutes.

---

## Secrets

| Control | Status | Where |
|---|---|---|
| Boot-time validation | ✅ Implemented | `src/config/env.validation.ts` — Joi refuses to start on a missing or malformed value |
| Template-default rejection | ✅ Implemented | The template's placeholder `JWT_SECRET` is explicitly `.invalid()`, so a checkout cannot silently deploy with it |
| Production-only strictness | ✅ Implemented | `TRUST_PROXY` must list the proxy hops (`"false"` refused), `CORS_ORIGIN` refuses `*`, and `STORAGE_PROVIDER` refuses `stub` when `NODE_ENV=production` |
| Secrets **at rest** | ❌ Operator-owned | Deploys read a plaintext `.env` on the server. A secret manager is on the production checklist and is not wired up. |
| **Rotation** | ❌ Operator-owned | No rotation mechanism, schedule, or dual-key window exists. Rotating `JWT_SECRET` invalidates every outstanding access token immediately — which is correct behaviour, but it is a hard cutover, not a rolling one. |

---

## Retention and erasure

| Control | Status | Where |
|---|---|---|
| GDPR erasure endpoint | ✅ Implemented | `POST /users/me/gdpr-erase` — anonymises PII, requires re-authentication, revokes every session, and **soft-deletes any workspace the subject solely owned**. Erasure answers a legal obligation, so it is never refused for a commercial relationship; `DELETE /users/me` is refused in that case instead (`LAST_OWNER_PROTECTED`). |
| Data export | ✅ Implemented | `GET /users/me/export` |
| Audit-log **retention** | ❌ Operator-owned | `audit_logs` grows without bound. It holds IPs, user agents, and (behind Cloudflare) geolocation, so it is itself personal data with a retention obligation. |
| Soft-delete **hard purge** | ❌ Operator-owned | Soft-deleted users are retained indefinitely. Nothing purges them. The shape to copy is `auth.refresh-token-retention.v1` — a handler beside the data it sweeps, plus one entry in `RECURRING_SCHEDULES` (`src/common/queue/recurring-schedule-registry.ts`). |
| Refresh-token purge | ✅ Implemented **and scheduled** | `auth.refresh-token-retention.v1`, a BullMQ recurring job at `0 0 * * *` UTC, run by the worker runtime. Expired rows carry a user id and a device fingerprint, so they are deleted rather than kept. Idempotent — the delete is bounded by `expiresAt < now`. |
| Membership rows | ✅ **By design, never purged** | A `WorkspaceMembership` moves to `left` rather than being deleted. That is what lets `@@unique([workspaceId, userId])` be unconditional. Erasure anonymises the *user*, which is what carries the personal data. |
| Membership **history** | ⚙️ Scaffolded | The row is **current state, not a ledger** — a re-join overwrites `joinedAt`, `endedAt`, `status`, and `roleId` in place. Tenure history lives in `audit_logs` (`workspace_membership.*`, `workspace_invitation.accepted`) and is **best-effort**: `AuditService.record` swallows its own failures and runs after the membership transaction commits, so an overwritten tenure can lose its event. Useful for investigation, **not a system of record**. `audit_logs` also has no retention policy — see the row above. Guaranteed tenure needs an append-only period table written in the same transaction; this template ships none. |

**Note the asymmetry.** Erasure is implemented; retention is not. A subject
access request can be answered today; "delete everything older than N days"
cannot, without work.

---

## Database and migrations

| Control | Status | Where |
|---|---|---|
| Migrations match the schema | ✅ Implemented | CI applies every migration to an empty database and compares the result with `schema.prisma`. |
| Migration-vs-data safety gate | ❌ Not implemented | CI applies migrations to an empty database only. Whether a migration applies to populated data, and whether the released build can serve on the new schema during the swap window, is a review-time check — see "A release that is not backwards-compatible" in `docs/deployment/README.md`. |
| Connection-pool sizing | ✅ Implemented (sizing operator-owned) | Explicit pg pool: `DATABASE_POOL_MAX` (default 10) with a bounded acquire timeout (`DATABASE_CONNECTION_TIMEOUT_MS`). Every API and worker process holds its own pool — keep (instances × `DATABASE_POOL_MAX`) under `max_connections`; see `docs/deployment/README.md` §3. |

### Expand/contract policy

Deploys run `migrate` **before** `up -d`, so the old container serves traffic
against the new schema for the length of the build-and-swap. A migration must
therefore be backwards-compatible with the code currently running.

In practice: add columns nullable, backfill separately, and only tighten or drop
in a **later** release once no running build reads them. Nothing in CI enforces
this — it is a review-time check (see the migration-safety row above).

---

## Background work

| Control | Status | Where |
|---|---|---|
| Worker liveness | ✅ Implemented | `GET /api/health/workers`, deliberately **off** readiness so a stopped worker cannot pull the API out of rotation — which also means nothing else will tell you it died. **Monitor this endpoint.** |
| Retry policy | ✅ Implemented | Per-queue default in `queue-registry.ts` (5 attempts, exponential backoff); per-job override via `retryPolicy` in `job-registry.ts` |
| Duplicate delivery | ✅ Implemented | Handlers must tolerate it; deterministic job ids collapse duplicate schedules |
| Correlation | ✅ Implemented | `correlationId` flows request → job → worker log lines |
| Operator recovery | ✅ Implemented | `/api/queues` — inspect, retry, cancel. Payloads gated behind `readPayload QueueJob`. |
| Queue **backpressure** | ❌ Operator-owned | `QUEUE_WORKER_CONCURRENCY` is the only lever, and nothing alerts on depth. A queue growing faster than it drains is invisible until Redis fills. Alert on `GET /api/queues` depth. |

---

## Load, soak, and isolation testing

| Control | Status |
|---|---|
| Tenant-isolation regression tests | ✅ Implemented — cross-tenant reads, forged path parameters, suspended and ended memberships, and mis-scoped roles all have e2e coverage |
| Authorization regression tests | ✅ Implemented — every role boundary in the catalog is asserted against a real endpoint |
| Concurrency tests | ✅ Implemented — simultaneous owner demotion, invitation acceptance, and refresh-token exchange |
| **Load / soak testing** | ❌ Operator-owned — no harness, no baseline, no thresholds. Nothing here tells you the shape of the system under sustained traffic. |

---

## Incident response

❌ **Operator-owned, entirely.** No runbook, on-call rota, severity ladder, or
escalation path ships here.

What the template does give an investigator:

- `audit_logs` with a server-vouched request envelope (request id, IP, user
  agent, parsed device, method, path) on every privileged action.
- A single request id shared by the response header, the application logs, and
  the audit row — see the correlation contract in the root `README.md`.
- Replay detection on refresh tokens, recorded as
  `auth.refresh_token.replay_detected` with the family id and no token material.
- OpenTelemetry traces and metrics when `OTEL_EXPORTER_OTLP_ENDPOINT` is set.

**Error tracking is not wired up.** Sentry/Datadog/Axiom is on the production
checklist and is not included.

---

## Rollback

✅ **Implemented in the deploy kit, by restore.**

Every release is an immutable pair of images under its version tag. An update
takes a backup first, and restoring that backup brings back the version that
made it. Nothing rolls back on its own: `update.sh` says when the new version
is not healthy, and a person decides.

Database rollback is that same restore: migrations are forward-only, so a
schema change is undone by a backup, never by running an older version on the
migrated database.
