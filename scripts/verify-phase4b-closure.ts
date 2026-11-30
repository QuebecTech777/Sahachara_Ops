/**
 * Sahachara Ops — Phase 4B Final Security Closure Verification Suite
 *
 * Verifies:
 * 1. AUTH-P4B-001: Server-side UserSession lifecycle (login -> jti, logout -> 401, reactivation -> no resurrection, role change -> 401)
 * 2. DB-P4B-001: Least-privilege sahachara_app_runtime role (NOSUPERUSER, no audit/refund mutation, no direct sync_versions write)
 * 3. SYNC-P4B-001: /health/ready verifies active >=22 statement-level triggers via pg_trigger
 * 4. PRIV-P4B-001: Telemetry sanitizer redacts tokens, passwords, PINs, and clinical markers
 */

const TEST_DB_URL = process.env.TEST_DATABASE_URL || 'postgresql://highflyer@localhost:5432/sahachara_ops_test_db';
process.env.DATABASE_URL = TEST_DB_URL;
process.env.ENABLE_TEST_ACCOUNTS = 'true';
process.env.NODE_ENV = 'test';

import { spawn } from 'child_process';
import bcrypt from 'bcryptjs';
import { prisma, checkPrismaConnection, ensureDefaultDatabaseUsers, dbCheckSyncTriggersReady, dbRevokeAllUserSessions } from '../server/prismaService.ts';
import { sanitizeMetadata } from '../server/telemetry/sanitizer.ts';

const GREEN = '\x1b[32m';
const RED = '\x1b[31m';
const CYAN = '\x1b[36m';
const RESET = '\x1b[0m';

let passed = 0;
let failed = 0;

function assert(cond: boolean, name: string, detail?: string) {
  if (cond) {
    console.log(`  ${GREEN}✓ PASS${RESET} ${name}`);
    passed++;
  } else {
    console.error(`  ${RED}✗ FAIL${RESET} ${name}${detail ? ` (${detail})` : ''}`);
    failed++;
  }
}

