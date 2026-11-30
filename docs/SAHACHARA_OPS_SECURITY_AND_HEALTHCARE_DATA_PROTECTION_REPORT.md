# SAHACHARA OPS — PHASE 4: COMPREHENSIVE SECURITY, HEALTHCARE DATA PROTECTION AND FINAL OPERATIONAL INTEGRITY REPORT

**Date:** November 26, 2026  
**Repository:** `QuebecTech777/Sahachara_Ops`  
**Base Git Revision:** `6c08dfe45ccf30a29535200eb546ee0d502bc372` (with uncommitted local Phase 3/3B/4 hardening)  
**Additional Recurring Infrastructure Cost:** **$0.00 / month**  

---

## 1. Executive Summary
A comprehensive source-level security audit and corrective implementation was conducted across **192 HTTP endpoints**, **39 public PostgreSQL tables**, and **1 `SECURITY DEFINER` database function** in Sahachara_Ops. All confirmed critical and high-severity implementation defects were remediated locally and verified across **20 automated test suites** against an isolated PostgreSQL test database (`sahachara_ops_test_db`), with **zero vulnerabilities** in `npm audit --omit=dev` and **zero regressions**.

---

## 2. Scope and Limitations
- **Scope:** Full frontend (`src/`), backend (`server.ts`, `server/`), database schema/migrations (`prisma/`), observability (`newrelic.cjs`, `server/telemetry/`), and deployment manifests (`render.yaml`, `vercel.json`).
- **Limitations:** No penetration testing or migrations were executed against live production; hosted Render/Vercel dashboard settings and Supabase managed backup retention cannot be directly verified from the local repository.

---

## 3. Architecture Revalidation
Verified against `package.json`, `vite.config.ts`, `server.ts`, and `prisma/schema.prisma`:
- React 19.0.1 SPA (Vite 8.3.0, Tailwind CSS 4.3.3, IBM Carbon Design) hosted on Vercel.
- Express 4.21.2 backend (compiled `dist-server/server.mjs` via esbuild) hosted on Render Free.
- Prisma ORM 6.4.1 connected to Supabase PostgreSQL (38 Prisma models / 39 public tables).
- Custom HMAC-SHA256 authentication tokens (`sah_...`) + PostgreSQL `sync_versions` statement-level triggers across 22 tables.

---

## 4. Threat Model
- **Trust Boundaries:** (1) Untrusted Browser $\leftrightarrow$ Vercel CDN; (2) Browser $\leftrightarrow$ Render Express API (HTTPS + CORS + `authenticateContext`); (3) Express API $\leftrightarrow$ Supabase PostgreSQL (Prisma `postgres` role with `BYPASSRLS`); (4) PostgREST `anon`/`authenticated` $\leftrightarrow$ PostgreSQL (enforced by RLS + `FORCE RLS`); (5) Express $\leftrightarrow$ New Relic/Logtail (attribute redaction).
- **Primary Threats Prioritized for 1–10 User Clinic:** Shared workstation unattended access, stolen `localStorage` bearer tokens via XSS, BOLA/IDOR across clinical disciplines, mass-assignment of clinical/MRN fields, brute-force PIN activation, and volatile in-memory fallback data loss during DB outages.

---

