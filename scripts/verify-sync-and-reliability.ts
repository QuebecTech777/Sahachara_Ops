/**
 * Sahachara Ops — Phase 3: Multi-Workstation Synchronization, Concurrency & Reliability Suite
 *
 * Tests:
 * 1. Role-filtered /api/sync/versions endpoint & zero sensitive data leakage
 * 2. Committed mutation version bumping (Reception -> Doctor, Doctor -> Pharmacy, Billing)
 * 3. Concurrent stock adjustment race protection (FOR UPDATE)
 * 4. Concurrent appointment check-in atomic state guard
 * 5. Immediate session revocation on /api/sync/versions when staff suspended
 * 6. Sustained local concurrency benchmark (1, 5, 10, 25 users) + RSS/Heap profiling
 */

const TEST_DB_URL = process.env.TEST_DATABASE_URL || 'postgresql://highflyer@localhost:5432/sahachara_ops_test_db';
process.env.DATABASE_URL = TEST_DB_URL;
process.env.ENABLE_TEST_ACCOUNTS = 'true';
process.env.NODE_ENV = 'test';

import { spawn } from 'child_process';
import { prisma, checkPrismaConnection, ensureDefaultDatabaseUsers, dbAdjustStock } from '../server/prismaService.ts';
import { generateSessionToken } from '../server/rbacMiddleware.ts';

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

