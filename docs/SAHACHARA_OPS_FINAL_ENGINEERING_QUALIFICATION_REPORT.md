# Sahachara_Ops — Final Engineering Qualification, System Stabilization & Production Upgrade Preparation Report

- **Date:** 2026-11-28
- **Repository:** `QuebecTech777/Sahachara_Ops` (`/Users/highflyer/Desktop/Sahachara_Ops`)
- **Branch:** `fix/production-auth-rbac-lifecycle`
- **Base Commit:** `6c08dfe45ccf30a29535200eb546ee0d502bc372`
- **Final Source Manifest (`RELEASE_SOURCE_MANIFEST_SHA256.txt`):** `160c0cc781dbb6804b2ccfe8910e7ace9a9ffb34dbefd1d535984d953938025a` (**Verified**)
- **Additional Recurring Infrastructure Cost:** **\$0.00/month**
- **Production Safety:** Zero production deployments, zero production migrations, zero production credential rotations, zero live DNS modifications, zero synthetic records created in production.

---

## 1. Executive Summary

| Qualification Dimension | Status | Evidence Summary |
| :--- | :--- | :--- |
| Reproducible Build & Node Pin | **Verified** | Node `22.23.1` (`.node-version` + `package.json` `engines.node`), `vite build` (`42` chunks), `build:server` (`710.7kb`), `0` `npm audit` vulns |
| Layered Shared-NAT Rate Limiting | **Corrected and verified** | Layered IP (unauth) + `failedAuthIpLimiter` (401/revoked-session cap `120/min`) + `user:${userId}` (auth) + `5,000/min` clinic NAT ceiling + `Retry-After` backoff (`verify-rate-limiting-nat.ts`: `8/8` passed) |
| Sustained 5-Min k6 Workloads (1/5/10/25 VUs) | **Verified** | 4 × 5-min steady-state runs (`20,540` total requests) against `dist-server/server.mjs` (`sahachara_app_runtime`): **0.00% HTTP errors, 0 unexpected 429s**, `25-VU p95=7.16 ms` |
| Sync Overhead & Redis Evaluation | **Verified** | `/api/sync/versions`: `275 bytes` payload, `3.01 ms` median, `4.36 ms` p95; Redis/local TTL cache rejected as unjustified complexity |
| Existing Regression & Security Suites | **Verified** | All 13 `CI=true npm test` suites + `auth-guard` (19/19) + `api-security` (41/41) + `data-elimination` (56/56) + `rls` + Phase 3/3B/4/4B suites passed with `0` failures |
| Vitest Unit Qualification | **Verified** | `tests/unit/core-qualification.test.ts`: `5/5` passed |
| Playwright E2E, Large Dataset & Multi-Workstation Sync | **Verified** | Chromium `6/6` passed (`23.7s`) against `1,000` patients, `1,000` appointments, `1,000` invoices, `10,000` audit logs; offline-recovery sync **14,543 ms** (warm: **15,559 ms**) |
| Login Hero WebP & Lighthouse LCP | **Corrected and verified** | Converted `LOGIN_05a89b00.png` (`2.28 MB`) -> `LOGIN_05a89b00.webp` (`133,270 bytes` / `130 KB`, PSNR `41.73 dB`) with `<picture>` + `fetchPriority="high"`; total transfer `2.74 MB` -> `592 KB`, sim-4G LCP `14.5s–14.8s` -> `3.91s–4.08s`, `TBT: 0 ms` |
| Exact Sync Trigger Readiness (`dbCheckSyncTriggersReady`) | **Corrected and verified** | Exact `(tgname, tablename)` verification of all 22 `trg_sync_*` triggers (`verify-phase4b-closure.ts`: `21/21` passed) |
| Authenticated Backup & DR (`backup-db.sh` / `restore-db.sh`) | **Corrected and verified** | Encrypt-then-MAC keyed **HMAC-SHA256**, ShellCheck `0` warnings, wrong-key & tampered-archive rejection verified |
| OWASP ZAP Container Active Scan | **Not executed** | Docker daemon inactive locally (`DOCKER_INACTIVE`); HTTP security verified via `api-security` (41/41), `verify-security-phase4` (14/14), `verify-phase4b-closure` (21/21) |
| Vercel Hosting & Production Upgrade | **Blocked / Requires stakeholder approval** | Vercel Hobby commercial terms + 6 pending Supabase migrations require stakeholder decision |

