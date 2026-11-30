-- Sahachara Ops: Lightweight Database-Backed Domain Sync Version Ledger
CREATE TABLE IF NOT EXISTS "sync_versions" (
    "domain" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sync_versions_pkey" PRIMARY KEY ("domain")
);

-- Enforce strict Supabase Row Level Security & perimeter isolation
ALTER TABLE "sync_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sync_versions" FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "sync_versions" FROM anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'sync_versions' AND policyname = 'service_role_full_access_sync_versions'
  ) THEN
    CREATE POLICY "service_role_full_access_sync_versions"
      ON "sync_versions"
      AS PERMISSIVE
      FOR ALL
      TO service_role
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;
