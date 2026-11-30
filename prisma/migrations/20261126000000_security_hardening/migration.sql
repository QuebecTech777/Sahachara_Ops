-- Sahachara Ops Phase 4: PostgreSQL Privileged Function Hardening
-- Revokes direct EXECUTE privilege on the SECURITY DEFINER trigger function from PUBLIC, anon, and authenticated.
REVOKE ALL ON FUNCTION public.bump_sync_domain() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bump_sync_domain() FROM anon;
REVOKE ALL ON FUNCTION public.bump_sync_domain() FROM authenticated;
