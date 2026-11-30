# Sahachara_Ops — Production Upgrade & Release Report (Phases 9–13)

- **Date:** 2026-11-29
- **Repository:** `QuebecTech777/Sahachara_Ops` (`/Users/highflyer/Desktop/Sahachara_Ops`)
- **Branch / Base Commit:** `fix/production-auth-rbac-lifecycle` @ `6c08dfe45ccf30a29535200eb546ee0d502bc372`
- **Frozen Source Manifest (`RELEASE_SOURCE_MANIFEST_SHA256.txt`):** `031d93f1aae1a3ad947e40f2f28902f01e0a39e54ec53e9d2e662b44360800cb` (**Verified** — regenerated after final `.gitignore`, appointment `Asia/Kolkata` timezone fix, and backend `MAINTENANCE_MODE` write-freeze guard)
- **Additional Recurring Infrastructure Cost:** **\$0.00/month** (retains Vercel Hobby, Render Free, Supabase Free, existing GitHub integrations, and existing observability)
- **Overall Execution Gate:** **PAUSED AT PHASE 11 STEP 4/5 (`sahachara_prod_runtime` PROVISIONING & RENDER ENV COORDINATION)** — Encrypted production backup verified; all `6` pending Supabase migrations (`30/30`) applied and verified; awaiting operator `sahachara_prod_runtime` provisioning + Render `DATABASE_URL` coordination before `main` commit & push.

---

## 1. Executive Summary

| Phase | Scope | Status |
| :--- | :--- | :--- |
| **Phase 9** | Read-Only Production Environment Inventory | **Verified** |
| **Phase 10** | Compatibility Assessment, Timezone/Maintenance Fixes & Final Qualification (`8/8` Playwright + all regression suites) | **Verified** |
| **Phase 11 (Backup & Migrations)** | Authenticated Encrypted Backup (`sahachara_ops_backup_20261128T214556Z.dump.enc`) + `6` Supabase Migrations (`30/30` applied, `40/40` RLS/FORCE RLS, `22` sync triggers, `user_sessions`, `sahachara_app_runtime`) | **Successfully executed** |
| **Phase 11 (Runtime & Render)** | Provision `sahachara_prod_runtime` + Coordinate Render `DATABASE_URL` + Commit/Push `main` | **Requires operator action** (vault password + Render Dashboard) |
| **Phase 12** | Vercel Hobby Frontend Upgrade (`main`) & Acceptance | **Not executed** (awaits Phase 11 push; unresolved Vercel Hobby commercial-use policy risk) |
| **Phase 13** | Production Monitoring & Release Closure | **Not executed** (depends on Phases 11–12) |

---

## 2. Production Inventory & Hosting-Plan Eligibility (Phase 9)

### 2.1 Read-Only Live Endpoint Probes
- **Frontend (`https://os.sahachara.com`):**
  - `HTTP/2 200`, `server: Vercel`, `x-vercel-cache: HIT`, `x-vercel-id: bom1::l45l9-1795899785059-c112d610b2a9`, `last-modified: Thu, 26 Nov 2026 00:39:46 GMT`.
  - Security headers observed: `strict-transport-security: max-age=63072000`, `x-content-type-options: nosniff`, `x-frame-options: SAMEORIGIN`, `x-xss-protection: 1; mode=block`, `referrer-policy: strict-origin-when-cross-origin`.
- **Backend (`https://sahachara-ayurveda-backend.onrender.com`):**
  - Initial 20s probe timed out (`curl` exit `28`) due to Render Free cold-start sleep (`Accepted operational limitation`).
  - Subsequent 60s probe of `/health` returned `HTTP 200` in `0.459s`: `{"status":"operational","clinic":"Sahachara Ayurveda Yoga Ecoliving","code":"SAH","domain":"os.sahachara.com",...}`.
  - `/health/ready` returned `HTTP 404` (`Not Found`), confirming live production runs an older backend build prior to the `/health/ready` readiness endpoint (`server.ts:159`).

