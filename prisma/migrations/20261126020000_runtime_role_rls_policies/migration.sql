-- Sahachara Ops Phase 4B Corrective Forward Migration:
-- Grant RLS row-level policies to least-privilege runtime role `sahachara_app_runtime`
-- while preserving table-level append-only restrictions on `audit_logs` and `refund_ledger_entries`,
-- trigger-only mutations on `sync_versions`, and complete isolation for `anon` and `authenticated`.

DO $$
DECLARE
  rec RECORD;
  pol_name TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sahachara_app_runtime') THEN
    FOR rec IN
      SELECT tablename
      FROM pg_tables
      WHERE schemaname = 'public'
        AND tablename NOT LIKE '_prisma_%'
    LOOP
      pol_name := 'sahachara_runtime_access_' || rec.tablename;
      IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = rec.tablename
          AND policyname = pol_name
      ) THEN
        EXECUTE format(
          'CREATE POLICY %I ON public.%I AS PERMISSIVE FOR ALL TO sahachara_app_runtime USING (true) WITH CHECK (true);',
          pol_name,
          rec.tablename
        );
      END IF;
    END LOOP;
  END IF;
END $$;
