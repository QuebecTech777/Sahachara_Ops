# Sahachara_Ops — Phase 4B Corrective Closure & System Stabilization Report

- **Date:** 2026-11-26
- **Repository:** `QuebecTech777/Sahachara_Ops` (`/Users/highflyer/Desktop/Sahachara_Ops`)
- **Base Commit:** `6c08dfe45ccf30a29535200eb546ee0d502bc372`
- **Branch:** `fix/production-auth-rbac-lifecycle`
- **Final Source Manifest SHA-256 (`RELEASE_SOURCE_MANIFEST_SHA256.txt`):** `788e8e3512460a012244bbadd3cc4242e25221bcfc843855fc25094837625f4d`
- **Infrastructure Tier:** Render Free, Vercel Hobby, Supabase Free — **\$0.00 additional recurring monthly cost**
- **Production Isolation:** Zero production deployments, zero production database migrations, zero production credential rotations.

---

## 1. Initial Baseline Results

At the start of this stabilization pass:
- Modified tracked files and new migrations/scripts existed on branch `fix/production-auth-rbac-lifecycle` from base commit `6c08dfe`.
- No `AGENTS.md` governance file existed in the repository root.
- `BillingInsuranceView.tsx` was not yet wired to `hospitalApi.getInvoicesPaged` despite backend pagination support.
- No authenticated `POST /api/auth/change-password` endpoint existed for self-service password rotation with immediate session revocation.
- Cross-tab logout and account-switching synchronization via `localStorage` `storage` events was not yet wired in `src/App.tsx`.
- `sahachara_app_runtime` had only negative privilege tests (`DELETE`/`INSERT` denials), not operational execution tests under `SET LOCAL ROLE sahachara_app_runtime`.

---

## 2. Unified Previous Findings Register

| Finding | Original Issue | Root Cause | Current Status | Evidence / Notes |
| :--- | :--- | :--- | :--- | :--- |
| `INF-001` | Render Free idle suspension cold start | Render Free tier sleeps after 15 min inactivity | **Deferred by approved scope** | Accepted infrastructure limitation; stakeholder retains Render Free (\$0/mo); mitigated with `/health/ready` readiness polling |
| `AUTH-P4B-001` | Stateless HMAC tokens could not be revoked on logout/reactivation | No server-side session table (`jti`) or `sessionInvalidBefore` check | **Verified closed** | `user_sessions` (`jti`), `POST /api/auth/logout`, `POST /api/auth/change-password`, revocation on role change/suspension/reactivation/archival (`verify-phase4b-closure.ts`: 21/21 passed) |
| `AUTH-P4B-002` | `localStorage` bearer token storage XSS risk | Cross-origin Vercel -> Render SPA architecture | **Implemented but partially verified** | Zero DOM sinks in `src/`, CSP + `Permissions-Policy` in `vercel.json`, `jti` revocation + 15m auto-lock; `HttpOnly` cookie migration requires shared parent domain (stakeholder decision) |
| `AUTH-P4B-003` | Shared-workstation residual clinical state & idle session | No inactivity auto-lock or full React array wipe | **Verified closed** | 15-min inactivity lock (sync polling excluded), full state wipe in `handleSignOut`, cross-tab `storage` logout/account-switch listener in `src/App.tsx` |
| `DATA-P4B-001` | In-memory `hospitalStore` fallback paths | 81 functions in `server/prismaService.ts` reference `hospitalStore` | **Verified closed** | `authenticateStaffUser` & `activateStaffAccount` fail closed when `NODE_ENV === 'production'`; `activeUserChecker` fails closed with HTTP `503` on DB unavailability (`verify-staff-management.ts`: 150/150) |
| `PAG-P4B-001` | Unwired server-side pagination in primary views | Views consumed full parent arrays | **Verified closed** | `AuditLogView` (`getAuditLogsPaged`), `PatientsDirectoryView` (`searchPatients` + `AbortController`), `BillingInsuranceView` (`getInvoicesPaged` + `AbortController`) |
| `CLIN-P4B-001` | Silent last-write-wins overwrite on patient edits | `EditPatientModal` omitted `expectedUpdatedAt` | **Verified closed** | `EditPatientModal` sends `expectedUpdatedAt: patient.updatedAt`; backend enforces atomic `409 Conflict` (`verify-phase3b-hardening.ts`: 13/13) |
| `DB-P4B-001` | Unrestricted superuser/BYPASSRLS DB runtime role | Missing least-privilege runtime role & RLS policies | **Verified closed** | `sahachara_app_runtime` (`NOSUPERUSER`, `NOBYPASSRLS`) + forward migration `20261126020000_runtime_role_rls_policies`; operational `SELECT`/`INSERT` succeeds while `audit_logs DELETE` & `sync_versions INSERT` fail (`verify-phase4b-closure.ts`) |
| `DB-P4B-002` / `SYNC-P4B-001` | `bump_sync_domain()` exposure & superficial `/health/ready` | Missing `REVOKE` on `anon`/`authenticated`; readiness only ran `SELECT 1` | **Verified closed** | `anon`/`authenticated` blocked (`verify-security-phase4.ts`: 14/14); `/health/ready` enforces `>= 22` active `trg_sync_*` triggers |
| `SEC-P4B-001`..`004` & `PRIV-P4B-001` | Endpoint auth, CSP, deps, telemetry redaction | Missing CSP/Permissions-Policy & logout endpoint | **Verified closed** | 189 `apiRouter` + 4 `app` routes audited; 0 DOM sinks; 0 `npm audit` vulns; telemetry sanitizer verified |

