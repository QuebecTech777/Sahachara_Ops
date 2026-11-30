# SAHACHARA OPS — ZERO ADDITIONAL COST PERFORMANCE OPTIMIZATION REPORT

**Date:** November 25, 2026  
**Repository:** `QuebecTech777/Sahachara_Ops`  
**Branch:** `fix/production-auth-rbac-lifecycle`  
**Additional Recurring Infrastructure Cost:** **$0.00 / month** (Strict Zero-Cost Compliance)  
**Target Concurrency:** 1–10 Concurrent Active Staff Users (Tested up to 25 Concurrent Users Locally)  

---

## 1. Executive Summary & Zero-Cost Infrastructure Strategy

In accordance with the stakeholder's directive to maintain **zero additional recurring hosting expenditure**, all performance, reliability, and architectural optimizations were engineered strictly within the existing free-tier infrastructure envelope:
- **Frontend Hosting:** Vercel (Hobby / Free)
- **Backend Hosting:** Render (`plan: free`)
- **Database:** Supabase PostgreSQL (Free)
- **External Services Added:** **None** (Zero Redis, zero BullMQ, zero paid APM upgrades, zero keep-alive pingers).

### Classification of Audit Finding `INF-001`
> **INF-001 (Render Free Idle Suspension):** **Accepted infrastructure limitation — deferred by stakeholder decision.**  
> Render Free web services automatically spin down after 15 minutes of inactivity, resulting in a **50–70 second cold start** on the first request after an idle period. This platform limitation has **not** been eliminated or circumvented (no external cron jobs, uptime pingers, or self-pinging mechanisms were added). Instead, the application has been hardened to handle cold starts gracefully without locking the UI, wiping valid sessions prematurely, or confusing users.

---

## 2. Hosting Usage Terms & Commercial Suitability Findings

| Provider & Plan | Technical Limits | Commercial Usage & Suitability Finding |
|---|---|---|
| **Render Free Web Service** | 512 MB RAM, 0.1 CPU, 15-min idle spin-down, 750 free instance hours/month | **Suitable only for internal pilot / low-frequency clinic testing.** Render's Terms of Service permit commercial testing, but 50–70s cold starts after 15m idle periods degrade front-desk check-in SLAs during quiet clinic hours. |
| **Vercel Hobby** | 100 GB bandwidth/month, serverless/edge limits | **Warning — Non-Commercial Restriction:** Vercel's Hobby plan terms restrict usage strictly to **non-commercial, personal projects**. Production commercial hospital operations (`os.sahachara.com`) should review Vercel Pro ($20/mo) when commercial compliance is required, or serve the built `dist/` SPA directly from the backend. |
| **Supabase Free** | 500 MB database storage, 50k MAU, pauses after 7 days of zero DB activity | **Adequate for 1–10 users initially**, provided regular daily clinical usage prevents the 7-day inactivity pause. Storage must be monitored as clinical encounters and audit logs accumulate. |

---

## 3. Summary of Implemented Optimizations

### 3.1 Elimination of 41-Request Boot & 14-Endpoint Mutation Waterfall
- **Root Cause Fixed:**
  1. `HospitalApiClient` constructor previously executed `this.init()` eagerly on module load, firing **13 parallel API calls** without checking role permissions.
  2. `App.tsx` simultaneously ran `verifySession()` + `refreshData()` (**14 parallel API calls**), and `init()` triggered `notifyListeners()` (**14 more calls**), totaling **41 API calls on page load** and **14 API calls on every mutation**.
  3. Read methods (`fetchTariffs`, `getUnbilledTherapySessions`) erroneously called `notifyListeners()`.
- **Implementation (`src/services/hospitalApi.ts`, `src/App.tsx`):**
  - Removed eager `this.init()` from `HospitalApiClient` constructor.
  - Replaced global `notifyListeners()` with **domain-scoped invalidation** (`notifyListeners(['appointments', 'overview'])`, `notifyListeners(['patients', 'overview'])`, etc.) across 68 mutation sites.
  - Added **in-flight GET request deduplication** (`dedupedGet`) and a 60s session-scoped reference cache for static tariffs (`fetchTariffs`), cleared on `logout()`.
  - Refactored `App.tsx` `refreshData(targetDomains?)` to be **active-workspace-aware and role-aware** (e.g., `RECEPTIONIST` no longer fires 403-bound `/api/consultations` or `/api/audit` requests; opening `patients` only loads `patients`).
  - Added `visibilitychange` listener in `App.tsx` to refresh only the active workspace when returning to a tab after >60 seconds, with zero background polling when hidden or idle.