### 2.2 GitHub Integration, Deployed Commits, CLI & Database Inventory
- **GitHub Repository:** `QuebecTech777/Sahachara_Ops` (`public`, default branch `main`, authenticated `gh` account `QuebecTech777`).
- **Connected Production Branches & Live Deployed Commit Identifiers (`gh api`):**
  - **Render Backend (`main - sahachara-ayurveda-backend`):** Connected to **`main`**; current deployed commit SHA **`7c7f004727add285ad841c15ae04ebec9b6c3aa2`** (`created_at: 2026-11-20T20:04:05Z`, GitHub Deployment ID `7951318176`). Auto-deploys on push/merge to `main`.
  - **Vercel Frontend (`sahachara/sahachara_ops` -> `https://os.sahachara.com`):** Connected to **`main`** for production (`7c7f004727add285ad841c15ae04ebec9b6c3aa2` -> `https://vercel.com/sahachara/sahachara_ops/5hcAzR4qkdUXr42JX7PJhnVbWLSr`); also auto-deploys Preview builds on pushes to feature branches such as `fix/production-auth-rbac-lifecycle` (`6c08dfe45ccf30a29535200eb546ee0d502bc372`).
  - **Simultaneous Auto-Deploy Risk:** Pushing/merging to `main` triggers **both** Render and Vercel automatically; therefore, an active maintenance window (or temporary Vercel auto-deploy pause) is required until Render `/health/ready` returns `HTTP 200`.
- **Git Working-Tree & Exclusion Audit:**
  - Local `HEAD` (`fix/production-auth-rbac-lifecycle` @ `6c08dfe45ccf30a29535200eb546ee0d502bc372`) is `2` commits ahead of `origin/main` (`7c7f004`), with `28` modified files (`7942 insertions(+), 1599 deletions(-)`) plus untracked migrations, scripts, tests, docs, and `LOGIN_05a89b00.webp`.
  - `.gitignore` excludes `node_modules/`, `build/`, `dist/`, `dist-server/`, `coverage/`, `test-results/`, `.DS_Store`, `*.log`, `.env*` (except `.env.example`), `backups/` (containing 4 legacy Nov 14 dumps), and `.aistudio/`. Verified via `git status --short`: no untracked build/test-result artifacts remain visible for staging.
  - **Appointment Clinic Timezone (`Asia/Kolkata`) Defect Found, Fixed & Verified:**
    - *Root Cause:* `NewAppointmentModal.tsx:67` sent naive `${date}T${isoTime}` without `+05:30`; under UTC Render runtime `new Date(...)` parsed `09:00 AM` as `09:00:00Z` (`14:30 IST`), `AppointmentsScheduleView.tsx` computed `todayStr` via UTC `.toISOString()`, and `server/prismaService.ts` used `setUTCHours(0..23)` and server-local `toLocaleTimeString` for walk-ins.
    - *Fix Applied (Historical Data Preserved, Zero Migrations):* `NewAppointmentModal.tsx` sends `+05:30`; `AppointmentsScheduleView.tsx` computes `todayStr` and `getClinicAppointmentDate()` in `Asia/Kolkata`; `server/prismaService.ts` adds `CLINIC_TIMEZONE = 'Asia/Kolkata'`, `parseClinicDateTime()`, and `getClinicDayBounds()` across booking, conflict detection, daily filtering, walk-in intake, and reception queue.
    - *Verification:* `TZ=UTC npm run test:unit` (`7/7` passed, including `tests/unit/appointmentTimezone.test.ts`); Playwright `7a` (`Asia/Kolkata` browser) and `7b` (`UTC` browser) under `TZ=UTC` backend both booked `09:00 AM`, persisted `T03:30:00.000Z`, displayed clinic date + `09:00 AM`, and rejected duplicate booking with `409`.
  - **Backend Maintenance Write-Freeze Guard (`server.ts`):** Added `MAINTENANCE_MODE === 'true'` middleware blocking `POST`/`PUT`/`PATCH`/`DELETE` under `/api` (except `/auth/logout`) with `HTTP 503` (`code: 'MAINTENANCE_MODE'`). Verified under `MAINTENANCE_MODE=true`: `GET /health` → `200`, `POST /api/patients` → `503 MAINTENANCE_MODE`.
  - **Backup Tooling Readiness (`scripts/backup-db.sh`):** `pg_dump` (`/opt/homebrew/opt/postgresql@16/bin/pg_dump`), `psql`, and `openssl` verified present; production execution requires `PG_BIN_DIR=/opt/homebrew/opt/postgresql@16/bin`, `ALLOW_PRODUCTION_BACKUP=true`, direct Supabase `5432` URL, and off-host `BACKUP_ENCRYPTION_KEY`.