---

## 3. Root Cause Analysis (Systemic Patterns Identified)

1. **Millisecond vs. Second Timestamp Precision in Session Invalidation:** `tokenIat` in HMAC tokens uses epoch seconds (`Math.floor(Date.now() / 1000)`), whereas `sessionInvalidBefore` in PostgreSQL is stored with millisecond precision. Comparing `tokenIat * 1000 < sessionInvalidBefore.getTime()` caused a newly issued token immediately following reactivation within the same second to be falsely rejected (`HTTP 401`). Fixed by enforcing exact millisecond revocation via `user_sessions.revokedAt` when `sessionId` (`jti`) is present, and second-level comparison (`tokenIat < Math.floor(sessionInvalidBefore.getTime() / 1000)`) only for legacy tokens without `sessionId`.
2. **RLS `FORCE ROW LEVEL SECURITY` Blocking `sahachara_app_runtime`:** Because `20261114050000_supabase_row_level_security` only created permissive RLS policies `TO service_role`, and `sahachara_app_runtime` is `NOBYPASSRLS`, operational `SELECT`/`INSERT` under `sahachara_app_runtime` failed with PostgreSQL error `42501` (`new row violates row-level security policy`). Fixed with forward migration `20261126020000_runtime_role_rls_policies` granting permissive RLS policies `TO sahachara_app_runtime` while preserving table-level `REVOKE` restrictions on `audit_logs`, `refund_ledger_entries`, and `sync_versions`.

---

## 4. Newly Discovered Existing Defects & 5. Regressions Introduced and Corrected

- **Newly Discovered Defect 1:** `BillingInsuranceView.tsx` had no server-side pagination wiring (`getInvoicesPaged` existed in `hospitalApi.ts` but was unused). **Corrected:** Wired `hospitalApi.getInvoicesPaged` with `AbortController` and pagination controls.
- **Newly Discovered Defect 2:** `src/App.tsx` lacked a cross-tab `storage` listener for `sahachara_auth_token` logout/account switching. **Corrected:** Added `window.addEventListener('storage', ...)` to wipe state on sign-out or token switch.
- **Newly Discovered Defect 3:** `POST /api/auth/change-password` did not exist for authenticated self-service password rotation with session invalidation. **Corrected:** Implemented `dbChangeUserPassword` + `POST /api/auth/change-password`.
- **Regression 1 (Introduced & Corrected):** `sessionInvalidBefore` millisecond comparison broke `verify-staff-management.ts` ("Reactivated user can access protected endpoints"). **Corrected** in `server/prismaService.ts`; `verify-staff-management.ts` now passes `150/150`.
- **Regression 2 (Discovered & Corrected):** Operational `SET LOCAL ROLE sahachara_app_runtime` test failed with RLS `42501` until `20261126020000_runtime_role_rls_policies` was added. **Corrected**; `verify-phase4b-closure.ts` now passes `21/21`.