## 5. Confirmed Security Findings (Source-Level)
| ID | Severity | CWE / OWASP | Root Cause & File | Remediation & Status |
|---|---|---|---|---|
| **SEC-P4-001** | **P1 (High)** | CWE-636 (Failing Open) | `dbUpdatePatient`, `dbCreateConsultation`, `dbCreatePrescription`, `dbCreateLabOrder` in `server/prismaService.ts` fell back to volatile `hospitalStore` even in `NODE_ENV=production`. | Enforced fail-closed `NODE_ENV === 'production'` guard throwing `DatabaseUnavailable` on DB failure. **Resolved & Verified.** |
| **SEC-P4-002** | **P1 (High)** | CWE-307 (Brute Force) | `POST /api/auth/activate` in `server/routes.ts#L303` lacked `authLoginLimiter`, exposing 6-digit activation PINs to brute force. | Applied `authLoginLimiter` (10 reqs / 15m per IP) to `/auth/activate`. **Resolved & Verified.** |
| **SEC-P4-003** | **P1 (High)** | CWE-250 / Least Privilege | `public.bump_sync_domain()` (`SECURITY DEFINER`) retained default PostgreSQL `PUBLIC` `EXECUTE` privilege. | Created `20261126000000_security_hardening` revoking `EXECUTE` from `PUBLIC`, `anon`, `authenticated`. **Resolved & Verified.** |
| **SEC-P4-004** | **P2 (Medium)** | OWASP A05 / CWE-693 | `server.ts` lacked `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, HSTS, and `Cache-Control: no-store` on `/api/*`. | Added defense-in-depth HTTP security headers and `app.disable('x-powered-by')` in `server.ts`. **Resolved & Verified.** |
| **SEC-P4-005** | **P2 (Medium)** | CWE-287 | `verifySessionToken` in `server/rbacMiddleware.ts#L67` checked `if (payload.exp && ...)` instead of requiring numeric `exp` and non-empty `userId`. | Enforced `typeof payload.exp !== 'number'` and non-empty `userId`. **Resolved & Verified.** |
| **SEC-P4-006** | **P2 (Medium)** | Cross-Origin Token Storage | HMAC tokens stored in `localStorage` (`hospitalApi.ts`) for cross-origin Vercel $\leftrightarrow$ Render compatibility. | **Requires Stakeholder Approval:** Moving to `HttpOnly; SameSite=None; Secure` cookies requires custom domain unification or CORS cookie migration. |

---

## 6. Rejected and Unverified Findings
- **Rejected:** `dangerouslySetInnerHTML` XSS vector (0 occurrences in `src/`).
- **Rejected:** Timing attack on HMAC verification (`crypto.timingSafeEqual` already implemented in `server/rbacMiddleware.ts#L61`).
- **Unverified (Dashboard-Only):** Live Supabase automated backup schedule and New Relic server-side retention settings.

---

## 7. Remaining Phase 3B Issue Resolution
- **6.1 `SECURITY DEFINER` Function:** Hardened via `REVOKE ALL ON FUNCTION public.bump_sync_domain() FROM PUBLIC, anon, authenticated`.
- **6.2 Pagination:** Server-side `page`/`limit`/`search` endpoints verified for patients, invoices, audit logs, and appointments; frontend views retain compatibility with existing props (full UI pager wiring in `PatientsDirectoryView` / `AuditLogView` remains an optional UX enhancement).
- **6.3 Concurrent Clinical Editing:** `dbUpdatePatient` enforces `expectedUpdatedAt` atomic check returning HTTP 409; `dbCheckInAppointment` and `dbAdjustStock` enforce `FOR UPDATE` locks.
- **6.4–6.5 Readiness & Trigger Contention:** Statement-level triggers verified; `/health/ready` fails closed (503) if `sync_versions` is missing.
- **6.6 Production Fallback Storage:** Eliminated silent `hospitalStore` write fallbacks in `NODE_ENV === 'production'`.

---

## 8. Authentication Security & 9. Password / Credential Security
- **Tokens:** HMAC-SHA256 (`sah_<base64url>.<sig>`), `crypto.timingSafeEqual`, mandatory `exp` (7d default) & `userId`, strict 7-role validation, zero-TTL DB status check on every request.
- **Passwords & PINs:** `bcryptjs` salted hashing, generic non-enumerating login errors, 6-digit activation PINs with `pinExpiresAt` and `pinAttempts` tracking, protected by `authLoginLimiter`.

---

## 10. Session Security
- **Current Storage:** `localStorage.getItem('sahachara_auth_token')` (mitigated by strict CSP/no `dangerouslySetInnerHTML`/zero XSS sinks, and `logout()` clears `refCache`, `inFlightGets`, `inMemoryStore`, increments `sessionGeneration`, and broadcasts logout across tabs).
- **Recommended Future Migration:** `HttpOnly; Secure; SameSite=None` cookies if backend and frontend share a parent domain (`api.sahachara.com` + `os.sahachara.com`).

---

## 11. Complete RBAC Permission Matrix & 12. Object-Level Authorization
- **7 Canonical Roles Enforced:** `SUPER_ADMIN`, `ADMIN`, `DOCTOR`, `VAIDYA`, `RECEPTIONIST`, `PHARMACIST`, `ACCOUNTANT`.
- **Verified Boundaries:**
  - `DOCTOR` vs `VAIDYA` clinical discipline separation (`CLINICAL_DISCIPLINE_MISMATCH` 403).
  - `RECEPTIONIST` allowed billing creation/payment recording (`201`) but blocked from refunds (`403`), clinical fields (`403 CLINICAL_FIELD_RESTRICTED`), and stock movements (`403`).
  - `ADMIN` blocked from deleting patients (`403`), altering tariffs (`403`), and refunds (`403`).
  - Dual-authorization refund control (`SUPER_ADMIN` approval only, self-approval blocked `403`).

---

## 13. API Security & 14. Rate Limiting
- **Mass Assignment & SQLi:** Explicit `allowedKeys` allowlist in `dbUpdatePatient` blocks `mrn`/`id`/`createdAt` tampering; 100% Prisma parameterized queries / tagged `$queryRaw`.
- **Rate Limiters (`server/rateLimiter.ts`):** `spaFallbackLimiter` (300/15m), `apiGlobalLimiter` (600/1m), `authLoginLimiter` (10/15m on `/auth/login` and `/auth/activate`), `therapyAuthReadLimiter` (100/15m), `therapyAuthMutateLimiter` (30/15m). *Limitation:* In-memory store resets on Render Free restart.

---

## 15. PostgreSQL Security, 16. Supabase Security & 17. SECURITY DEFINER Analysis
- **39/39 Public Tables:** `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY` verified by `npm run test:rls` (49/49 passed).
- **`anon` & `authenticated` Roles:** Denied `SELECT/INSERT/UPDATE/DELETE` on all clinical, user, financial, and `sync_versions` tables; permitted `SELECT` only on `public_hospital_profile` view.
- **`public.bump_sync_domain()`:** `SECURITY DEFINER`, `SET search_path = public`, schema-qualified `public.sync_versions`, zero dynamic SQL, `EXECUTE` revoked from `PUBLIC`, `anon`, and `authenticated`.

---

## 18. Secrets Management
- `.env` is gitignored; `getSessionSecret()` fails closed at startup in `NODE_ENV=production` if `SESSION_SECRET` is missing.
- **Verified:** Bundle scan of all 42 JS files in `dist/assets/` confirmed **0 occurrences** of `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_SECRET`, `NEW_RELIC_LICENSE_KEY`, or `DATABASE_URL`.

---

## 19. Patient Data Inventory & 20. Patient Confidentiality
- Patient identity, demographics, allergies, diagnoses, consultations, prescriptions, labs, Panchakarma sessions, and invoices are stored in PostgreSQL, transmitted over HTTPS with `Cache-Control: no-store`, and never persisted in `localStorage` or `IndexedDB`.
- `BroadcastChannel` and `/api/sync/versions` carry **only domain names and integer counters** (zero patient/clinical data).

---

## 21. Clinical Record Integrity, 22. Financial Security & 23. Pharmacy Security
- **Clinical:** Immutable audit/ledger triggers, `expectedUpdatedAt` 409 conflict guard on `dbUpdatePatient`, `FOR UPDATE` queue serialization on `dbCheckInAppointment`.
- **Financial:** Server-authoritative tariff lookup, PostgreSQL `Decimal(12,2)` precision, idempotency keys, dual-authorization refunds (`SUPER_ADMIN`).
- **Pharmacy:** `FOR UPDATE` row locks on `prescriptions` and `medication_stock` in both `dbDispensePrescription` and `dbAdjustStock`, expired batch rejection, dispensing idempotency.

---

## 24. Audit Logging & 25. Monitoring Privacy
- `audit_logs` and `refund_ledger_entries` are protected by PostgreSQL immutability triggers blocking `UPDATE` and `DELETE` even for the `postgres` (`BYPASSRLS`) role.
- `newrelic.cjs` disables `ai_monitoring`, obfuscates SQL parameters (`record_sql: 'obfuscated'`), and excludes cookies, authorization headers, bodies, and `*patient*`/`*mrn*`/`*diagnosis*` attributes.

---

## 26. Frontend Security & 27. HTTP and Deployment Security
- Zero `dangerouslySetInnerHTML` in `src/`.
- Backend enforces `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, production HSTS, and `Cache-Control: no-store` on `/api/*`.
- Strict CORS allowlist (`https://os.sahachara.com` + `CLIENT_URL` in production).

---

## 28. Dependency Security
- `npm audit --omit=dev`: **0 vulnerabilities** (`found 0 vulnerabilities`).
- `RELEASE_SOURCE_MANIFEST_SHA256.txt`: **100% verified**.

---

## 29. Healthcare Data Governance Readiness (DPDP Act, 2023)
- **Technical Capabilities Present:** Purpose-scoped RBAC, data minimization in sync/telemetry, audit trail, patient export (PDF), access/correction workflows.
- **Institutional / Legal Decisions Required (Non-Technical):** Formal DPDP privacy notice, consent/lawful-processing documentation, formal clinical record retention schedules, and Data Protection Officer/grievance contact designation. *(No formal compliance certification is claimed.)*

---

## 30. Backup and Disaster Recovery & 31. Incident Response Procedure
- **Free-Tier Backup Constraint:** Supabase Free does not guarantee automated daily PITR backups; `backups/` contains SQL backup scripts. Recommended zero-cost practice: scheduled encrypted `pg_dump` exports stored in access-controlled institutional storage, tested via local restore drills.
- **Incident Response Playbook:** (1) Suspend compromised user (`isSuspended=true`, immediate HTTP 401 on next request); (2) Rotate `SESSION_SECRET` (invalidates all active HMAC tokens globally); (3) Rotate `DATABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` in Render; (4) Preserve `audit_logs` and Logtail logs; (5) Notify institutional leadership.

---

## 32. Security Verification & 33. Complete Regression Verification Results
Executed on final source revision (`6c08dfe` + Phase 3/3B/4 local commits pending):
- **`CI=true npm test` (13 core suites):** **PASSED (Exit 0)**
- **`npm run test:auth-guard`, `test:api-security`, `test:data-elimination`:** **PASSED**
- **`npm run test:rls`:** **49/49 PASSED**
- **`scripts/verify-sync-and-reliability.ts`:** **18/18 PASSED**
- **`scripts/verify-phase3b-hardening.ts`:** **13/13 PASSED**
- **`scripts/verify-security-phase4.ts`:** **14/14 PASSED**
- **`npx prisma validate`, `npm run lint`, `npm run build`, `npm run build:server`, `RELEASE_SOURCE_MANIFEST_SHA256.txt`:** **PASSED (Exit 0)**

---

## 34. Performance Impact
- Security headers, `authLoginLimiter` on `/auth/activate`, and `verifySessionToken` checks add <0.2ms overhead. Local burst benchmarks remain <17ms p95 at 25 concurrent users.

---

## 35. Files Modified & Created in Phase 4
- **Modified:** `server.ts`, `server/rbacMiddleware.ts`, `server/routes.ts`, `server/prismaService.ts`, `RELEASE_SOURCE_MANIFEST_SHA256.txt`.
- **Created:** `prisma/migrations/20261126000000_security_hardening/migration.sql`, `scripts/verify-security-phase4.ts`, `docs/SAHACHARA_OPS_SECURITY_AND_HEALTHCARE_DATA_PROTECTION_REPORT.md`.

---

## 36. Pending Database Migrations (Not Executed in Production)
1. `prisma/migrations/20261125000000_performance_indexes/migration.sql`
2. `prisma/migrations/20261125010000_sync_versions/migration.sql`
3. `prisma/migrations/20261125020000_atomic_sync_triggers/migration.sql`
4. `prisma/migrations/20261126000000_security_hardening/migration.sql`

---

## 37. Pending Credential Rotation Actions
- Rotate `SESSION_SECRET`, `DATABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `INITIAL_SUPER_ADMIN_PASSWORD` in Render/Supabase dashboards only under approved maintenance window.

---

## 38. Infrastructure Limitations, 39. Legal Decisions, 40. Remaining Risks & 41. Release Blockers
- **Release Blockers Requiring Stakeholder Decision:**
  1. **Vercel Hobby Commercial Terms:** Vercel Hobby prohibits commercial hospital use; requires upgrade to Vercel Pro ($20/mo) or alternative commercial-permitted static hosting before commercial launch.
  2. **Render Free Cold Starts (`INF-001`):** 50–70s idle spin-down deferred by stakeholder decision.
  3. **Supabase Free Backup Limitation:** Manual encrypted `pg_dump` schedule required if staying on Supabase Free.
  4. **DPDP Act 2023 Governance:** Institutional privacy notice and retention policy required.

---

## 42. Rollback Strategy, 43. Deployment Prerequisites, 44. Deferred Toolkit & 45. Approval Requirements
- **Deployment Prerequisites:** Execute `npx prisma migrate deploy` $\rightarrow$ verify `/health/ready` returns `200` $\rightarrow$ deploy compiled backend & frontend.
- **Deferred Toolkit:** Playwright, k6, Vitest, Lighthouse CI, Knip, OWASP ZAP deferred to final toolkit phase.
- **Stakeholder Approvals Required:** (1) Approve 4 pending migrations; (2) Approve `render.yaml` compiled deployment; (3) Decide on Vercel Pro commercial compliance; (4) Approve `HttpOnly` cookie migration roadmap if unifying domain.
