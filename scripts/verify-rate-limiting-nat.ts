/**
 * Sahachara Ops — Shared-Network (NAT) Layered Rate Limiting Regression Suite
 *
 * Verifies:
 * 1. 25 independent authenticated users sharing 1 NAT IP succeed with 0 HTTP 429s.
 * 2. 1 abusive authenticated user hits HTTP 429 (>300 req/min) with Retry-After,
 *    while another authenticated user on the SAME IP continues getting HTTP 200.
 * 3. Multiple sessions belonging to 1 user share the same user:${userId} bucket.
 * 4. Spoofed X-Forwarded-For headers cannot bypass IP brute-force protection.
 * 5. Repeated invalid login & activation attempts hit HTTP 429 (>10/15m).
 * 6. Dedicated syncPollingLimiter & reportExportLimiter enforce per-user ceilings.
 */

import 'dotenv/config';
import { spawn } from 'child_process';
import { randomBytes } from 'crypto';
import bcrypt from 'bcryptjs';
import { prisma, checkPrismaConnection, dbCreateUserSession } from '../server/prismaService.ts';
import { generateSessionToken } from '../server/rbacMiddleware.ts';
import { assertIsolatedTestDatabase } from './lib/test-env-guard.ts';

const TEST_DB_URL = assertIsolatedTestDatabase(
  process.env.TEST_DATABASE_URL || 'postgresql://highflyer@localhost:5432/sahachara_ops_test_db'
);
process.env.DATABASE_URL = TEST_DB_URL;
process.env.SESSION_SECRET = randomBytes(32).toString('hex');

let passed = 0;
let failed = 0;

function assert(cond: boolean, name: string, detail?: string) {
  if (cond) {
    console.log(`  ✓ PASS ${name}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL ${name}${detail ? ` (${detail})` : ''}`);
    failed++;
  }
}