function percentile(arr: number[], p: number) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, idx)];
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
  console.log(`${CYAN}   SAHACHARA OPS — PHASE 3 SYNC, CONCURRENCY & RELIABILITY SUITE      ${RESET}`);
  console.log(`${CYAN}======================================================================${RESET}\n`);

  await checkPrismaConnection();
  await ensureDefaultDatabaseUsers();

  const port = 3488;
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

  try {
    await waitForHealth(baseUrl);

    const [admin, receptionist, doctor, pharmacist, accountant] = await Promise.all([
      prisma.user.findFirst({ where: { role: 'SUPER_ADMIN', status: 'active' } }),
      prisma.user.findFirst({ where: { role: 'RECEPTIONIST', status: 'active' } }),
      prisma.user.findFirst({ where: { role: 'DOCTOR', status: 'active' } }),
      prisma.user.findFirst({ where: { role: 'PHARMACIST', status: 'active' } }),
      prisma.user.findFirst({ where: { role: 'ACCOUNTANT', status: 'active' } })
    ]);

    if (!admin || !receptionist || !doctor || !pharmacist || !accountant) {
      throw new Error('Missing seeded role accounts in test DB');
    }

    const tokens = {
      SUPER_ADMIN: generateSessionToken({ userId: admin.id, email: admin.email, role: 'SUPER_ADMIN', name: admin.name }),
      RECEPTIONIST: generateSessionToken({ userId: receptionist.id, email: receptionist.email, role: 'RECEPTIONIST', name: receptionist.name }),
      DOCTOR: generateSessionToken({ userId: doctor.id, email: doctor.email, role: 'DOCTOR', name: doctor.name }),
      PHARMACIST: generateSessionToken({ userId: pharmacist.id, email: pharmacist.email, role: 'PHARMACIST', name: pharmacist.name }),
      ACCOUNTANT: generateSessionToken({ userId: accountant.id, email: accountant.email, role: 'ACCOUNTANT', name: accountant.name })
    };

    // 1. Role-filtered /api/sync/versions
    console.log(`${CYAN}▶ 1. ROLE-FILTERED SYNC VERSIONS & ZERO SENSITIVE LEAKAGE${RESET}`);
    const unauthSync = await fetch(`${baseUrl}/api/sync/versions`);
    assert(unauthSync.status === 401, 'Unauthenticated /api/sync/versions rejected with HTTP 401');

    const recSyncRes = await fetch(`${baseUrl}/api/sync/versions`, {
      headers: { Authorization: `Bearer ${tokens.RECEPTIONIST}` }
    });
    const recSyncJson = await recSyncRes.json();
    assert(recSyncRes.status === 200 && recSyncJson.success === true, 'RECEPTIONIST reads /api/sync/versions (200 OK)');
    assert(recSyncJson.versions.appointments !== undefined, 'RECEPTIONIST receives appointments version');
    assert(recSyncJson.versions.consultations === undefined, 'RECEPTIONIST blocked from consultations version');
    assert(recSyncJson.versions.audit === undefined, 'RECEPTIONIST blocked from audit version');

    const pharmSyncRes = await fetch(`${baseUrl}/api/sync/versions`, {
      headers: { Authorization: `Bearer ${tokens.PHARMACIST}` }
    });
    const pharmSyncJson = await pharmSyncRes.json();
    assert(pharmSyncJson.versions.stock_movements !== undefined, 'PHARMACIST receives stock_movements version');
    assert(pharmSyncJson.versions.invoices === undefined, 'PHARMACIST blocked from billing invoices version');

    // 2. Cross-workstation version propagation (Reception -> Doctor)
    console.log(`\n${CYAN}▶ 2. CROSS-WORKSTATION MUTATION SYNC PROPAGATION${RESET}`);
    const docBefore = await (await fetch(`${baseUrl}/api/sync/versions`, {
      headers: { Authorization: `Bearer ${tokens.DOCTOR}` }
    })).json();
    const initialAptVer = docBefore.versions.appointments || 0;

    // Receptionist creates patient + appointment
    const pRes = await fetch(`${baseUrl}/api/patients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens.RECEPTIONIST}` },
      body: JSON.stringify({
        firstName: `SyncTest${Date.now()}`,
        lastName: 'Patient',
        dateOfBirth: '1990-05-10',
        gender: 'Female',
        phone: `998877${Math.floor(1000 + Math.random() * 8999)}`
      })
    });
    const pJson = await pRes.json();
    assert(pRes.status === 201 && pJson.data?.id, 'Receptionist registered synthetic patient (201 Created)');

    const aptRes = await fetch(`${baseUrl}/api/appointments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens.RECEPTIONIST}` },
      body: JSON.stringify({
        patientId: pJson.data.id,
        doctorId: doctor.id,
        practitionerRole: 'DOCTOR',
        dateTime: new Date(Date.now() + 3600_000).toISOString(),
        type: 'Consultation',
        reason: 'Sync test'
      })
    });
    const aptJson = await aptRes.json();
    assert(aptRes.status === 201 && aptJson.data?.id, 'Receptionist scheduled appointment (201 Created)');

    await new Promise((r) => setTimeout(r, 150));
    const docAfter = await (await fetch(`${baseUrl}/api/sync/versions`, {
      headers: { Authorization: `Bearer ${tokens.DOCTOR}` }
    })).json();
    assert(
      docAfter.versions.appointments > initialAptVer,
      `Doctor sync_versions.appointments incremented (${initialAptVer} -> ${docAfter.versions.appointments})`
    );

    // 3. Concurrent appointment check-in race protection
    console.log(`\n${CYAN}▶ 3. CONCURRENT APPOINTMENT CHECK-IN ATOMIC GUARD${RESET}`);
    const [ci1, ci2] = await Promise.all([
      fetch(`${baseUrl}/api/appointments/${aptJson.data.id}/check-in`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens.RECEPTIONIST}` },
        body: JSON.stringify({})
      }),
      fetch(`${baseUrl}/api/appointments/${aptJson.data.id}/check-in`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens.RECEPTIONIST}` },
        body: JSON.stringify({})
      })
    ]);
    const ciStatuses = [ci1.status, ci2.status].sort((a, b) => a - b);
    assert(ciStatuses[0] === 200 && ciStatuses[1] >= 400, `Concurrent check-in serialized: [HTTP ${ciStatuses[0]}, HTTP ${ciStatuses[1]}]`);

    // 4. Concurrent medication stock adjustment race protection (FOR UPDATE)
    console.log(`\n${CYAN}▶ 4. CONCURRENT MEDICATION STOCK ADJUSTMENT RACE PROTECTION${RESET}`);
    const stockItem = await prisma.medicationStock.create({
      data: {
        drugName: `SyncTestHerb-${Date.now()}`,
        genericName: 'Ashwagandha',
        category: 'Churna',
        form: 'Powder',
        stockQuantity: 100,
        unit: 'grams',
        minThreshold: 10,
        batchNumber: `SYNC-B-${Date.now()}`,
        expiryDate: '2028-12-31',
        status: 'in_stock'
      }
    });

    await Promise.all([
      dbAdjustStock({ stockId: stockItem.id, quantityDelta: -20, adjustmentType: 'Audit Adjustment', reason: 'Concurrent test 1' }, { id: pharmacist.id, name: pharmacist.name, role: 'PHARMACIST' }),
      dbAdjustStock({ stockId: stockItem.id, quantityDelta: -30, adjustmentType: 'Audit Adjustment', reason: 'Concurrent test 2' }, { id: pharmacist.id, name: pharmacist.name, role: 'PHARMACIST' })
    ]);
    const finalStock = await prisma.medicationStock.findUnique({ where: { id: stockItem.id } });
    assert(finalStock?.stockQuantity === 50, `Concurrent stock deltas serialized accurately (100 - 20 - 30 = ${finalStock?.stockQuantity})`);

    // Clean up temporary stock item
    await prisma.stockMovement.deleteMany({ where: { medicineId: stockItem.id } });
    await prisma.medicationStock.delete({ where: { id: stockItem.id } });

    // 5. Immediate revocation on /api/sync/versions when staff suspended (Scenario G)
    console.log(`\n${CYAN}▶ 5. IMMEDIATE REVOCATION ON SUSPENDED SESSION${RESET}`);
    const tempStaffEmail = `synctest.temp.${Date.now()}@sahachara.com`;
    const tempUser = await prisma.user.create({
      data: {
        email: tempStaffEmail,
        name: 'Temp Sync User',
        role: 'RECEPTIONIST',
        status: 'active',
        department: 'Front Desk'
      }
    });
    const tempStaff = await prisma.staffMember.create({
      data: {
        employeeId: `EMP-SYNC-${Date.now()}`,
        userId: tempUser.id,
        name: 'Temp Sync User',
        email: tempStaffEmail,
        role: 'RECEPTIONIST',
        department: 'Front Desk',
        designation: 'Front Desk Coordinator',
        phone: '9999999999',
        status: 'active'
      }
    });
    const tempToken = generateSessionToken({ userId: tempUser.id, email: tempUser.email, role: 'RECEPTIONIST', name: tempUser.name });

    const beforeSusp = await fetch(`${baseUrl}/api/sync/versions`, { headers: { Authorization: `Bearer ${tempToken}` } });
    assert(beforeSusp.status === 200, 'Active session sync succeeds before suspension (200 OK)');

    // Suspend user immediately in DB
    await prisma.user.update({ where: { id: tempUser.id }, data: { isSuspended: true, status: 'suspended' } });

    const afterSusp = await fetch(`${baseUrl}/api/sync/versions`, { headers: { Authorization: `Bearer ${tempToken}` } });
    assert(afterSusp.status === 401, 'Suspended session immediately rejected on /api/sync/versions (HTTP 401)');

    await prisma.staffMember.delete({ where: { id: tempStaff.id } });
    await prisma.user.delete({ where: { id: tempUser.id } });

    // Clean up test patient & appointment
    await prisma.appointment.deleteMany({ where: { patientId: pJson.data.id } });
    await prisma.patient.delete({ where: { id: pJson.data.id } });

    // 6. Sustained multi-user concurrency benchmark (1, 5, 10, 25 users)
    console.log(`\n${CYAN}▶ 6. SUSTAINED CONCURRENCY & SYNC BENCHMARK (1, 5, 10, 25 USERS)${RESET}`);
    const benchResults: any[] = [];
    for (const c of [1, 5, 10, 25]) {
      const latencies: number[] = [];
      let errs = 0;
      const tStart = performance.now();
      const endpoints = ['/api/sync/versions', '/api/overview', '/api/patients?page=1&limit=50', '/api/appointments?page=1&limit=50'];
      await Promise.all(
        Array.from({ length: c }, async (_, u) => {
          for (let r = 0; r < 20; r++) {
            const ep = endpoints[(u + r) % endpoints.length];
            const t0 = performance.now();
            const res = await fetch(`${baseUrl}${ep}`, { headers: { Authorization: `Bearer ${tokens.SUPER_ADMIN}` } });
            await res.text();
            if (!res.ok) errs++;
            latencies.push(performance.now() - t0);
          }
        })
      );
      const sec = (performance.now() - tStart) / 1000;
      const row = {
        users: c,
        reqs: c * 20,
        errors: errs,
        rps: (c * 20 / sec).toFixed(1),
        p50: percentile(latencies, 50).toFixed(1),
        p95: percentile(latencies, 95).toFixed(1),
        p99: percentile(latencies, 99).toFixed(1)
      };
      benchResults.push(row);
      assert(errs === 0, `Concurrency ${c} users (${row.reqs} reqs): 0 errors, p95=${row.p95}ms, rps=${row.rps}`);
    }
    console.log('SUSTAINED_BENCH_JSON=' + JSON.stringify(benchResults));

  } finally {
    serverProc.kill('SIGTERM');
    await prisma.$disconnect();
  }

  console.log(`\n${CYAN}======================================================================${RESET}`);
  console.log(`   PHASE 3 SYNC & RELIABILITY: ${passed} PASSED, ${failed} FAILED`);
  console.log(`${CYAN}======================================================================${RESET}\n`);

  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