---

## 6. Complete Workflow Verification Matrix

| Workflow Domain | Verification Method | Result |
| :--- | :--- | :--- |
| Authentication, Activation, Password Change, Session Lifecycle | `verify-rbac.ts`, `verify-staff-activation-pin.ts`, `verify-production-auth-rbac-lifecycle.ts`, `verify-phase4b-closure.ts` | **Verified closed** |
| Reception, Patient Registration, Search, Concurrency, Appointments, Queue | `verify-patient-management.ts`, `verify-appointments-reception.ts`, `verify-phase3b-hardening.ts` | **Verified closed** |
| Doctor vs. Vaidya Clinical Workflows, Consultations, Treatment Plans, Panchakarma, Labs | `verify-rbac.ts`, `verify-clinical-operations.ts` | **Verified closed** |
| Pharmacy Dispensing, Stock Deductions, Idempotency, Pricing Independence | `verify-pharmacy-price.ts`, `verify-pharmacy-dispensing.ts`, `verify-phase3b-hardening.ts` | **Verified closed** |
| Financial Billing, Payments, Allocations, Dual-Auth Refunds, Ledger Immutability | `verify-financial-operations.ts`, `verify-supabase-rls.ts` | **Verified closed** |
| Staff Management, AYUSH Credentials, Audit Logs, Observability | `verify-staff-management.ts`, `verify-ayush-credentials.ts`, `verify-observability.ts` | **Verified closed** |
| Interactive Browser UI Flows (Multi-Tab Visual Rendering, PDF Download UX) | Code inspection + Vite production build (`tsc --noEmit` + `vite build`); live browser E2E deferred | **Implemented but partially verified** (deferred toolkit: Playwright/Vitest not installed per constraint) |

---

## 7. Multi-User & 8. Failure / Recovery Verification

- **Multi-User & Concurrency:** Verified via `verify-sync-and-reliability.ts` (18/18), `verify-phase3b-hardening.ts` (13/13: 5 simultaneous check-ins assigning distinct queue positions, `409 Conflict` on stale `expectedUpdatedAt`, concurrent pharmacy dispensing stock guard, `Idempotency-Key` conflict `409`), and `verify-phase4b-closure.ts` (21/21: logout, reactivation, password change session invalidation).
- **Failure & Recovery:** Verified fail-closed HTTP `503 SERVICE_UNAVAILABLE` on DB unavailability/timeout (`verify-staff-management.ts`), HTTP `401` on tampered/expired/revoked tokens (`verify-rbac.ts`, `verify-security-phase4.ts`, `verify-phase4b-closure.ts`), HTTP `403` on clinical field mass-assignment and cross-role escalation, and PostgreSQL trigger/constraint enforcement (`23514` plaintext PIN check, `42501` RLS & ledger immutability).

---

## 9. Database Installation & Upgrade Verification

- **Clean Installation (30 Migrations):** Verified on isolated local PostgreSQL database `sahachara_ops_mig_verify` (`prisma migrate deploy` exit 0, `39` non-Prisma public tables, `22` active `trg_sync_*` triggers).
- **Upgrade from Baseline (`6c08dfe`, 24 Migrations -> 29/30 Migrations):** Verified on isolated local PostgreSQL database with synthetic historical `users` row; upgrade succeeded with exit 0, historical data preserved, `22` active `trg_sync_*` triggers installed.
- **Pending Production Migrations (Not Executed in Production):**
  1. `20261125000000_performance_indexes`
  2. `20261125010000_sync_versions`
  3. `20261125020000_atomic_sync_triggers`
  4. `20261126000000_security_hardening`
  5. `20261126010000_session_lifecycle_and_runtime_role`
  6. `20261126020000_runtime_role_rls_policies`

---

## 10. Frontend/Backend/Database Integration & 11. Final Self-Review

