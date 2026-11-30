-- Sahachara_Ops — Idempotent Runtime Role Alignment Fallback SQL (Supabase PostgreSQL 17)
-- NOTE: All 30/30 Prisma migrations are already applied and verified in _prisma_migrations.
-- This script is idempotent and preserves all existing data, RLS policies, and triggers.

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sahachara_prod_runtime') THEN
    -- Replace '<VAULT_PASSWORD>' with a strong password stored in your password manager (never commit real passwords)
    CREATE ROLE sahachara_prod_runtime LOGIN PASSWORD '<VAULT_PASSWORD>'
      NOSUPERUSER NOCREATEDB NOCREATEROLE INHERIT;
  ELSE
    ALTER ROLE sahachara_prod_runtime INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;

  GRANT sahachara_app_runtime TO sahachara_prod_runtime;
END $$;

COMMIT;