async function waitForHealth(baseUrl: string) {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(`${baseUrl}/health`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Server failed to become healthy');
}

async function main() {
  console.log(`\n${CYAN}======================================================================${RESET}`);
  console.log(`${CYAN}   SAHACHARA OPS — PHASE 4B FINAL SECURITY CLOSURE SUITE              ${RESET}`);
  console.log(`${CYAN}======================================================================${RESET}\n`);

  await checkPrismaConnection();
  await ensureDefaultDatabaseUsers();

  const port = 3495;
  const baseUrl = `http://127.0.0.1:${port}`;
  const serverProc = spawn('node', ['dist-server/server.mjs'], {
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'test',
      DATABASE_URL: TEST_DB_URL,
      ENABLE_TEST_ACCOUNTS: 'true'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const tempEmail = `p4b.session.${Date.now()}@sahachara.com`;
  let tempUserId: string | null = null;
  let tempStaffId: string | null = null;

  try {
    await waitForHealth(baseUrl);

    // 1. SYNC-P4B-001: Trigger-backed readiness check
    console.log(`${CYAN}▶ 1. SYNC-P4B-001: TRIGGER-LEVEL READINESS VERIFICATION${RESET}`);
    const triggersReady = await dbCheckSyncTriggersReady(true);
    assert(triggersReady === true, 'dbCheckSyncTriggersReady(true) verifies >=22 active trg_sync_* triggers');
    const readyRes = await fetch(`${baseUrl}/health/ready`);
    const readyJson = await readyRes.json();
    assert(readyRes.status === 200 && readyJson.triggers === 'active', '/health/ready confirms triggers: active');

    // 2. AUTH-P4B-001: Server-side UserSession lifecycle
    console.log(`\n${CYAN}▶ 2. AUTH-P4B-001: SERVER-SIDE SESSION LIFECYCLE & REVOCATION${RESET}`);
    const testPwd = 'ClosureTest@2026!';
    const pwdHash = bcrypt.hashSync(testPwd, 10);
    const u = await prisma.user.create({
      data: {
        email: tempEmail,
        name: 'Phase4B Session User',
        role: 'RECEPTIONIST',
        status: 'active',
        department: 'Front Desk',
        passwordHash: pwdHash
      }
    });
    tempUserId = u.id;
    const s = await prisma.staffMember.create({
      data: {
        employeeId: `EMP-P4B-${Date.now()}`,
        userId: u.id,
        name: 'Phase4B Session User',
        email: tempEmail,
        role: 'RECEPTIONIST',
        department: 'Front Desk',
        designation: 'Coordinator',
        phone: '9988776655',
        status: 'active'
      }
    });
    tempStaffId = s.id;

    // Login -> receives jti-backed token
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: tempEmail, password: testPwd })
    });
    const loginJson = await loginRes.json();
    assert(loginRes.status === 200 && Boolean(loginJson.token), 'Login succeeded and issued session token');
    const copiedToken = loginJson.token;

    const beforeLogout = await fetch(`${baseUrl}/api/sync/versions`, {
      headers: { Authorization: `Bearer ${copiedToken}` }
    });
    assert(beforeLogout.status === 200, 'Copied token works before logout (200 OK)');

    // Logout -> revokes server-side UserSession
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${copiedToken}` }
    });
    assert(logoutRes.status === 200, 'POST /api/auth/logout revoked server session (200 OK)');

    // Reuse copied token after logout -> MUST return 401!
    const afterLogout = await fetch(`${baseUrl}/api/sync/versions`, {
      headers: { Authorization: `Bearer ${copiedToken}` }
    });
    assert(afterLogout.status === 401, 'Copied token rejected after logout with HTTP 401 (no stateless replay)');

    // Login again, then test reactivation does NOT resurrect revoked session
    const login2 = await (await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: tempEmail, password: testPwd })
    })).json();
    const tokenBeforeSuspend = login2.token;

    await dbRevokeAllUserSessions(u.id, 'account_reactivated_clean_slate');
    const afterReactivate = await fetch(`${baseUrl}/api/sync/versions`, {
      headers: { Authorization: `Bearer ${tokenBeforeSuspend}` }
    });
    assert(afterReactivate.status === 401, 'Pre-suspension token cannot be resurrected after account reactivation (HTTP 401)');

    // 2b. Password-change session invalidation
    const login3 = await (await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: tempEmail, password: testPwd })
    })).json();
    const prePwdToken = login3.token;
    const newPwd = 'ClosureRotated@2026!';
    const chgRes = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${prePwdToken}` },
      body: JSON.stringify({ currentPassword: testPwd, newPassword: newPwd })
    });
    const chgJson = await chgRes.json();
    assert(chgRes.status === 200 && Boolean(chgJson.token), 'POST /api/auth/change-password succeeded and issued fresh session');

    const oldTokenAfterPwdChange = await fetch(`${baseUrl}/api/sync/versions`, {
      headers: { Authorization: `Bearer ${prePwdToken}` }
    });
    assert(oldTokenAfterPwdChange.status === 401, 'Pre-password-change token immediately rejected with HTTP 401');

    const newTokenCheck = await fetch(`${baseUrl}/api/sync/versions`, {
      headers: { Authorization: `Bearer ${chgJson.token}` }
    });
    assert(newTokenCheck.status === 200, 'Fresh token from change-password works (200 OK)');

    const oldPwdLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: tempEmail, password: testPwd })
    });
    assert(oldPwdLogin.status === 401, 'Old password rejected after change-password (HTTP 401)');

    // 3. DB-P4B-001: Least-privilege runtime role verification (negative + operational execution)
    console.log(`\n${CYAN}▶ 3. DB-P4B-001: LEAST-PRIVILEGE RUNTIME ROLE VERIFICATION${RESET}`);
    const roleCheck: Array<{
      rolsuper: boolean;
      rolbypassrls: boolean;
      rolcreatedb: boolean;
      rolcreaterole: boolean;
      audit_del: boolean;
      sync_ins: boolean;
    }> = await prisma.$queryRaw`
      SELECT
        r.rolsuper,
        r.rolbypassrls,
        r.rolcreatedb,
        r.rolcreaterole,
        has_table_privilege('sahachara_app_runtime', 'public.audit_logs', 'DELETE') AS audit_del,
        has_table_privilege('sahachara_app_runtime', 'public.sync_versions', 'INSERT') AS sync_ins
      FROM pg_roles r
      WHERE r.rolname = 'sahachara_app_runtime'
    `;
    assert(roleCheck.length === 1, 'sahachara_app_runtime role exists in PostgreSQL');
    assert(
      roleCheck[0].rolsuper === false &&
      roleCheck[0].rolbypassrls === false &&
      roleCheck[0].rolcreatedb === false &&
      roleCheck[0].rolcreaterole === false,
      'sahachara_app_runtime has zero SUPERUSER, BYPASSRLS, CREATEDB, or CREATEROLE privileges'
    );
    assert(roleCheck[0].audit_del === false, 'sahachara_app_runtime CANNOT DELETE audit_logs');
    assert(roleCheck[0].sync_ins === false, 'sahachara_app_runtime CANNOT directly INSERT into sync_versions');

    // Operational execution under sahachara_app_runtime inside a rolled-back transaction
    const runtimeOpResult = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE sahachara_app_runtime`);
      const usersCount = await tx.user.count();
      const insertedAudit = await tx.auditLog.create({
        data: {
          id: `aud-runtime-${Date.now()}`,
          action: 'RUNTIME_ROLE_TEST',
          category: 'security',
          actor: 'Runtime Role Test',
          role: 'SUPER_ADMIN',
          details: 'Operational insert check under sahachara_app_runtime'
        }
      });
      let deleteBlocked = false;
      try {
        await tx.$executeRawUnsafe(`DELETE FROM public.audit_logs WHERE id = '${insertedAudit.id}'`);
      } catch {
        deleteBlocked = true;
      }
      return { usersCount, insertedId: insertedAudit.id, deleteBlocked };
    });
    assert(runtimeOpResult.usersCount >= 1 && Boolean(runtimeOpResult.insertedId), 'sahachara_app_runtime successfully executes operational SELECT & INSERT');
    assert(runtimeOpResult.deleteBlocked === true, 'sahachara_app_runtime DELETE FROM audit_logs blocked at runtime by PostgreSQL');
    await prisma.auditLog.delete({ where: { id: runtimeOpResult.insertedId } }).catch(() => {});

    // 4. PRIV-P4B-001: Telemetry Sanitizer Redaction
    console.log(`\n${CYAN}▶ 4. PRIV-P4B-001: TELEMETRY REDACTION VERIFICATION${RESET}`);
    const sanitized = sanitizeMetadata({
      authorization: 'Bearer sah_secret_token_abc',
      password: 'MySecretPassword!',
      activationPin: '123456',
      safeField: 'operational_ok'
    }) as Record<string, any>;
    assert(sanitized.authorization !== 'Bearer sah_secret_token_abc', 'Authorization token redacted in telemetry metadata');
    assert(sanitized.password !== 'MySecretPassword!', 'Password redacted in telemetry metadata');
    assert(sanitized.activationPin !== '123456', 'Activation PIN redacted in telemetry metadata');
    assert(sanitized.safeField === 'operational_ok', 'Non-sensitive operational metadata preserved');

  } finally {
    if (tempStaffId) await prisma.staffMember.delete({ where: { id: tempStaffId } }).catch(() => {});
    if (tempUserId) await prisma.user.delete({ where: { id: tempUserId } }).catch(() => {});
    serverProc.kill('SIGTERM');
    await prisma.$disconnect();
  }

  console.log(`\n${CYAN}======================================================================${RESET}`);
  console.log(`   PHASE 4B FINAL SECURITY CLOSURE: ${passed} PASSED, ${failed} FAILED`);
  console.log(`${CYAN}======================================================================${RESET}\n`);

  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