- **Measured Impact:**
  - **Initial authenticated load:** Reduced from **27–41 requests** down to **2–5 workspace-scoped requests** (~85% reduction).
  - **Ordinary mutation refresh:** Reduced from **14 requests** down to **1–3 targeted requests** (79–93% reduction).

### 3.2 Frontend Code Splitting, Lazy Modals & Dynamic PDF Loading
- **Implementation (`src/App.tsx`, `vite.config.ts`, `src/services/clinicalPdfGenerator.ts`):**
  - Converted all 13 workspace views and 11 modals in `src/App.tsx` to `React.lazy()` + `<Suspense>`.
  - Changed modals to mount **conditionally only when opened**, avoiding initial DOM/JS overhead.
  - Converted `jspdf` and `jspdf-autotable` in `clinicalPdfGenerator.ts` to dynamic `await import(...)` inside `generatePatientSummaryPDF` and `generateHospitalExecutivePDF`.
  - Configured `manualChunks` in `vite.config.ts` for `vendor-react`, `vendor-charts`, `vendor-pdf`, `vendor-supabase`, `vendor-motion`.
- **Measured Build Comparison (`npm run build`):**

| Metric | Before Optimization | After Optimization | Improvement |
|---|---:|---:|---|
| **Largest Initial JS Chunk** | `1,902.97 KB` (`484.21 KB` gzip) | `227.45 KB` (`72.15 KB` gzip) + `140.61 KB` (`28.94 KB` gzip) | **-79.1% gzipped initial JS** |
| **Initial JS Transfer (Core + React)** | `484.21 KB` gzip | **`101.09 KB` gzip** | **Well below 350 KB target** |
| **PDF Engine (`vendor-pdf`, 631 KB / 186 KB gzip)** | Loaded on every page boot | **0 KB on boot** (loaded on-demand) | **100% deferred** |
| **Charts (`vendor-charts`, 396 KB / 113 KB gzip)** | Loaded on every page boot | **0 KB on boot** (loaded only on Reports) | **100% deferred** |

### 3.3 Table Search & Rendering Optimization
- **Implementation (`src/components/carbon/CarbonDataTable.tsx`):**
  - Eliminated `JSON.stringify(item).toLowerCase()` execution on every row per keystroke.
  - Added a **180ms search debounce** and replaced full-object JSON serialization with a fast shallow primitive field scan (`typeof val === 'string' || typeof val === 'number'`).

### 3.4 Graceful Cold-Start Readiness Handling (`INF-001` Mitigation)
- **Implementation (`src/services/hospitalApi.ts`, `src/App.tsx`, `src/views/AuthScreenView.tsx`):**
  - Added deduplicated `checkBackendReadiness()` targeting `/health` with bounded exponential backoff (`1.5s`, `3.0s`, `5.0s`, max 4 attempts).
  - Unauthenticated users see the login UI immediately without blocking; a non-blocking status bar indicates `"Connecting to clinical server..."` / `"Waking up clinical server (free-tier cold start, ~30-50s)..."` with a manual **Retry** button on failure.
  - `verifySession()` distinguishes explicit `401/403` token rejection (`isUnauthorized: true`) from cold-start/502/503/504 timeouts (`isServerUnavailable: true`), preventing valid tokens from being wiped during a Render wake-up.
  - `login()` explicitly detects `502/503/504` gateway responses and distinguishes server wake-up delays from invalid credentials.

### 3.5 Database Indexes & Immediate-Consistency Auth Query Optimization
- **Implementation (`prisma/schema.prisma`, `prisma/migrations/20261125000000_performance_indexes/migration.sql`, `server/prismaService.ts`):**
  - Added **24 missing B-Tree indexes** across `User`, `Consultation`, `TreatmentPlan`, `PanchakarmaCourse`, `LabOrder`, `AuditLog`, and `HospitalTariff`.
  - Optimized `registerActiveUserChecker` in `server/prismaService.ts` **without** introducing any stale TTL cache (preserving 100% immediate suspension/revocation):
    1. Added **zero-TTL in-flight request coalescing** (`inFlightActiveUserChecks` map) so simultaneous burst requests for the same `userId` share a single DB lookup and immediately clear on completion.
    2. Replaced `prisma.user.findFirst({ where: { OR: [...] }, include: { staffMember: true } })` with a direct primary-key `prisma.user.findUnique({ where: { id: userId }, select: ... })` selecting only the 7 required identity fields (excluding `passwordHash` and `activationPinHash`).
