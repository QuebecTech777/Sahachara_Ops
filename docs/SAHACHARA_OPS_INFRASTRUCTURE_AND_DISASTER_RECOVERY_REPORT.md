# Sahachara_Ops — Phase 5: Infrastructure, Disaster Recovery & Production Release Preparation Report

- **Date:** 2026-11-26
- **Repository:** `QuebecTech777/Sahachara_Ops` (`/Users/highflyer/Desktop/Sahachara_Ops`)
- **Branch:** `fix/production-auth-rbac-lifecycle`
- **Base Commit:** `6c08dfe45ccf30a29535200eb546ee0d502bc372`
- **Frozen Source Manifest (`RELEASE_SOURCE_MANIFEST_SHA256.txt`):** `788e8e3512460a012244bbadd3cc4242e25221bcfc843855fc25094837625f4d` (**Verified** intact, zero application source files altered)
- **Additional Recurring Infrastructure Cost:** **\$0.00/month**
- **Production Isolation:** Zero production deployments, zero production migrations, zero production credential rotations, zero live DNS edits.

---

## 1. Executive Summary

| Workstream | Status | Summary |
| :--- | :--- | :--- |
| Frozen Source Baseline | **Verified** | `RELEASE_SOURCE_MANIFEST_SHA256.txt` matches `788e8e3512460a012244bbadd3cc4242e25221bcfc843855fc25094837625f4d`; application source untouched |
| Render Free Deployment Config | **Verified** | `render.yaml` uses compiled `dist-server/server.mjs` (`start:prod`), `/health` & `/health/ready`, graceful shutdown |
| Supabase Connection & Runtime Role | **Verified** | Compiled backend tested end-to-end under restricted non-superuser login role inheriting `sahachara_app_runtime` |
| Encrypted Backup & DR Drill | **Verified** | `scripts/backup-db.sh` & `scripts/restore-db.sh` (AES-256-CBC + PBKDF2 + SHA-256 + post-restore session invalidation) drilled locally (`195 ms` backup, `673 ms` restore) |
| Pending Production Migrations (6) | **Prepared but not executed** | Checksums, execution order, and baseline upgrade verified locally; awaiting maintenance window |
| Vercel Hobby Commercial Compliance | **Blocked / Requires stakeholder approval** | Official Vercel Hobby terms prohibit commercial/institutional usage; zero-cost alternatives identified |
| Hosted Production Settings & Secrets | **Prepared but not executed** | Complete env inventory, rotation runbook, CORS/CSP, and monitoring checklists ready for authorized operator |

---

## 2. Frozen Source Baseline

- **Branch / Base Commit:** `fix/production-auth-rbac-lifecycle` @ `6c08dfe45ccf30a29535200eb546ee0d502bc372`.
- **Manifest Verification:** `shasum -a 256 -c RELEASE_SOURCE_MANIFEST_SHA256.txt --quiet` -> exit 0 (`788e8e3512460a012244bbadd3cc4242e25221bcfc843855fc25094837625f4d`).
- **New Operational Scripts Added (outside frozen application source):** `scripts/backup-db.sh` and `scripts/restore-db.sh`.

---

## 3. Infrastructure Inventory

