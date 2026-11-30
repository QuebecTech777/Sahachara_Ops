-- Sahachara Ops Phase 4B: Server-Side Session Lifecycle & Least-Privilege Runtime Role

-- 1. Add sessionInvalidBefore to users
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "sessionInvalidBefore" TIMESTAMP(3);

-- 2. Create user_sessions table (stores session UUID jti, never raw tokens)
CREATE TABLE IF NOT EXISTS "user_sessions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_sessions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "user_sessions_userId_idx" ON "user_sessions"("userId");
CREATE INDEX IF NOT EXISTS "user_sessions_expiresAt_idx" ON "user_sessions"("expiresAt");
CREATE INDEX IF NOT EXISTS "user_sessions_revokedAt_idx" ON "user_sessions"("revokedAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'user_sessions_userId_fkey'
  ) THEN
    ALTER TABLE "user_sessions"
      ADD CONSTRAINT "user_sessions_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- 3. Enforce strict RLS + FORCE RLS on user_sessions
ALTER TABLE "user_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_sessions" FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "user_sessions" FROM anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'user_sessions' AND policyname = 'service_role_full_access_user_sessions'
  ) THEN
    CREATE POLICY "service_role_full_access_user_sessions"
      ON "user_sessions"
      AS PERMISSIVE
      FOR ALL
      TO service_role
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;

-- 4. Least-privilege non-superuser, non-BYPASSRLS, non-DDL runtime role template
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sahachara_app_runtime') THEN
    CREATE ROLE sahachara_app_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO sahachara_app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO sahachara_app_runtime;
-- Enforce append-only restriction on immutable audit and financial ledger tables
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "audit_logs" FROM sahachara_app_runtime;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "refund_ledger_entries" FROM sahachara_app_runtime;
-- Prevent direct modification of sync_versions by runtime role (handled solely by SECURITY DEFINER trigger)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE "sync_versions" FROM sahachara_app_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO sahachara_app_runtime;
