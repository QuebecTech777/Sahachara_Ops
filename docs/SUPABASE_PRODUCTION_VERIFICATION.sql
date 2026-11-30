-- Sahachara_Ops — Read-Only Production Verification SQL (Supabase PostgreSQL 17)
-- Safe to run in Supabase SQL Editor; performs zero writes.

-- Expected: migrations_applied = 30, migrations_failed = 0
SELECT
  count(*) FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) AS migrations_applied,
  count(*) FILTER (WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL) AS migrations_failed
FROM _prisma_migrations;

-- Expected: tables_total = 40, rls_enabled = 40, force_rls = 40
SELECT
  count(*) AS tables_total,
  count(*) FILTER (WHERE c.relrowsecurity) AS rls_enabled,
  count(*) FILTER (WHERE c.relforcerowsecurity) AS force_rls
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r';

-- Expected: sync_triggers_enabled = 22, bump_sync_domain_secdef = true
SELECT
  (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND t.tgname LIKE 'trg_sync_%' AND t.tgenabled = 'O') AS sync_triggers_enabled,
  (SELECT prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'bump_sync_domain') AS bump_sync_domain_secdef;

-- Expected: runtime_rls_policies = 39 (all 39 application tables; _prisma_migrations excluded)
SELECT count(*) AS runtime_rls_policies
FROM pg_policies
WHERE schemaname = 'public' AND 'sahachara_app_runtime' = ANY(roles);

-- Expected: sahachara_prod_runtime has rolcanlogin=true, rolinherit=true, all privileged flags=false
SELECT rolname, rolcanlogin, rolinherit, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole
FROM pg_roles
WHERE rolname IN ('sahachara_app_runtime', 'sahachara_prod_runtime')
ORDER BY rolname;

-- Expected: users/user_sessions SELECT & INSERT = true; audit_logs DELETE = false; refund_ledger_entries UPDATE = false; sync_versions INSERT = false
SELECT
  has_schema_privilege('sahachara_prod_runtime', 'public', 'USAGE') AS schema_usage,
  has_table_privilege('sahachara_prod_runtime', 'public.users', 'SELECT') AS users_select,
  has_table_privilege('sahachara_prod_runtime', 'public.users', 'INSERT') AS users_insert,
  has_table_privilege('sahachara_prod_runtime', 'public.user_sessions', 'SELECT') AS sessions_select,
  has_table_privilege('sahachara_prod_runtime', 'public.user_sessions', 'INSERT') AS sessions_insert,
  has_table_privilege('sahachara_prod_runtime', 'public.audit_logs', 'DELETE') AS audit_delete_allowed,
  has_table_privilege('sahachara_prod_runtime', 'public.refund_ledger_entries', 'UPDATE') AS refund_update_allowed,
  has_table_privilege('sahachara_prod_runtime', 'public.sync_versions', 'INSERT') AS sync_insert_allowed;