| Service | Purpose | Plan | Key Resource Limits | Security / Config | Failure Impact | Recurring Cost |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Vercel Frontend** | Static React 19 SPA (`dist/`) | Hobby (Free) | 100 GB transfer/mo; **non-commercial only** | `vercel.json` CSP, `X-Frame-Options: SAMEORIGIN`, `nosniff`, `Permissions-Policy` | UI unavailable; API unaffected | \$0 (Blocked on Hobby ToS) |
| **Render Backend** | Express API (`dist-server/server.mjs`) | Free | 750 hrs/mo; 15-min idle spin-down (~60s cold start) | `NODE_ENV=production`, CORS allowlist, `SESSION_SECRET`, `/health`, `/health/ready` | API sleeps after 15m idle; wakes on request | \$0 |
| **Supabase PostgreSQL** | Primary clinical & financial DB | Free | 500 MB DB cap; 7-day inactivity pause; **no auto backups/PITR** | RLS + `FORCE RLS` (39 tables), `sahachara_app_runtime`, Supavisor IPv4 pooler | Complete app outage (fail-closed 503) | \$0 |
| **Supabase Auth/Storage** | Optional server client (`supabaseServer.ts`) | Free | Shared project limits | `SUPABASE_SERVICE_ROLE_KEY` server-only | Degraded secondary mirror if enabled | \$0 |
| **New Relic APM / Browser** | APM & frontend telemetry | Free tier | Free data ingest cap | `ai_monitoring.enabled: false`, `record_sql: 'obfuscated'`, PII attributes excluded | Loss of APM visibility; app unaffected | \$0 |
| **Better Stack (Logtail)** | Structured server/client logs & heartbeat | Free tier | Free log retention cap | `server/telemetry/sanitizer.ts` redacts tokens, passwords, PINs | Loss of centralized logs; console fallback | \$0 |
| **GitHub** | Source repository & CI/CD trigger | Free | Standard repo limits | Branch protection & secret scanning | Manual deploy fallback via CLI/dashboards | \$0 |

---

## 4. Render Deployment Configuration (**Verified**)

Inspected `render.yaml` and `package.json`:
- **Plan:** `plan: free`, `runtime: node`.
- **Build Command:** `npm install --include=dev && npx prisma generate && npm run build:server` (compiles `server.ts` -> `dist-server/server.mjs` via `esbuild`, `704.3kb`).
- **Start Command:** `npm run start:prod` (`NODE_ENV=production node dist-server/server.mjs`) — runs compiled JS, not `tsx` dev runtime.
- **Health / Readiness:** `healthCheckPath: /health`; `/health/ready` & `/api/health/ready` verify DB connectivity AND `>= 22` active `trg_sync_*` triggers (`dbCheckSyncTriggersReady(true)`).
- **Resilience:** Graceful `SIGTERM`/`SIGINT` shutdown, fail-closed `503` on DB unavailability, zero artificial keep-alive traffic (complies with Render Free).
- **Recommendation (Non-Blocking):** Add `"engines": { "node": ">=20.0.0" }` or pin `.node-version` before production deploy to lock Render's Node runtime deterministically.

---

## 5. Supabase Connection Configuration (**Verified** locally; Supavisor mode **Prepared but not executed** on hosted)

- **Prisma Datasource (`prisma/schema.prisma`):** `postgresql` via `env("DATABASE_URL")`.
- **Supabase Free Network Constraint:** Direct DB host (`db.<project-ref>.supabase.co:5432`) is IPv6-only on Supabase Free; Render Free outbound networking uses IPv4, which requires **Supavisor** (`aws-0-<region>.pooler.supabase.com`).
- **Split Connection Architecture:**
  - **Runtime (`DATABASE_URL` on Render):** Supavisor **Session Mode** (`:5432`) or **Transaction Mode** (`:6543` with `?pgbouncer=true&connection_limit=5&pool_timeout=15`) using the restricted `sahachara_app_runtime` login credential. (Session Mode `:5432` preserves full prepared-statement and advisory-lock compatibility without `?pgbouncer=true`; Transaction Mode `:6543` requires `?pgbouncer=true`.)
  - **Migrations (`DIRECT_URL` / operator CLI):** Direct IPv6 connection (from operator workstation) or Supavisor Session Mode (`:5432`) using the owner/migration role (`postgres`), because `prisma migrate deploy` acquires PostgreSQL advisory locks.

---

## 6. Restricted Runtime Identity Verification (**Verified**)