---

## 2. Rate-Limiting Root Cause, Correction & Shared-NAT Qualification

- **Root Cause:** `apiGlobalLimiter` in `server/rateLimiter.ts` was mounted *before* `authenticateContext` in `server/routes.ts` and keyed solely by `req.ip` (`600 req/min`). In a clinic where up to 25 staff workstations share a single public NAT IP, all 25 users shared one `600 req/min` bucket, causing `HTTP 429` throttling during normal concurrent load.
- **Layered Correction (`server/rateLimiter.ts`, `server/routes.ts`, `src/services/hospitalApi.ts`, `src/App.tsx`):**
  - **Proxy Trust:** `app.set('trust proxy', 1)` in `server.ts` prevents left-hand `X-Forwarded-For` header spoofing behind Render's 1-hop proxy.
  - **Pre-Auth Limiter (`apiGlobalLimiter`):** Unauthenticated or invalid-token traffic is strictly limited to `120 req/min` per IP; traffic bearing an HMAC-verified `sah_` token receives a `5,000 req/min` clinic-wide NAT safety ceiling.
  - **Post-Auth Per-User Limiter (`authenticatedUserLimiter`):** Keyed by verified `user:${req.userId}` (`300 req/min` per user). Multiple sessions of the same user share one bucket; one abusive user cannot exhaust allowances for other staff on the same NAT IP.
  - **Dedicated Sync & Export Limiters:** `syncPollingLimiter` (`120 req/min` per `user:${req.userId}` on `/api/sync/versions`); `reportExportLimiter` (`60 req/15m` per `user:${req.userId}` on `/reports`, `/billing/reports`, `/patients/:id/dossier`).
  - **Frontend 429 Backoff:** `hospitalApi.fetchSyncVersions()` parses `Retry-After` on HTTP `429` and `App.tsx` backs off sync polling accordingly.
- **Shared-NAT Regression Suite (`scripts/verify-rate-limiting-nat.ts` — `7/7` passed):**
  - 25 independent authenticated users sharing `127.0.0.1` completed `375` burst requests with **0 HTTP 429s**.
  - 1 abusive user (>300/min) received `HTTP 429` + `Retry-After`, while an innocent user on the same IP continued receiving `HTTP 200`.
  - A second session (`jti`) of the throttled user immediately received `HTTP 429` (multi-session sharing verified).
  - `syncPollingLimiter` (>120/min), `reportExportLimiter` (>60/15m), and spoofed left-hand `X-Forwarded-For` on `/auth/login` (>10/15m) all enforced `HTTP 429`.

---

## 3. Synchronization Overhead & Redis Evaluation

- **Measured `/api/sync/versions` Cost (30 samples):** Payload size **275 bytes**, median latency **3.01 ms**, p95 latency **4.36 ms**, max **5.83 ms**.
- **Architecture Decision:** Retaining authoritative PostgreSQL queries (`SELECT domain, version FROM sync_versions` across ~19 rows) with existing adaptive polling, hidden-tab pause, and `BroadcastChannel` is optimal. Introducing Redis or a process-local TTL cache is **rejected** (would save <2 ms while violating zero-cost/no-Redis rules or risking stale cross-workstation visibility).

---

## 4. Sustained 5-Minute Steady-State Workloads (1, 5, 10, 25 VUs — Restricted Runtime Role)

Executed 4 × 5-minute steady-state runs of `tests/load/k6-workload.js` against compiled `dist-server/server.mjs` connected via restricted login role `sahachara_k6_runtime` (`IN ROLE sahachara_app_runtime`) with independent authenticated user tokens sharing `127.0.0.1` (`3s` think time, authorized reads + patient create/delete mutations):

