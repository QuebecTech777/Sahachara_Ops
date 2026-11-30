# Sahachara_Ops — Permanent Engineering & Release Governance Standards

These standards apply to every engineering change, bug fix, audit, and verification run in `Sahachara_Ops`.

## 1. Root Cause Analysis
- Reproduce the defect or verify the code path before proposing a fix.
- Identify the systemic root cause and inspect sibling functions/components using the same pattern.
- Never patch only the first symptom when a shared pattern is defective.

## 2. Dependency Impact Assessment
- Evaluate upstream and downstream effects across React views, `src/services/hospitalApi.ts`, Express routes (`server/routes.ts`), RBAC middleware (`server/rbacMiddleware.ts`), Prisma services (`server/prismaService.ts`), PostgreSQL constraints/triggers, and multi-user sync (`sync_versions`).

## 3. Complete Frontend / Backend / Database Integration
- Do not mark a capability complete until the entire vertical path is wired and verified:
  User action -> React component -> API client -> Express route -> Auth/RBAC -> Validation -> Service/Transaction -> PostgreSQL constraint/trigger -> Sync version update -> API response -> UI state -> Audit log.
- Backend pagination requires frontend view wiring (`AbortController` cancellation + pagination controls).
- Optimistic concurrency (`expectedUpdatedAt`) requires frontend transmission and backend atomic `409 Conflict` enforcement.

## 4. Authorization & Session Preservation
- Preserve all seven canonical roles: `SUPER_ADMIN`, `ADMIN`, `DOCTOR`, `VAIDYA`, `RECEPTIONIST`, `PHARMACIST`, `ACCOUNTANT`.
- Preserve Doctor vs. Vaidya clinical discipline separation.
- Every protected API route must enforce `requireRole` or `requirePermission` and verify active server-side session state (`user_sessions` `jti` + `sessionInvalidBefore`).
- Password changes, role changes, suspensions, reactivations, and archival must revoke prior sessions immediately.

## 5. Clinical Integrity
- Never fabricate clinical records, vital signs, diagnoses, or timestamps.
- Enforce optimistic concurrency (`expectedUpdatedAt`) on mutable clinical/patient edits.
- Keep `clinicalDocumentationCompleted` accurate and never auto-complete clinical documentation on appointment completion.

## 6. Financial Integrity
- Preserve `DECIMAL(12,2)` monetary precision and authoritative sequence generation (`INV-YYYY-XXXXX`, `DSP-YYYY-XXXXX`, etc.).
- Preserve unconfigured tariff/medication price rejection (HTTP `400`).
- Preserve dual-authorization refund governance (initiator cannot approve their own refund; approval restricted to `SUPER_ADMIN`).
- Never auto-create invoices on pharmacy dispensing.

## 7. Database Migration Safety
- Never rewrite already-applied migrations. Add forward migrations only.
- Preserve PostgreSQL RLS + `FORCE ROW LEVEL SECURITY`, append-only immutability on `audit_logs` and `refund_ledger_entries`, and `SECURITY DEFINER` hardening on `bump_sync_domain()`.
- Test both clean installation and upgrade from the prior baseline on isolated local databases before release.

## 8. Regression Testing & Production Isolation
- Run full type-checking (`npm run lint`), production builds (`npm run build && npm run build:server`), Prisma validation (`npx prisma validate`), and all local verification suites (`CI=true npm test`, `test:auth-guard`, `test:api-security`, `test:data-elimination`, `test:rls`, and phase verification scripts) after the final source edit.
- Never weaken tests to obtain passing results.
- Production (`NODE_ENV=production`) must fail closed on database unavailability and never authenticate or serve clinical data from in-memory `hospitalStore` fallbacks.

## 9. Source Snapshot Verification & Honest Reporting
- Update and verify `RELEASE_SOURCE_MANIFEST_SHA256.txt` against the final frozen source before running final verification.
- Report only directly observed file paths, symbol names, command exit codes, and test counts from the final frozen revision. Explicitly state any skipped or locally-only checks.

## 10. Production Deployment Restrictions & Definition of Done
- **Zero recurring cost constraint:** Retain Render Free, Vercel Hobby, and Supabase Free unless explicitly authorized otherwise by the stakeholder.
- **No unauthorized production actions:** Never deploy to production, execute production database migrations, rotate production secrets, or `git commit`/`git push` without explicit stakeholder approval.
- A task is **Done** only when all vertical layers are integrated, self-reviewed, manifest-verified, and passing all applicable acceptance gates on the final frozen source.