- **Local CLIs:** `vercel` installed (`/usr/local/bin/vercel`, unauthenticated — `NO_.VERCEL_DIR`); `gh` installed and authenticated (`QuebecTech777`); `render` and `supabase` CLIs **not installed**; `docker` installed but daemon inactive (`DOCKER_UNAVAILABLE`).
- **Configured `.env` Variable Names (values redacted):** `PORT`, `DATABASE_URL` (host `aws-0-ap-south-1.pooler.supabase.com`), `TEST_DATABASE_URL`, `SESSION_SECRET`, `INITIAL_SUPER_ADMIN_PASSWORD`.
- **Read-Only Prisma Status (`npx prisma migrate status` against `aws-0-ap-south-1.pooler.supabase.com:5432`):**
  - `30` migrations in `prisma/migrations/`; `24` applied (`0_init` through `20261114050000_supabase_row_level_security`); **`6` pending**.
- **Hosting-Plan Eligibility Assessment:**
  - **Render Free (`render.yaml` `plan: free`):** Eligible with accepted cold-start behavior (`Accepted operational limitation`).
  - **Supabase Free:** Eligible within free-tier database/bandwidth limits (`Accepted operational limitation`).
  - **Vercel (`sahachara/sahachara_ops`, Hobby retained by owner decision):** **Unresolved hosting-policy risk (`Blocked / Non-compliant policy risk`)** — Project owner decided to retain Vercel Hobby (`\$0.00/month`). Official Vercel Terms of Service prohibit commercial/institutional clinical usage on Hobby; stakeholder risk acceptance does not establish provider permission. Production deployment remains **Requires authorization** and carries this unresolved hosting-policy limitation.

---

## 3. Source & Artifact Integrity Verification

- `shasum -a 256 -c RELEASE_SOURCE_MANIFEST_SHA256.txt --quiet` -> **PASS** (exit `0`).
- `shasum -a 256 RELEASE_SOURCE_MANIFEST_SHA256.txt` -> `031d93f1aae1a3ad947e40f2f28902f01e0a39e54ec53e9d2e662b44360800cb` (**Verified**).
- `public/assets/aistudio/LOGIN_05a89b00.webp` -> `130K` verified present.
- `scripts/backup-db.sh` (`3.3K`) and `scripts/restore-db.sh` (`3.0K`) verified present (`shellcheck` passed in pre-release verification).

---

## 4. Compatibility Assessment (Old/New Frontend, Backend & Schema)

- **Schema -> Old Backend Compatibility:** The 6 pending migrations are additive (`CREATE INDEX`, `sync_versions` table & triggers, `user_sessions` lifecycle columns, `sahachara_prod_runtime` role & RLS policies) and do not drop or rename columns used by the running backend.
- **New Backend -> Existing Data Compatibility:** Preserves all existing nullable demographic/appointment columns (`middleName`, `preferredLanguage`, `communicationPreference`, `secondaryPhone`, `emergencyContact*`, `reminderSent`, `reminderChannel`); `mapDbPatientToPatient()` omits undefined `communicationPreference` rather than fabricating `'sms'`.
- **Upgrades Order Required:** (1) Verified pre-migration Supabase backup -> (2) Apply 6 Prisma migrations + provision `sahachara_prod_runtime` -> (3) Deploy Render backend + verify `/health/ready` -> (4) Deploy Vercel frontend (once plan-eligible) -> (5) Verify live login, RBAC, and sync.
- **Session Cutover Behavior:** Deploying `20261126010000_session_lifecycle_and_runtime_role` + new backend invalidates legacy stateless/pre-`jti` sessions (`user_sessions` + `sessionInvalidBefore` enforcement), requiring staff re-login after cutover (`Accepted operational limitation`).

---

## 5. Pending Production Migrations Inventory (`6` Pending)

| # | Migration Directory | SHA-256 (`migration.sql`) |
| :---: | :--- | :--- |
| 1 | `20261125000000_performance_indexes` | `9f7ca24fd71180c6470ae8eb85c9a084da1dab6768dd4795bcb793a8e270490c` |
| 2 | `20261125010000_sync_versions` | `0efb88889573ad7266482786f8006162a71eb89c0c43f6b33e6e4ac7091c20f6` |
| 3 | `20261125020000_atomic_sync_triggers` | `2cc6e26380325f122cd1b9426601cfa7d29abf617c4b62738bbb330300b4e77a` |
| 4 | `20261126000000_security_hardening` | `46c9d6925f942edd0e609f259f0b99f0eba2989b0f359b44a694def6d8eea443` |
| 5 | `20261126010000_session_lifecycle_and_runtime_role` | `4660548f6bc42f3fb690a1e07137fe31c127decc27720157a604b09dfb66075c` |
| 6 | `20261126020000_runtime_role_rls_policies` | `17a43bed54968ff7f5b1d130b430d755ad73b0e2192e4c97507d75f1b9b05c6` |