async function main() {
  console.log('\n=== SAHACHARA OPS — SHARED-NAT LAYERED RATE LIMITING SUITE ===\n');
  await checkPrismaConnection();

  const port = 3494;
  const baseUrl = `http://127.0.0.1:${port}`;
  const srv = spawn('node', ['dist-server/server.mjs'], {
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'production',
      DATABASE_URL: TEST_DB_URL,
      ENABLE_TEST_ACCOUNTS: 'true',
      ENABLE_RATE_LIMIT_TESTS: 'true',
      CLIENT_URL: baseUrl,
      NEW_RELIC_ENABLED: 'false',
      BETTER_STACK_DISABLE_CONSOLE: 'true'
    },
    stdio: ['ignore', 'ignore', 'pipe']
  });

  const createdUserIds: string[] = [];
  let serverError = '';
  srv.stderr.on('data', (chunk) => {
    serverError = (serverError + chunk.toString()).slice(-8000);
  });

  try {
    let ready = false;
    for (let i = 0; i < 80; i++) {
      if (srv.exitCode !== null || srv.signalCode !== null) {
        throw new Error(`Rate limiting test server exited before readiness: ${serverError}`);
      }
      try {
        const r = await fetch(`${baseUrl}/health/ready`);
        if (r.ok) {
          ready = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!ready) throw new Error(`Rate limiting test server failed to become ready: ${serverError}`);

    // Create 25 independent synthetic users sharing 127.0.0.1
    const pwdHash = bcrypt.hashSync('RateLimitTest@2026!', 6);
    const tokens: string[] = [];
    const ts = Date.now();

    for (let i = 0; i < 25; i++) {
      const u = await prisma.user.create({
        data: {
          email: `nat.user${i}.${ts}@sahachara.com`,
          name: `NAT User ${i}`,
          role: 'SUPER_ADMIN',
          status: 'active',
          department: 'Administration',
          passwordHash: pwdHash
        }
      });
      createdUserIds.push(u.id);
      const jti = await dbCreateUserSession(u.id);
      tokens.push(generateSessionToken({ userId: u.id, email: u.email, role: 'SUPER_ADMIN', name: u.name, jti }));
    }

    // 1. 25 independent users sharing 1 IP -> 15 requests each (375 total) -> 0 HTTP 429s
    let nat429Count = 0;
    let nat200Count = 0;
    await Promise.all(
      tokens.map(async (tok) => {
        for (let j = 0; j < 15; j++) {
          const r = await fetch(`${baseUrl}/api/patients?page=1&limit=5`, {
            headers: { Authorization: `Bearer ${tok}` }
          });
          if (r.status === 429) nat429Count++;
          if (r.status === 200) nat200Count++;
        }
      })
    );
    assert(nat429Count === 0, `25 users sharing 1 NAT IP completed 375 requests with 0 HTTP 429s (actual=${nat429Count})`);
    assert(nat200Count === 375, `All 375 shared-NAT requests authenticated and succeeded (HTTP 200 count=${nat200Count})`);

    // 2. One abusive user (>300 req/min) hits 429, while User #1 on same IP still gets 200
    const abusiveToken = tokens[0];
    const innocentToken = tokens[1];
    let abusiveGot429 = false;
    let hasRetryAfter = false;
    for (let i = 0; i < 310; i++) {
      const r = await fetch(`${baseUrl}/api/patients?page=1&limit=5`, {
        headers: { Authorization: `Bearer ${abusiveToken}` }
      });
      if (r.status === 429) {
        abusiveGot429 = true;
        hasRetryAfter = Boolean(r.headers.get('Retry-After'));
        break;
      }
    }
    assert(abusiveGot429 && hasRetryAfter, 'Abusive authenticated user throttled with HTTP 429 + Retry-After');

    const innocentRes = await fetch(`${baseUrl}/api/patients?page=1&limit=5`, {
      headers: { Authorization: `Bearer ${innocentToken}` }
    });
    assert(innocentRes.status === 200, 'Innocent user on SAME NAT IP unaffected (HTTP 200)');

    // 3. Second session for the ALREADY-THROTTLED abusive user shares user:${userId} bucket -> immediate 429
    const jtiSecond = await dbCreateUserSession(createdUserIds[0]);
    const secondSessionToken = generateSessionToken({
      userId: createdUserIds[0],
      email: `nat.user0.${ts}@sahachara.com`,
      role: 'SUPER_ADMIN',
      name: 'NAT User 0',
      jti: jtiSecond
    });
    const secondSessRes = await fetch(`${baseUrl}/api/patients?page=1&limit=5`, {
      headers: { Authorization: `Bearer ${secondSessionToken}` }
    });
    assert(secondSessRes.status === 429, 'Second session of same user shares per-user bucket (cannot bypass via multi-session)');

    // 4. Sync polling limiter (120/min per user)
    let sync429 = false;
    for (let i = 0; i < 125; i++) {
      const r = await fetch(`${baseUrl}/api/sync/versions`, {
        headers: { Authorization: `Bearer ${tokens[2]}` }
      });
      if (r.status === 429) {
        sync429 = true;
        break;
      }
    }
    assert(sync429, 'syncPollingLimiter throttles abusive sync polling (>120/min per user)');

    // 5. Report/Export limiter (60/15m per user)
    let report429 = false;
    for (let i = 0; i < 65; i++) {
      const r = await fetch(`${baseUrl}/api/reports/patients`, {
        headers: { Authorization: `Bearer ${tokens[3]}` }
      });
      if (r.status === 429) {
        report429 = true;
        break;
      }
    }
    assert(report429, 'reportExportLimiter throttles excessive report/export calls (>60/15m per user)');

    // 6. Spoofed left-hand X-Forwarded-For headers behind Render's 1-hop proxy cannot bypass authLoginLimiter
    let login429 = false;
    for (let i = 0; i < 12; i++) {
      const r = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': `198.51.100.${i + 1}, 203.0.113.50`
        },
        body: JSON.stringify({ email: 'systems@sahachara.com', password: 'WrongPassword!' })
      });
      if (r.status === 429) {
        login429 = true;
        break;
      }
    }
    assert(login429, 'Spoofed X-Forwarded-For headers cannot bypass authLoginLimiter (429 enforced)');
    // 7. Revoked session token (valid HMAC signature, revoked jti) cannot bypass IP abuse limit (>120/min -> 429)
    const revJti = await dbCreateUserSession(createdUserIds[4]);
    const revToken = generateSessionToken({
      userId: createdUserIds[4],
      email: `nat.user4.${ts}@sahachara.com`,
      role: 'SUPER_ADMIN',
      name: 'NAT User 4',
      jti: revJti
    });
    await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${revToken}` }
    });
    let revoked429 = false;
    for (let i = 0; i < 125; i++) {
      const r = await fetch(`${baseUrl}/api/patients?page=1&limit=5`, {
        headers: { Authorization: `Bearer ${revToken}` }
      });
      if (r.status === 429) {
        revoked429 = true;
        break;
      }
    }
    assert(revoked429, 'Revoked session token with valid HMAC signature throttled at 120/min via failedAuthIpLimiter (429)');
  } finally {
    for (const id of createdUserIds) {
      await prisma.user.delete({ where: { id } }).catch(() => {});
    }
    srv.kill('SIGTERM');
    await prisma.$disconnect();
  }

  console.log(`\n=== RATE LIMITING SUITE: ${passed} PASSED, ${failed} FAILED ===\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
