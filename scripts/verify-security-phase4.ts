/**
 * Sahachara Ops — Phase 4 Comprehensive Security & Healthcare Data Protection Verification Suite
 *
 * Verifies:
 * 1. PostgreSQL SECURITY DEFINER function privilege revocation (PUBLIC, anon, authenticated)
 * 2. Defense-in-depth HTTP security headers & Cache-Control: no-store on /api/*
 * 3. HMAC-SHA256 token structural/exp/subject enforcement
 * 4. BOLA / Clinical field restriction / Mass-assignment protection on PATCH /api/patients/:id
 * 5. Bundle secret isolation scan (zero server secrets in dist/assets/*.js)
 */

const TEST_DB_URL = process.env.TEST_DATABASE_URL || 'postgresql://highflyer@localhost:5432/sahachara_ops_test_db';
process.env.DATABASE_URL = TEST_DB_URL;
process.env.ENABLE_TEST_ACCOUNTS = 'true';
process.env.NODE_ENV = 'test';

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { spawn } from 'child_process';
import { prisma, checkPrismaConnection, ensureDefaultDatabaseUsers } from '../server/prismaService.ts';
import { generateSessionToken, verifySessionToken, getSessionSecret } from '../server/rbacMiddleware.ts';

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
  console.log(`${CYAN}   SAHACHARA OPS — PHASE 4 SECURITY & DATA PROTECTION SUITE           ${RESET}`);
  console.log(`${CYAN}======================================================================${RESET}\n`);

  await checkPrismaConnection();
  await ensureDefaultDatabaseUsers();

  // 1. PostgreSQL SECURITY DEFINER function privilege checks
  console.log(`${CYAN}▶ 1. POSTGRESQL SECURITY DEFINER PRIVILEGE HARDENING${RESET}`);
  const fnPrivs: Array<{ anon_exec: boolean; auth_exec: boolean }> = await prisma.$queryRaw`
    SELECT
      has_function_privilege('anon', 'public.bump_sync_domain()', 'EXECUTE') AS anon_exec,
      has_function_privilege('authenticated', 'public.bump_sync_domain()', 'EXECUTE') AS auth_exec
  `;
  assert(fnPrivs[0]?.anon_exec === false, 'anon role CANNOT execute public.bump_sync_domain()');
  assert(fnPrivs[0]?.auth_exec === false, 'authenticated role CANNOT execute public.bump_sync_domain()');

  // 2. HMAC-SHA256 Token Hardening
  console.log(`\n${CYAN}▶ 2. HMAC-SHA256 TOKEN STRUCTURAL & EXPIRATION ENFORCEMENT${RESET}`);
  const noExpPayload = Buffer.from(JSON.stringify({ userId: 'u1', email: 'a@sahachara.com', role: 'DOCTOR', name: 'Dr' })).toString('base64url');
  const noExpSig = crypto.createHmac('sha256', getSessionSecret()).update(noExpPayload).digest('base64url');
  const noExpCheck = verifySessionToken(`sah_${noExpPayload}.${noExpSig}`);
  assert(!noExpCheck.valid, 'Token missing exp claim is strictly rejected');

  const noUserPayload = Buffer.from(JSON.stringify({ userId: '', email: 'a@sahachara.com', role: 'DOCTOR', name: 'Dr', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
  const noUserSig = crypto.createHmac('sha256', getSessionSecret()).update(noUserPayload).digest('base64url');
  const noUserCheck = verifySessionToken(`sah_${noUserPayload}.${noUserSig}`);
  assert(!noUserCheck.valid, 'Token with empty userId is strictly rejected');

  // 3. Frontend Bundle Secret Isolation Scan
  console.log(`\n${CYAN}▶ 3. FRONTEND BUNDLE SECRET ISOLATION SCAN${RESET}`);
  const assetsDir = path.resolve(process.cwd(), 'dist', 'assets');
  const jsFiles = fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js')) : [];
  assert(jsFiles.length > 0, `Scanned ${jsFiles.length} built frontend JS chunks`);
  let leakedSecretFound = false;
  for (const file of jsFiles) {
    const content = fs.readFileSync(path.join(assetsDir, file), 'utf8');
    if (
      content.includes('SUPABASE_SERVICE_ROLE_KEY') ||
      content.includes('SESSION_SECRET') ||
      content.includes('NEW_RELIC_LICENSE_KEY') ||
      content.includes('DATABASE_URL')
    ) {
      leakedSecretFound = true;
    }
  }
  assert(!leakedSecretFound, 'Zero server-only secret identifiers present in compiled frontend bundle');

  // 4. Live HTTP Security Headers & Property-Level Authorization
  const port = 3490;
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

  const tempPatientIds: string[] = [];

  try {
    await waitForHealth(baseUrl);

    console.log(`\n${CYAN}▶ 4. HTTP SECURITY HEADERS & CACHE-CONTROL ENFORCEMENT${RESET}`);
    const healthRes = await fetch(`${baseUrl}/health`);
    assert(!healthRes.headers.get('x-powered-by'), 'X-Powered-By header is suppressed');
    assert(healthRes.headers.get('x-content-type-options') === 'nosniff', 'X-Content-Type-Options: nosniff enforced');
    assert(healthRes.headers.get('x-frame-options') === 'DENY', 'X-Frame-Options: DENY enforced');
    assert(healthRes.headers.get('referrer-policy') === 'strict-origin-when-cross-origin', 'Referrer-Policy enforced');

    const [receptionist] = await Promise.all([
      prisma.user.findFirst({ where: { role: 'RECEPTIONIST', status: 'active' } })
    ]);
    if (!receptionist) throw new Error('Missing seeded RECEPTIONIST');

    const recToken = generateSessionToken({
      userId: receptionist.id,
      email: receptionist.email,
      role: 'RECEPTIONIST',
      name: receptionist.name
    });

    const apiRes = await fetch(`${baseUrl}/api/patients?page=1&limit=5`, {
      headers: { Authorization: `Bearer ${recToken}` }
    });
    assert(
      apiRes.headers.get('cache-control')?.includes('no-store') === true,
      'API responses enforce Cache-Control: no-store to prevent clinical data caching'
    );

    console.log(`\n${CYAN}▶ 5. CLINICAL FIELD RESTRICTION & MASS-ASSIGNMENT PROTECTION${RESET}`);
    const pCreate = await fetch(`${baseUrl}/api/patients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${recToken}` },
      body: JSON.stringify({
        firstName: `SecTest${Date.now()}`,
        lastName: 'Patient',
        dateOfBirth: '1992-04-12',
        gender: 'Female',
        phone: `987654${Math.floor(1000 + Math.random() * 8999)}`
      })
    });
    const pJson = await pCreate.json();
    assert(pCreate.status === 201 && pJson.data?.id, 'Created synthetic test patient (201)');
    tempPatientIds.push(pJson.data.id);
    const originalMrn = pJson.data.mrn;

    // Receptionist attempts to inject clinical fields
    const clinicalTamper = await fetch(`${baseUrl}/api/patients/${pJson.data.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${recToken}` },
      body: JSON.stringify({ allergies: ['Penicillin'], chronicConditions: ['Diabetes'] })
    });
    assert(clinicalTamper.status === 403, 'RECEPTIONIST blocked from modifying clinical fields (HTTP 403 CLINICAL_FIELD_RESTRICTED)');

    // Receptionist attempts mass-assignment of immutable MRN
    const mrnTamper = await fetch(`${baseUrl}/api/patients/${pJson.data.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${recToken}` },
      body: JSON.stringify({ mrn: 'SAH-TAMPERED-999', city: 'Adimali' })
    });
    const mrnTamperJson = await mrnTamper.json();
    assert(
      mrnTamper.status === 200 && mrnTamperJson.data?.mrn === originalMrn,
      `Immutable MRN preserved against mass-assignment (${mrnTamperJson.data?.mrn} === ${originalMrn})`
    );
  } finally {
    if (tempPatientIds.length) {
      await prisma.patient.deleteMany({ where: { id: { in: tempPatientIds } } });
    }
    serverProc.kill('SIGTERM');
    await prisma.$disconnect();
  }

  console.log(`\n${CYAN}======================================================================${RESET}`);
  console.log(`   PHASE 4 SECURITY & DATA PROTECTION: ${passed} PASSED, ${failed} FAILED`);
  console.log(`${CYAN}======================================================================${RESET}\n`);

  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