---

## 6. Operator Runbook & Final Authorization Checkpoint (Phases 11–13)

### 6.1 Exact Operator Execution & Rollback Instructions
1. **Maintenance Window & Backend Write-Freeze:** Set `MAINTENANCE_MODE=true` on the Render backend service (blocks `/api` writes with `503 MAINTENANCE_MODE` while keeping `/health` `200`) and pause Vercel auto-deploy on `main` (or maintain the maintenance banner/freeze) until Render `/health/ready` is `200`.
2. **Authenticated Encrypted Backup (Off-Host Key Custody):** Generate/retrieve `BACKUP_ENCRYPTION_KEY` in the operator password manager/vault (never store alongside backups or paste in chat), then run against the direct Supabase `5432` URL:
   `PG_BIN_DIR=/opt/homebrew/opt/postgresql@16/bin ALLOW_PRODUCTION_BACKUP=true DATABASE_URL="<direct-5432-url>" BACKUP_ENCRYPTION_KEY="<vault-key>" ./scripts/backup-db.sh`
   Verify both `.dump.enc` and `.dump.enc.hmac` exist and copy them to encrypted off-host storage.
3. **Database Migrations & Restricted Runtime Role:** Run `npx prisma migrate deploy` against the direct `5432` Supabase URL (`6` pending migrations), verify indexes/RLS/session tables/`22` sync triggers, and provision `sahachara_prod_runtime` (`GRANT sahachara_app_runtime TO sahachara_prod_runtime`) with a vault-stored password.
4. **Render Configuration & GitHub Cutover:** Update Render `DATABASE_URL` to `sahachara_prod_runtime`, set `TRUST_PROXY_HOPS` and observability keys if used, commit the verified release candidate (`031d93f1aae1a3ad947e40f2f28902f01e0a39e54ec53e9d2e662b44360800cb`), push/merge to `main`, and verify Render `/health` + `/health/ready` (`200`) and deployed commit SHA before resuming Vercel `main` deployment (`https://os.sahachara.com`).
5. **Session Invalidation, Acceptance & Resume:** Force staff re-login (new `user_sessions` `jti` tokens), run read/clinical smoke checks (`09:00 AM IST` appointment, patient/billing/RBAC), clear `MAINTENANCE_MODE`, monitor logs/error rates, and if a migration/cutover failure occurs prior to new legitimate writes, restore via `./scripts/restore-db.sh` and revert `main`.

### 6.2 Final Outstanding Operator Authorization Checklist
1. **Confirm Maintenance Window & Staff Notice:** Active window approved; staff notified of write-freeze and mandatory re-login.
2. **Confirm Backup Key & Direct `5432` Supabase Access:** `BACKUP_ENCRYPTION_KEY` held off-host and direct PostgreSQL connection available locally/CI.
3. **Authorize Production Cutover:** Explicit operator approval to execute encrypted backup, `6` Supabase migrations, `sahachara_prod_runtime` provisioning, Render env update (`MAINTENANCE_MODE` + `DATABASE_URL`), commit & push to `main`, and Vercel Hobby cutover (with unresolved Vercel Hobby commercial-use policy risk acknowledged).

---

## 7–25. Execution Records for Phases 11–13, Security, Monitoring, Blockers & Sign-Off

- **Pre-Migration Backup (`Successfully executed` & `Verified`):**
  - `backups/sahachara_ops_backup_20261128T214556Z.dump.enc` (`542016` bytes, AES-256-CBC, PBKDF2 `100000` iterations) + `.hmac` (`65` bytes), created with PostgreSQL 17.12 against Supabase PostgreSQL 17.11.
  - Operator confirmed `PG17_DECRYPT_AND_LIST_OK`, off-host encrypted storage, separate key custody, and active write quiescence (`pg_stat_activity` active/idle-in-transaction = `0`).
- **Production Migrations (`Successfully executed` & `Verified`):**
  - `npx prisma migrate deploy` applied all `6` pending migrations (`20261125000000`–`20261126020000`) cleanly (`exit 0`).
  - Post-migration read-only SQL verification confirmed: `migrations_applied = 30`, `tables_total = 40`, `rls_enabled = 40`, `force_rls = 40`, `sync_triggers_enabled = 22`, `user_sessions_exists = t`, `sessionInvalidBefore_exists = t`, `sahachara_app_runtime_exists = t`.
  - Live Render `/health` (120s timeout): `HTTP 200` in `1.003s` (`"status":"operational"`).