- **Test Executed:** Created isolated local login role `sahachara_runtime_test` (`LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS IN ROLE sahachara_app_runtime`), launched the compiled backend `dist-server/server.mjs` against `sahachara_ops_test_db`, and executed live HTTP + SQL checks:
  - `/health/ready` returned `200` with `triggers: "active"`.
  - `SUPER_ADMIN` login, `GET /api/sync/versions`, `POST /api/patients` (`201`), `SECURITY DEFINER` trigger bumping `patients` `sync_version`, `PATCH /api/patients/:id` with `expectedUpdatedAt` (`200`), `GET /api/audit-logs` (`200`), `POST /api/auth/logout` (`200`), and post-logout token rejection (`401`) all **PASSED**.
  - Direct SQL checks confirmed `sahachara_runtime_test` is **blocked** from `DELETE` on `audit_logs`, `UPDATE` on `refund_ledger_entries`, direct `INSERT` on `sync_versions`, and `ALTER TABLE` DDL.
- **Production Provisioning Procedure:** After applying pending migrations as `postgres`, create a dedicated login role in Supabase SQL Editor (`CREATE ROLE sahachara_prod_runtime LOGIN PASSWORD '<strong-random-password>' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS IN ROLE sahachara_app_runtime;`) and configure Render's `DATABASE_URL` with it.

---

## 7. Backup Architecture & 8. Backup Scheduling and Retention Proposal