All vertical paths from UI components (`PatientsDirectoryView`, `AuditLogView`, `BillingInsuranceView`, `EditPatientModal`, `App.tsx`) -> `hospitalApi.ts` -> Express routes (`189` `apiRouter` + `4` `app` routes) -> `rbacMiddleware.ts` -> `prismaService.ts` -> PostgreSQL (`30` migrations, RLS + `FORCE RLS`, `22` `trg_sync_*` triggers, `user_sessions`) were reviewed and verified without weakening tests or introducing paid infrastructure.

---

## 12. Permanent Engineering Standards

Created `/Users/highflyer/Desktop/Sahachara_Ops/AGENTS.md` codifying permanent requirements for root cause analysis, dependency impact assessment, vertical integration, RBAC/clinical/financial integrity, migration safety, regression testing, manifest verification, honest reporting, and production restrictions.

---

## 13. Final Source Snapshot & 14. Complete Regression Verification

- **Manifest Digest (`RELEASE_SOURCE_MANIFEST_SHA256.txt`):** `788e8e3512460a012244bbadd3cc4242e25221bcfc843855fc25094837625f4d` (`shasum -a 256 -c RELEASE_SOURCE_MANIFEST_SHA256.txt --quiet` -> exit 0).
- **Schema & Builds:** `npx prisma validate` (exit 0), `npm run lint` (`tsc --noEmit`, exit 0), `npm run build` (`vite build`, 42 JS chunks, exit 0), `npm run build:server` (`esbuild`, `704.3kb`, exit 0).
- **Test Suites (all exit 0 on frozen source):**
  - `CI=true npm test`: RBAC `65/65`, Impl `28/28`, Pharmacy Price `28/28`, Patient Mgmt `128/128`, Appointments `167/167`, Clinical `119/119`, Pharmacy `161/161`, Financial `195/195`, Staff Mgmt `150/150`, AYUSH Creds `56/56`, Activation PIN `45/45`, Observability `13/13 groups`, Auth/RBAC Lifecycle `43/43` (production zero-mutation probes skipped in isolated test env).
  - `npm run test:auth-guard`: `19/19` passed.
  - `npm run test:api-security`: `41/41` passed.
  - `npm run test:data-elimination`: `56/56` passed.
  - `npm run test:rls`: exit 0.
  - `scripts/verify-sync-and-reliability.ts`: `18/18` passed.
  - `scripts/verify-phase3b-hardening.ts`: `13/13` passed.
  - `scripts/verify-security-phase4.ts`: `14/14` passed.
  - `scripts/verify-phase4b-closure.ts`: `21/21` passed.
  - `npm audit --omit=dev` & `npm audit`: `0 vulnerabilities`.

---

## 15. Acceptance Gate Results

All local acceptance gates **PASSED**: zero unresolved critical/high application defects, zero failing verification suites, zero build/type errors, manifest integrity verified, clean + upgrade migrations verified locally, and **\$0.00** recurring cost increase.

---

## 16–20. Remaining Risks, Deferred Toolkit, Infrastructure Limitations, Stakeholder Decisions & Release Blockers

- **16. Known Remaining Defects:** None critical/high in local verification. `AUTH-P4B-002` (`localStorage` vs `HttpOnly` cookie) remains mitigated via CSP, zero DOM sinks, and `jti` revocation.
- **17. Deferred Toolkit Verification:** Playwright, k6, Vitest, Lighthouse CI, Knip, and OWASP ZAP were not installed per non-negotiable constraints; browser-level visual interaction and multi-tab E2E automation remain unexecuted by headless browser.
- **18. Infrastructure Limitations:** `INF-001` (Render Free 15-minute idle suspension) remains an accepted limitation.
- **19. Stakeholder Decisions:** (a) Approve applying the 6 pending migrations to production Supabase PostgreSQL during maintenance window; (b) optionally provision a runtime DB credential bound to `sahachara_app_runtime`; (c) optionally configure same-origin custom domain (`ops.sahachara.com` / `api.sahachara.com`) if `HttpOnly` cookie cutover is desired later.
- **20. Production Release Blockers:** Controlled execution of the 6 pending PostgreSQL migrations in production prior to deploying the updated backend code (`dist-server/server.mjs`), as `/health/ready` and `user_sessions` require those schema objects.