- **Runtime Role Verification (`Blocked` — `NOINHERIT` Fix Required):**
  - `sahachara_prod_runtime` exists (`rolcanlogin = t`, `rolsuper = f`, `rolbypassrls = f`, member of `sahachara_app_runtime`), and `sahachara_app_runtime` has `SELECT/INSERT` on `users`/`user_sessions` and `f` on `audit_logs` DELETE / `refund_ledger_entries` UPDATE / `sync_versions` INSERT.
  - **Defect Detected:** `sahachara_prod_runtime` was created with `rolinherit = f` (`NOINHERIT`). Because Prisma connects directly without `SET ROLE sahachara_app_runtime`, `ALTER ROLE sahachara_prod_runtime INHERIT;` + Supavisor pooler login verification is required before `main` push and Render `DATABASE_URL` cutover.
- **Sections 9–15 (Render/Vercel Deployments, Acceptance):** `main` commit/push, Render/Vercel auto-deploy, and acceptance **Not executed** yet (awaiting `INHERIT` fix + pooler login confirmation).
- **Sections 16–18 (Observability, Monitoring, Alerting & Free-Tier Limits):** Configured in codebase (`New Relic` / `Better Stack` env vars in `.env.example` and `vercel.json` CSP); live activation on Render/Vercel **Requires authorization**; Render Free cold starts (~20–45s) and Supabase Free limits documented as **Accepted operational limitation**.
- **Sections 19–22 (Rollback Plan, Residual Risks, Non-Executed Checks, Production Blockers):**
  - **Rollback Plan:** Restore pre-migration encrypted backup via `scripts/restore-db.sh` and redeploy prior Render/Vercel release if post-migration verification fails.
  - **Non-Executed Checks:** `OWASP ZAP` container scan (**Not executed** — `DOCKER_UNAVAILABLE`); live production E2E/auth/sync smoke tests (**Not executed** — gated on Phase 10 authorization).
  - **Pre-Release Local Verification Reference (Final Frozen Source `031d93f1aae1a3ad947e40f2f28902f01e0a39e54ec53e9d2e662b44360800cb`):**
    - `npx prisma validate`, `npm run lint`, `npm run build` (42 chunks), `npm run build:server` (`712.2kb`), `TZ=UTC npm run test:unit` (`7/7`), `test:auth-guard`, `test:api-security`, `test:data-elimination`, `test:rls` (`49/49`) — **PASS**.
    - `CI=true npm test` (13 suites) — **PASS** (`exit 0`; production DB probe skipped in isolated test env).
    - `verify-sync-and-reliability.ts` (`18/18`), `verify-phase3b-hardening.ts` (`13/13`), `verify-security-phase4.ts` (`14/14`), `verify-phase4b-closure.ts` (`21/21`), `verify-rate-limiting-nat.ts` (`8/8`) — **PASS**.
    - Combined Playwright Chromium Suite (`tests/e2e/qualification.spec.ts`, `TZ=UTC` backend, `1,000+` seeded dataset): **8 passed (30.2s)** (`1`–`7b`, covering `Asia/Kolkata` + `UTC` browser contexts).
- **Sections 23–25 (Final Classification, Operator Next Steps & Release Closure):**
  - **Classification:** **Locally Qualified & Frozen Release Candidate — Blocked at Phase 11 Production Execution (Operator Infrastructure Access & Backup Key Custody Required)**.
  - **Exact Operator Unblock Actions:** (1) Suspend/write-freeze the currently deployed Render backend (`7c7f004`, which lacks `MAINTENANCE_MODE` middleware) and pause Vercel `main` auto-deploy in dashboards; (2) Execute `./scripts/backup-db.sh` with off-host `BACKUP_ENCRYPTION_KEY` and direct Supabase `5432` URL; (3) Apply `npx prisma migrate deploy` (`6` pending migrations) and provision `sahachara_prod_runtime`; (4) Set Render env vars (`MAINTENANCE_MODE=true`, `DATABASE_URL` for `sahachara_prod_runtime`) and commit/push `031d93f1aae1a3ad947e40f2f28902f01e0a39e54ec53e9d2e662b44360800cb` to `main`.
