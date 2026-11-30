/**
 * Fail-closed isolated qualification environment guard.
 * Prevents destructive or synthetic test scripts from ever executing against
 * production Supabase hosts or non-isolated databases.
 */
export function assertIsolatedTestDatabase(dbUrlInput?: string): string {
  const dbUrl = dbUrlInput || process.env.TEST_DATABASE_URL || process.env.DATABASE_URL || '';
  if (!dbUrl) {
    throw new Error('ISOLATION_GUARD: Missing DATABASE_URL / TEST_DATABASE_URL.');
  }
  let parsed: URL;
  try {
    parsed = new URL(dbUrl);
  } catch {
    throw new Error('ISOLATION_GUARD: Invalid database connection URL format.');
  }
  const host = parsed.hostname.toLowerCase();
  const dbName = parsed.pathname.replace(/^\//, '').toLowerCase();
  const isLocalHost = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  const isSafeDbName = dbName.includes('test') || dbName.includes('qual') || dbName.includes('dr_');

  if (!isLocalHost || host.includes('supabase') || !isSafeDbName) {
    throw new Error(
      `ISOLATION_GUARD: Refusing to run destructive test against non-isolated database (host=${host}, db=${dbName}).`
    );
  }

  // Disable outbound production telemetry during isolated tests
  process.env.NEW_RELIC_ENABLED = 'false';
  process.env.BETTER_STACK_DISABLE_CONSOLE = 'true';
  return dbUrl;
}