- **Supabase Free Reality:** Zero automated daily backups and zero PITR on Supabase Free.
- **Zero-Cost Logical Backup Solution:**
  - [scripts/backup-db.sh](file:///Users/highflyer/Desktop/Sahachara_Ops/scripts/backup-db.sh): `pg_dump --format=custom --no-owner --no-acl` -> `pg_restore --list` TOC check -> `openssl enc -aes-256-cbc -pbkdf2 -iter 100000 -salt` -> `.sha256` integrity sidecar -> `umask 077` & `trap` cleanup of unencrypted temp dump -> retention pruning (`BACKUP_RETENTION_COUNT=14`).
  - [scripts/restore-db.sh](file:///Users/highflyer/Desktop/Sahachara_Ops/scripts/restore-db.sh): SHA-256 verification -> OpenSSL decryption -> `pg_restore --list` -> `pg_restore --no-owner --no-acl --exit-on-error` -> **automatic post-restore session invalidation** (`user_sessions.revokedAt = NOW()`, `users.sessionInvalidBefore = NOW()`).
- **What `pg_dump` Does Not Capture:** Cluster-wide roles (`sahachara_app_runtime`, `service_role`), Render/Vercel/Supabase environment variables, DNS records, and external Supabase Auth/Storage buckets (if used). These must be stored in an offline encrypted password manager / infrastructure vault.
- **Proposed Schedule (Requires Stakeholder Approval):**
  - **Frequency:** Daily end-of-clinic encrypted backup by designated administrator (or GitHub Actions scheduled workflow with encrypted artifact/off-site storage if authorized) -> **RPO: 24 hours**, **RTO: < 30 minutes** (demonstrated local restore < 1 second on synthetic dataset; production depends on network transfer).
  - **Key Custody:** `BACKUP_ENCRYPTION_KEY` stored exclusively in offline administrator password manager — never alongside `.dump.enc` files or in Git.
  - **Restore Testing:** Monthly restore drill into an isolated local DB.

---

## 9. Actual Local Disaster Recovery Drill & 10. Measured Results (**Verified**)

Executed end-to-end against isolated local databases (`sahachara_dr_source` -> `sahachara_dr_recovered`, then dropped cleanly):

| Drill Metric / Check | Measured / Observed Result |
| :--- | :--- |
| Baseline Source Counts | `users=16`, `patients=1`, `invoices=1`, `triggers=22`, `rls_tables=39` (plus active `user_sessions` token) |
| Encrypted Backup Duration (`scripts/backup-db.sh`) | **195 ms** (`272,128 bytes` `.dump.enc`, SHA-256 verified) |
| Decrypt & Restore Duration (`scripts/restore-db.sh`) | **673 ms** (SHA-256 verified, TOC validated, restored, sessions invalidated) |
| Recovered Counts & Integrity | `users=16`, `patients=1`, `invoices=1`, `triggers=22`, `rls_tables=39`, `post_restore_revoked_sessions=1` |
| Compiled Server Startup on Recovered DB | `/health/ready` `triggers: "active"`, pre-restore token rejected (`401`), fresh login succeeded (`200`), patient & invoice APIs accessible |

---

## 11. Pending Migration Verification & 12. Production Migration Runbook (**Prepared but not executed**)

| Order | Migration | SHA-256 Checksum | Purpose |
| :--- | :--- | :--- | :--- |
| 1 | `20261125000000_performance_indexes` | `9f7ca24fd71180c6470ae8eb85c9a084da1dab6768dd4795bcb793a8e270490c` | Query performance indexes |
| 2 | `20261125010000_sync_versions` | `0efb88889573ad7266482786f8006162a71eb89c0c43f6b33e6e4ac7091c20f6` | `sync_versions` ledger table |
| 3 | `20261125020000_atomic_sync_triggers` | `2cc6e26380325f122cd1b9426601cfa7d29abf617c4b62738bbb330300b4e77a` | `bump_sync_domain()` & 22 `trg_sync_*` triggers |
| 4 | `20261126000000_security_hardening` | `46c9d6925f942edd0e609f259f0b99f0eba2989b0f359b44a694def6d8eea443` | `REVOKE EXECUTE` on `bump_sync_domain()` from `anon`/`authenticated` |
| 5 | `20261126010000_session_lifecycle_and_runtime_role` | `4660548f6bc42f3fb690a1e07137fe31c127decc27720157a604b09dfb66075c` | `user_sessions`, `sessionInvalidBefore`, `sahachara_app_runtime` |
| 6 | `20261126020000_runtime_role_rls_policies` | `17a43bed54968ff7f5b1d130b430d6755ad73b0e2192e4c97507d75f1b9b05c6` | RLS policies `TO sahachara_app_runtime` |

- **Runbook Sequence:** (1) Announce maintenance window; (2) Run `scripts/backup-db.sh` against production `DIRECT_URL` and verify `.sha256`; (3) Run `npx prisma migrate status`; (4) Run `npx prisma migrate deploy` with owner credentials; (5) Verify `22` `trg_sync_*` triggers and `39` RLS tables; (6) Deploy backend; (7) Verify `/health/ready`; (8) Deploy frontend; (9) Abort & restore from pre-migration backup if any migration fails mid-way.

---

## 13. Deployment Sequence & 14. Rollback Procedure

- **Compatibility:**
  - The **new backend** requires all 6 migrations before startup (`/health/ready` checks `>= 22` triggers and `registerActiveUserChecker` queries `user_sessions` and `sessionInvalidBefore`).
  - The **old backend** remains compatible with additive migrations 1–6 (no existing columns dropped).
- **Coordinated Sequence:** Backup DB -> Apply 6 migrations -> Provision `sahachara_prod_runtime` login -> Update Render `DATABASE_URL` & deploy backend -> Verify `/health/ready` -> Deploy frontend.
- **Rollback Criteria:** Rolling back Render/Vercel code does NOT revert schema migrations. If a code bug occurs post-deploy, roll back Render/Vercel to the previous commit (safe with additive schema). Only restore the pre-migration `.dump.enc` backup if data corruption occurred (acknowledging loss of writes performed after the backup timestamp).

---

## 15. Authentication Cutover Plan (**Prepared but not executed**)

- Legacy bearer tokens without `jti` remain temporarily supported on active accounts until their `exp` or until `sessionInvalidBefore` is stamped, while all new logins/activations/password changes issue `jti`-backed `user_sessions` tokens.
- To force immediate clean cutover to `jti`-backed sessions after deployment, run `UPDATE public.users SET "sessionInvalidBefore" = NOW();` once in production so all staff re-authenticate cleanly.
- Browser `localStorage` bearer storage remains mitigated by CSP, zero DOM sinks, 15-minute idle auto-lock, and cross-tab `storage` sign-out.

---

## 16. Vercel Commercial Usage Assessment (**Blocked / Requires stakeholder approval**)

- **Official Policy Finding:** Vercel's Terms of Service state: *"You shall only use the Services under a Hobby plan for your personal or non-commercial use."* Operating **Sahachara_Ops** for Sahachara Ayurveda (a clinical/commercial healthcare organization) is **not permitted** on Vercel Hobby and risks unannounced project/account suspension.
- **Zero-Cost Compliant Alternatives (No Purchase Required):**
  1. **Cloudflare Pages (Free):** Permits commercial usage, unlimited bandwidth, custom domains, and TLS.
  2. **Same-Origin Static Serving on Render Free:** Serve `dist/` directly from Express on Render Free (eliminates cross-origin CORS and enables future `HttpOnly` cookie auth, at the cost of sharing Render Free's cold start).
- **Status:** Classified as a **Production Release Blocker** pending stakeholder decision (upgrade Vercel to Pro vs. migrate frontend to Cloudflare Pages Free or Render static serving).

---

## 17. Environment Variable Inventory & 18. Secret Rotation Procedure

| Variable | Scope | Mandatory | Sensitive | Failure Behavior When Missing |
| :--- | :--- | :--- | :--- | :--- |
| `NODE_ENV` | Backend | Yes | No | Dev fallbacks enabled if not `production` |
| `PORT` | Backend | Yes (Render sets) | No | Defaults to `3000` |
| `DATABASE_URL` | Backend | Yes | **Yes** | Fail-closed HTTP `503` on protected routes/login in production |
| `SESSION_SECRET` | Backend | Yes | **Yes** | Process exits/fails closed on startup in production |
| `CLIENT_URL` | Backend | Yes | No | CORS rejects frontend origin |
| `INITIAL_SUPER_ADMIN_EMAIL` / `NAME` / `PASSWORD` | Backend | Bootstrap only | **Yes** | Skips initial bootstrap if already seeded |
| `SUPABASE_URL` / `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` | Backend | Optional | **Yes** (Service Role) | Secondary Supabase mirror inactive |
| `NEW_RELIC_LICENSE_KEY` / `NEW_RELIC_APP_NAME` / `NEW_RELIC_ENABLED` | Backend | Optional | **Yes** | APM disabled gracefully |
| `LOGTAIL_SOURCE_TOKEN` / `LOGTAIL_INGESTING_HOST` / `BETTER_STACK_HEARTBEAT_URL` | Backend | Optional | **Yes** | Falls back to sanitized stdout |
| `VITE_API_BASE_URL` | Frontend | Yes | No | Calls relative `/api` (fails cross-origin) |
| `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` | Frontend | Optional | No (Public) | Direct Supabase client disabled |
| `VITE_NEW_RELIC_*` / `VITE_BETTER_STACK_*` | Frontend | Optional | No (Public) | Client telemetry disabled |
| `BACKUP_ENCRYPTION_KEY` | Operator CLI | Backup/Restore | **Yes** | Backup/restore scripts exit `1` |

- **Controlled Rotation Procedure:** Rotate `SESSION_SECRET` (invalidates all active tokens -> staff re-login), `DATABASE_URL` / runtime role password, `SUPABASE_SERVICE_ROLE_KEY`, and observability tokens one at a time via Render/Supabase/BetterStack/NewRelic dashboards, followed by `/health/ready` verification.

---

## 19. DNS, TLS & Cross-Origin Configuration (**Verified** locally; DNS **Prepared but not executed**)

- `server.ts` enforces strict CORS allowlist (`https://os.sahachara.com` + `CLIENT_URL`), HSTS in production (`max-age=31536000; includeSubDomains`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, and `Cache-Control: no-store` on `/api/*`.
- `vercel.json` enforces `Content-Security-Policy` (`connect-src 'self' https://sahachara-ayurveda-backend.onrender.com https://*.supabase.co https://*.nr-data.net https://*.betterstackdata.com`).

---

## 20. Operational Monitoring (**Verified** in code)

- New Relic (`newrelic.cjs`) + Better Stack Logtail (`server/telemetry/logger.ts` + `sanitizer.ts`) capture startup, DB errors, `/health/ready` failures, HTTP 5xx, auth failures, and latency while redacting tokens, passwords, PINs, and patient markers.
- Free-tier alerting: Configure Better Stack Heartbeat / Render deploy failure emails without adding continuous artificial traffic to Render Free.

---

## 21. Healthcare Governance Decisions (India — Technical vs. Legal)

- **Applicable Frameworks:** **Digital Personal Data Protection Act, 2023 (DPDPA)** (Data Fiduciary obligations, explicit consent notices, breach reporting to DPBI, security safeguards), **NMC/MCI Medical Record Retention** (minimum 3 years inpatient retention overriding erasure requests via legal-obligation exception), and **MoHFW EHR Standards / ABDM** (interoperability & localization considerations).
- *Note:* Technical controls (RBAC, immutable `audit_logs`, encrypted backups) support compliance but **do not** constitute legal compliance on their own; institutional privacy notices, retention schedules, DPO/breach escalation contacts, and shared-workstation SOPs require stakeholder sign-off.

---

## 22. Remaining Verification Requirements (Carried Forward)

| Requirement | Target Phase | Status |
| :--- | :--- | :--- |
| Full restricted-runtime application execution | **Phase 5 (Completed)** | **Verified** via `sahachara_runtime_test` + `dist-server/server.mjs` |
| Encrypted backup & DR drill | **Phase 5 (Completed)** | **Verified** (`195 ms` backup / `673 ms` restore) |
| Legacy-token cutover execution | Production Release Window | **Prepared but not executed** |
| Browser pagination, multi-tab & PDF E2E | Deferred Final Toolkit (Playwright) | **Deferred to final toolkit verification** |
| Sustained realistic workload testing | Deferred Final Toolkit (k6) | **Deferred to final toolkit verification** |

---

## 23. Source Modifications, 24. Final Verification Results & 25. Infrastructure Costs

- **Application Source Modifications:** **None** (frozen manifest `788e8e3512460a012244bbadd3cc4242e25221bcfc843855fc25094837625f4d` intact). Added operational scripts `scripts/backup-db.sh` and `scripts/restore-db.sh`.
- **Final Verification Results:** Manifest intact (`exit 0`), restricted runtime login E2E (`exit 0`), encrypted DR drill (`exit 0`), migration checksums verified (`exit 0`).
- **Additional Recurring Infrastructure Cost:** **\$0.00/month**.

---

## 26. Production Release Blockers & 27. Stakeholder Approval Checklist

- **Release Blockers:**
  1. **Vercel Hobby Commercial Usage Restriction** (must approve migration to Cloudflare Pages Free / Render static serving OR Vercel Pro).
  2. **Authorized Maintenance Window** to execute the 6 pending PostgreSQL migrations and provision `sahachara_prod_runtime`.
- **Stakeholder Approval Checklist:**
  - [ ] Approve frontend hosting resolution (Cloudflare Pages Free vs. Render static serving vs. Vercel Pro).
  - [ ] Approve maintenance window for production backup + 6 pending migrations.
  - [ ] Approve provisioning `sahachara_prod_runtime` DB credential on Render.
  - [ ] Approve legacy-token cutover (`sessionInvalidBefore = NOW()`) post-deploy.
  - [ ] Designate backup custodian & offline `BACKUP_ENCRYPTION_KEY` vault.
  - [ ] Sign off on Indian DPDPA / NMC retention & incident escalation policy.