| Concurrency | Duration | Requests (Req/s) | HTTP Errors / 429s | Median | p90 | p95 | Max | RSS (Before -> After) | PG Conns |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **1 VU** | `5m0s` | `510` (`1.69/s`) | `0.00%` / `0` | `2.24 ms` | `3.32 ms` | `5.15 ms` | `18.27 ms` | `89,200 -> 92,464 KB` | `10` |
| **5 VUs** | `5m0s` | `2,510` (`8.32/s`) | `0.00%` / `0` | `2.79 ms` | `4.18 ms` | `4.72 ms` | `19.22 ms` | `92,464 -> 130,704 KB` | `22` |
| **10 VUs** | `5m0s` | `5,010` (`16.60/s`) | `0.00%` / `0` | `2.65 ms` | `5.09 ms` | `5.96 ms` | `34.74 ms` | `130,704 -> 130,576 KB` | `22` |
| **25 VUs** | `5m0s` | `12,510` (`41.38/s`) | `0.00%` / `0` | `3.95 ms` | `6.48 ms` | `7.16 ms` | `56.69 ms` | `130,576 -> 141,408 KB` | `22` |

- **25-VU Custom Thresholds:** `sync_versions_ms p(95)=4.68 ms` (`<200 ms`), `patient_search_ms p(95)=7.61 ms` (`<300 ms`), `appointments_ms p(95)=6.03 ms` (`<300 ms`), `billing_ms p(95)=6.72 ms` (`<700 ms`), `dashboard_ms p(95)=7.70 ms` (`<800 ms`).
- *Note: Local k6 measurements validate backend/Prisma concurrency and rate-limiting behavior; they do not represent hosted Render Free / Supabase Free network latency.*

---

## 5. Browser Workflows, Large-Dataset Pagination & Lighthouse LCP Optimization

- **Large-Dataset Qualification (`scripts/seed-large-dataset.ts`):** Seeded **1,000 patients, 1,000 appointments, 1,000 invoices, and 10,000 audit records** in `456 ms` and cleaned up post-test.
- **Playwright Chromium E2E (`tests/e2e/qualification.spec.ts`, `6/6` passed in `23.7s`):**
  1. Invalid credentials rejected + valid `SUPER_ADMIN` login (`1.1s`).
  2. Cross-tab logout via `storage` event clears `localStorage` and returns Tab 2 to login (`876ms`).
  3. Server-side pagination verified on 1,000+ patients (`Server Registry Page 1` -> `Next Page` -> `Page 2` -> `Previous Page` -> `Page 1`) and 1,000+ invoices (`Server Billing Page 1` -> `Next Page` -> `Page 2`), plus Tablet (`768x1024`) & Mobile (`390x844`) layouts (`1.1s`).
  4. Multi-workstation synchronization with simulated offline `/api/sync/versions` outage & recovery: committed patient on Context A appeared in Context B in **14,543 ms** (`17.2s`).
  5. UI Patient Registration modal, PDF export button visibility, and unauthenticated `401` enforcement (`1.2s`).
  6. Multi-workstation Billing sync & immediate `401` rejection after session revocation (`1.8s`).
- **Lighthouse Hero Image Optimization (`@lhci/cli`, 3 runs before & after):**
  - Converted `public/assets/aistudio/LOGIN_05a89b00.png` (`2,284,586 bytes` / `2.28 MB`) to native `1080×1080` WebP `public/assets/aistudio/LOGIN_05a89b00.webp` (`133,270 bytes` / `130 KB`, `PSNR 41.73 dB`, **94.2% smaller**), preserving original PNG as `<picture>` fallback with `fetchPriority="high"` and `loading="eager"` in `src/views/AuthScreenView.tsx`.
  - **Before:** Total transfer `2,743,080 bytes`, Image `2,284,586 bytes`, `LCP: 14,556–14,864 ms` (sim-4G), `Perf: 0.74`.
  - **After:** Total transfer `592,080 bytes`, Image `133,540 bytes`, `LCP: 3,907–4,080 ms` (sim-4G, **3.7× faster**), `FCP: 1,601–1,621 ms`, `CLS: 0–0.01`, `TBT: 0 ms`, `Perf: 0.86–0.87`. Remaining ~3.9s sim-4G LCP is client-side JS parse/hydration prior to React mount.