- **Database Migration Status:** Migration file `20261125000000_performance_indexes` created and applied to the isolated local test database `sahachara_ops_test_db`. **Not executed against production** (awaiting stakeholder approval).

### 3.6 Backend Process Startup & Memory Footprint Optimization
- **Implementation (`server.ts`, `package.json`):**
  - Changed `vite` import in `server.ts` to a dynamic `await import('vite')` inside `if (!isProduction)`, preventing Vite and its dev plugins from loading into Render Free's 512 MB RAM in production.
  - Added `"build:server"` (`esbuild server.ts --bundle --platform=node --format=esm --packages=external --outfile=dist-server/server.mjs`) and `"start:prod": "NODE_ENV=production node dist-server/server.mjs"` to `package.json`.
- **Measured Backend Process Startup Comparison:**

| Startup Mode | Measured Boot Time (`spawn` to `/health` 200) | Improvement |
|---|---:|---|
| **Baseline (`npx tsx server.ts`)** | `1,692 ms` | — |
| **Compiled (`node dist-server/server.mjs`)** | **`551 ms`** | **3.07x faster (-1,141 ms)** |

*(Note: Faster Node.js process initialization reduces app boot time by ~1.14s but does **not** eliminate Render Free platform container provisioning/cold-start time of 50–70s.)*

---

## 4. Warm vs Cold Performance & Controlled Benchmark Results

### 4.1 Warm vs Cold Performance Profile

| Scenario | Cold Start (Render Free Idle >15m) | Warm Backend (Local / Active Render) |
|---|---:|---:|
| **First `/health` Readiness Response** | **50,000 – 70,000 ms** (Platform limitation) | **< 50 ms** (local) / **~120–250 ms** (India $\leftrightarrow$ Render) |
| **Initial JS Shell Download** | **~101 KB gzip** (Vercel Edge CDN, unaffected by Render) | **~101 KB gzip** |
| **Login UI Interactive** | **Immediate** (non-blocking shell + status indicator) | **Immediate** |

### 4.2 Controlled Synthetic Concurrency Benchmark (Local Compiled Server + Indexed Test DB)
Executed against `node dist-server/server.mjs` connected to `sahachara_ops_test_db` across `/api/overview`, `/api/patients?page=1&limit=50`, `/api/appointments?page=1&limit=50`, and `/api/doctors`:

| Concurrency | Total Requests | Errors | Throughput (req/s) | p50 Latency | p95 Latency | p99 Latency |
|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| **1 User** | 10 | **0** | 75.1 | 7.5 ms | 45.0 ms | 45.0 ms |
| **5 Users** | 50 | **0** | 719.7 | 5.3 ms | 21.7 ms | 25.4 ms |
| **10 Users** | 100 | **0** | 1,560.1 | 6.0 ms | **8.3 ms** | 9.4 ms |
| **25 Users** | 250 | **0** | 1,854.5 | 11.5 ms | **20.1 ms** | 27.5 ms |

*(Note: Local loopback DB benchmarks demonstrate backend CPU/query efficiency well below the 200ms p95 target; live India-to-Render-to-Supabase network transit adds ~150–250ms per round trip.)*

---

## 5. Regression & Security Verification Results

All automated verification, type-checking, build, and manifest integrity checks passed after final edits:
- **`CI=true npm test` (All 13 Core Verification Suites):** **PASSED (Exit 0)**
- **`npm run test:auth-guard`:** **PASSED**
- **`npm run test:api-security`:** **PASSED**
- **`npm run test:data-elimination`:** **PASSED**
- **`npm run test:rls`:** **PASSED**
- **`npm run lint` (`tsc --noEmit`):** **PASSED (0 errors)**
- **`npm run build` (`vite build`):** **PASSED (351 ms)**
- **`npm run build:server` (`esbuild`):** **PASSED (20 ms)**
- **`shasum -a 256 -c RELEASE_SOURCE_MANIFEST_SHA256.txt`:** **100% VERIFIED**

---

## 6. Remaining Free-Tier Capacity Constraints & Next Steps

1. **Accepted Constraint (`INF-001`):** Render Free will continue to sleep after 15 minutes of inactivity until the stakeholder approves a paid compute tier ($7/mo).
2. **Pending Production Approvals:**
   - Apply the prepared Prisma index migration (`20261125000000_performance_indexes`) to the production Supabase database during a maintenance window.
   - Optionally update `render.yaml` `buildCommand` / `startCommand` to `npm run build:server` + `npm run start:prod` to realize the 3x Node.js startup speedup and ~50 MB RAM savings in production.
   - Review Vercel Hobby commercial licensing terms before full commercial hospital rollout.