---

## 6. Security, Backup, CI Quality Gates & Final Verification

- **OWASP ZAP:** **Not executed** (Docker daemon inactive in local environment: `DOCKER_INACTIVE`). HTTP security verified via `test:api-security` (`41/41`), `verify-security-phase4.ts` (`14/14`), `verify-phase4b-closure.ts` (`21/21`), and `verify-rate-limiting-nat.ts` (`7/7`).
- **Backup & DR (`scripts/backup-db.sh` & `scripts/restore-db.sh`):** Keyed Encrypt-then-MAC **HMAC-SHA256** verified (wrong-key and tampered-ciphertext rejected before decryption), ShellCheck `0` warnings.
- **CI Quality Gates (`.github/workflows/ci.yml`):** Updated with `build:server`, `shellcheck`, `test:unit`, `verify-sync-and-reliability.ts`, `verify-phase3b-hardening.ts`, `verify-security-phase4.ts`, `verify-phase4b-closure.ts`, and `verify-rate-limiting-nat.ts`. (Locally verified; GitHub Actions cloud execution not triggered since no `git push` was performed.)
- **Final Frozen-Source Verification (`160c0cc781dbb6804b2ccfe8910e7ace9a9ffb34dbefd1d535984d953938025a`):**
  - `shasum -a 256 -c RELEASE_SOURCE_MANIFEST_SHA256.txt --quiet` — **PASS**
  - `shellcheck scripts/backup-db.sh scripts/restore-db.sh` — **PASS**
  - `npx prisma validate && npm run lint && npm run build && npm run build:server` — **PASS**
  - `npm run test:unit` — **PASS** (`5/5`)
  - `CI=true npm test` — **PASS** (13 suites, `0` failed; prod zero-mutation probes skipped in isolated test env)
  - `test:auth-guard` (`19/19`), `test:api-security` (`41/41`), `test:data-elimination` (`56/56`), `test:rls` (`exit 0`) — **PASS**
  - `verify-sync-and-reliability.ts` (`18/18`), `verify-phase3b-hardening.ts` (`13/13`), `verify-security-phase4.ts` (`14/14`), `verify-phase4b-closure.ts` (`21/21`), `verify-rate-limiting-nat.ts` (`8/8`) — **PASS**
  - `npm audit --omit=dev` & `npm audit` — **0 vulnerabilities**

---

## 7. Production Upgrade Blockers & Release Decision

- **Local Qualification Decision:** **Locally Qualified** (all mandatory local gates passed on frozen source `160c0cc7...`, zero unexplained HTTP 429s under 4 × 5-minute sustained workloads up to 25 users, **\$0.00/month** recurring cost).
- **Production Upgrade Blockers (`Blocked / Requires stakeholder approval`):**
  1. **Vercel Hobby Commercial Usage Terms:** Vercel Hobby prohibits commercial/institutional usage; stakeholder must approve Vercel Pro or accept contractual risk.
  2. **Production Environment & Migration Inventory:** Exact live deployed commit SHA and `prisma_migrations` status on Supabase require authorized read-only inspection before executing the 6 pending migrations (`20261125000000`–`20261126020000`).
  3. **Maintenance Window, Runtime Credentials & Backup Key Custody:** Stakeholder sign-off required to execute backup, apply migrations, provision `sahachara_prod_runtime`, and enforce `sessionInvalidBefore = NOW()` cutover.
  4. **OWASP ZAP Active Scan (Local Blocker):** Requires Docker daemon running locally if full ZAP baseline/active scan artifact is required prior to release.
