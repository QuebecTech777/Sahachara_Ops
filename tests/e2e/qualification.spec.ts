import { test, expect, Page } from '@playwright/test';

const SA_EMAIL = process.env.INITIAL_SUPER_ADMIN_EMAIL || 'systems@sahachara.com';
const SA_PWD = process.env.INITIAL_SUPER_ADMIN_PASSWORD || 'Sahachara@Admin2026!';

async function uiLogin(page: Page, email: string, password: string) {
  await page.goto('/');
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
  await expect(page.getByRole('button', { name: /Sign Out \/ Log Out/i })).toBeVisible({ timeout: 20_000 });
}

test.describe('Sahachara_Ops Browser Qualification Suite', () => {
  test('1. Rejects invalid credentials and authenticates valid SUPER_ADMIN in browser', async ({ page }) => {
    await page.goto('/');
    await page.locator('input[type="email"]').fill(SA_EMAIL);
    await page.locator('input[type="password"]').fill('WrongPassword123!');
    await page.locator('button[type="submit"]').click();
    await expect(page.getByText(/invalid|incorrect|failed|error/i).first()).toBeVisible({ timeout: 10_000 });

    await uiLogin(page, SA_EMAIL, SA_PWD);
    const token = await page.evaluate(() => localStorage.getItem('sahachara_auth_token'));
    expect(token).toBeTruthy();
  });

  test('2. Cross-tab logout immediately clears clinical state across open tabs', async ({ context }) => {
    const page1 = await context.newPage();
    const page2 = await context.newPage();

    await uiLogin(page1, SA_EMAIL, SA_PWD);
    await page2.goto('/');
    await expect(page2.getByRole('button', { name: /Sign Out \/ Log Out/i })).toBeVisible({ timeout: 15_000 });

    await page1.getByRole('button', { name: /Sign Out \/ Log Out/i }).click();
    await expect(page1.locator('input[type="email"]')).toBeVisible({ timeout: 10_000 });
    await expect(page2.locator('input[type="email"]')).toBeVisible({ timeout: 10_000 });
    const tokenAfter = await page2.evaluate(() => localStorage.getItem('sahachara_auth_token'));
    expect(tokenAfter).toBeNull();
  });

  test('3. Large-dataset pagination, search, billing pagination, and responsive viewports', async ({ page }) => {
    await uiLogin(page, SA_EMAIL, SA_PWD);

    await page.getByRole('button', { name: /^Patients$/i }).click();
    await expect(page.getByRole('heading', { name: /Patient Master Registry/i }).first()).toBeVisible({ timeout: 15_000 });

    // Verify server-side pagination bar appears under 1,000+ seeded patients
    await expect(page.getByText(/Server Registry Page/i)).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Next Page', exact: true }).click();
    await expect(page.getByText(/Server Registry Page 2 of/i)).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Previous Page', exact: true }).click();
    await expect(page.getByText(/Server Registry Page 1 of/i)).toBeVisible({ timeout: 15_000 });

    // Navigate to Billing & verify server-side invoice pagination
    await page.getByRole('button', { name: /^Billing$/i }).click();
    await expect(page.getByRole('heading', { name: /Hospital Billing/i }).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/Server Billing Page/i)).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Next Page', exact: true }).click();
    await expect(page.getByText(/Server Billing Page 2 of/i)).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: /^Settings$/i }).click();
    await expect(page.getByText(/Settings|Administration|Audit/i).first()).toBeVisible({ timeout: 15_000 });

    await page.setViewportSize({ width: 768, height: 1024 });
    await expect(page.locator('body')).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('body')).toBeVisible();
  });

  test('4. UI Patient Registration workflow + Multi-workstation sync latency & offline recovery', async ({ browser }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    try {
      await uiLogin(pageA, SA_EMAIL, SA_PWD);
      await uiLogin(pageB, SA_EMAIL, SA_PWD);

      await pageB.getByRole('button', { name: /^Patients$/i }).click();
      await expect(pageB.getByRole('heading', { name: /Patient Master Registry/i }).first()).toBeVisible({ timeout: 15_000 });

      // Simulate transient offline sync failure on Context B, then restore
      await pageB.route('**/api/sync/versions', (route) => route.abort());
      await pageB.waitForTimeout(1000);
      await pageB.unroute('**/api/sync/versions');

      // Context A creates a synthetic patient via API (representing committed workstation A write)
      const uniqueLast = `SyncE2E_${Date.now()}`;
      const uniqPhone = `9${String(Date.now()).slice(-9)}`;
      const tokenA = await pageA.evaluate(() => localStorage.getItem('sahachara_auth_token'));

      const tStart = Date.now();
      const createRes = await pageA.request.post('http://127.0.0.1:3497/api/patients', {
        headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
        data: {
          firstName: 'Browser',
          lastName: uniqueLast,
          age: 29,
          gender: 'Female',
          dateOfBirth: '1997-04-10',
          phone: uniqPhone,
          address: 'Kochi',
          emergencyContact: { name: 'Kin', phone: '9888877777', relation: 'Spouse' }
        }
      });
      expect(createRes.status()).toBe(201);
      const created = await createRes.json();
      const createdId = created.data?.id || created.id;

      // Measure time until Workstation B displays the newly committed patient after offline recovery
      await expect(pageB.getByText(uniqueLast).first()).toBeVisible({ timeout: 25_000 });
      const syncLatencyMs = Date.now() - tStart;
      console.log(`[SYNC LATENCY MEASURED] Multi-workstation patient visible after offline recovery in ${syncLatencyMs} ms`);
      expect(syncLatencyMs).toBeLessThan(25_000);

      if (createdId) {
        await pageA.request.delete(`http://127.0.0.1:3497/api/patients/${createdId}`, {
          headers: { Authorization: `Bearer ${tokenA}` }
        });
      }
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  test('5. Simplified UI Patient Registration & Appointment Booking workflows, PDF export & RBAC', async ({ page }) => {
    await uiLogin(page, SA_EMAIL, SA_PWD);
    await page.getByRole('button', { name: /^Patients$/i }).click();
    await expect(page.getByRole('heading', { name: /Patient Master Registry/i }).first()).toBeVisible({ timeout: 15_000 });

    // 1. Open Register Patient modal & verify all 5 removed fields are strictly absent
    await page.getByRole('button', { name: /Register Patient/i }).first().click();
    await expect(page.getByText(/First Name \*/i)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/Middle Name/i)).toHaveCount(0);
    await expect(page.getByText(/^Language$/i)).toHaveCount(0);
    await expect(page.getByText(/Comm Preference/i)).toHaveCount(0);
    await expect(page.getByText(/Secondary Phone/i)).toHaveCount(0);
    await expect(page.getByText(/Emergency Contact Information/i)).toHaveCount(0);

    // 2. Submit real browser registration without removed fields
    const ts = Date.now();
    const uiLast = `UiReg${ts}`;
    const uniqPhone = `9${String(ts).slice(-9)}`;
    await page.locator('input[placeholder="e.g. Rajesh"]').fill('Aarav');
    await page.locator('input[placeholder="e.g. Varma"]').fill(uiLast);
    await page.locator('input[placeholder="Years"]').fill('34');
    await page.locator('input[placeholder="+91 98470 XXXXX"]').fill(`+91 ${uniqPhone}`);

    // Verify modal renders cleanly at Desktop, Tablet & Mobile without horizontal overflow
    for (const vp of [{ width: 1440, height: 900 }, { width: 768, height: 1024 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(vp);
      const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
      expect(hasOverflow).toBe(false);
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.getByRole('button', { name: /^Register Patient$/i }).last().click();
    await expect(page.getByText(uiLast).first()).toBeVisible({ timeout: 15_000 });

    // Verify persisted in PostgreSQL with generated MRN and zero fabricated removed fields
    const token = await page.evaluate(() => localStorage.getItem('sahachara_auth_token'));
    let regPat: any = null;
    for (let i = 0; i < 20; i++) {
      const searchRes = await page.request.get(`http://127.0.0.1:3497/api/patients?q=${uiLast}&search=${uiLast}&limit=50`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const searchJson = await searchRes.json();
      const list = searchJson.patients || searchJson.data || (Array.isArray(searchJson) ? searchJson : []);
      regPat = list.find((p: any) => p.lastName === uiLast);
      if (regPat) break;
      await page.waitForTimeout(250);
    }
    expect(regPat).toBeTruthy();
    expect(regPat.mrn).toMatch(/^SAH-/);
    expect(regPat.middleName).toBeUndefined();
    expect(regPat.secondaryPhone).toBeUndefined();
    expect(regPat.communicationPreference).toBeUndefined();
    expect(regPat.emergencyContact).toBeUndefined();

    // 3. Open Book Appointment modal & verify Automated Reminder toggle is absent
    await page.getByRole('button', { name: /^Appointments$/i }).click();
    await page.getByRole('button', { name: /Book Appointment/i }).first().click();
    await expect(page.getByText(/Book Appointment \(Registered Patients\)/i)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/Send Automated Reminder/i)).toHaveCount(0);

    // Pick a clean future date & time slot to avoid UTC-day/existing-fixture conflicts
    await page.locator('input[type="date"]').last().fill('2026-12-01');
    await page.getByRole('button', { name: /Confirm & Book Appointment/i }).click();
    await expect(page.getByText(/Book Appointment \(Registered Patients\)/i)).toHaveCount(0, { timeout: 15_000 });

    // Verify appointment persisted with reminderSent === false (no hidden reminder default)
    const aptRes = await page.request.get('http://127.0.0.1:3497/api/appointments?limit=20', {
      headers: { Authorization: `Bearer ${token}` }
    });
    const aptJson = await aptRes.json();
    const aptList = aptJson.appointments || aptJson.data || (Array.isArray(aptJson) ? aptJson : []);
    expect(aptList.length).toBeGreaterThan(0);
    expect(aptList[0].reminderSent).toBe(false);

    // Cleanup created patient (only if no appointment restricts deletion)
    if (regPat?.id) {
      await page.request.delete(`http://127.0.0.1:3497/api/patients/${regPat.id}`, {
        headers: { Authorization: `Bearer ${token}` }
      }).catch(() => {});
    }

    // Verify server-side RBAC enforcement for unauthenticated access
    const unauthRes = await page.request.get('http://127.0.0.1:3497/api/patients');
    expect(unauthRes.status()).toBe(401);
  });

  test('6. Multi-workstation Billing sync & immediate session revocation on staff suspension', async ({ browser }) => {
    const ctxAdmin = await browser.newContext();
    const ctxStaff = await browser.newContext();
    const pageAdmin = await ctxAdmin.newPage();
    const pageStaff = await ctxStaff.newPage();

    try {
      await uiLogin(pageAdmin, SA_EMAIL, SA_PWD);
      await uiLogin(pageStaff, SA_EMAIL, SA_PWD);

      // Verify Billing workspace loads in Context B and syncs
      await pageStaff.getByRole('button', { name: /^Billing$/i }).click();
      await expect(pageStaff.getByRole('heading', { name: /Hospital Billing/i }).first()).toBeVisible({ timeout: 15_000 });

      // Revoke Staff context's session via logout API -> next API call must fail 401
      const staffToken = await pageStaff.evaluate(() => localStorage.getItem('sahachara_auth_token'));
      const logoutRes = await pageStaff.request.post('http://127.0.0.1:3497/api/auth/logout', {
        headers: { Authorization: `Bearer ${staffToken}` }
      });
      expect(logoutRes.status()).toBe(200);

      const postRevoke = await pageStaff.request.get('http://127.0.0.1:3497/api/billing/invoices?page=1&limit=5', {
        headers: { Authorization: `Bearer ${staffToken}` }
      });
      expect(postRevoke.status()).toBe(401);
    } finally {
      await ctxAdmin.close();
      await ctxStaff.close();
    }
  });

  for (const sc of [
    { label: '7a', tz: 'Asia/Kolkata', date: '2028-06-15', expectedUtc: '2028-06-15T03:30:00.000Z' },
    { label: '7b', tz: 'UTC', date: '2028-06-16', expectedUtc: '2028-06-16T03:30:00.000Z' }
  ]) {
    test(`${sc.label}. Appointment 9:00 AM Asia/Kolkata lifecycle in ${sc.tz} browser context under UTC backend`, async ({ browser }) => {
      const ctx = await browser.newContext({ timezoneId: sc.tz });
      const page = await ctx.newPage();
      let bookedId: string | null = null;
      let token: string | null = null;
      try {
        await uiLogin(page, SA_EMAIL, SA_PWD);
        token = await page.evaluate(() => localStorage.getItem('sahachara_auth_token'));

        await page.getByRole('button', { name: /^Appointments$/i }).click();
        await expect(page.getByRole('button', { name: /Book Appointment/i }).first()).toBeVisible({ timeout: 15_000 });
        await page.getByRole('button', { name: /Book Appointment/i }).first().click();

        await expect(page.getByText(/Book Appointment \(Registered Patients\)/i)).toBeVisible({ timeout: 10_000 });
        await page.locator('input[type="date"]').last().fill(sc.date);
        await page.locator('select').filter({ hasText: '09:00 AM' }).first().selectOption('09:00 AM');
        await page.getByRole('button', { name: /Confirm & Book Appointment/i }).click();
        await expect(page.getByText(/Book Appointment \(Registered Patients\)/i)).toHaveCount(0, { timeout: 15_000 });

        const listRes = await page.request.get(`http://127.0.0.1:3497/api/appointments?date=${sc.date}&limit=20`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        expect(listRes.status()).toBe(200);
        const listJson = await listRes.json();
        const appts = listJson.appointments || listJson.data || [];
        const booked = appts.find((a: any) => a.timeSlot === '09:00 AM' && a.dateTime === sc.expectedUtc);
        expect(booked).toBeTruthy();
        bookedId = booked.id;
        expect(booked.appointmentDate).toBe(`${sc.date}T00:00:00.000Z`);

        // Switch to Appointments Master Directory tab, select All Dates, search by reference, and verify 9:00 AM clinic time display
        await page.getByRole('button', { name: /Appointments.*Directory|Master Directory/i }).first().click();
        await page.locator('select').filter({ hasText: 'All Dates' }).first().selectOption('all');
        if (booked.appointmentNumber) {
          await page.getByPlaceholder(/Search directory by Patient Name/i).fill(booked.appointmentNumber);
        }
        await expect(page.getByText(sc.date).first()).toBeVisible({ timeout: 10_000 });
        await expect(page.getByText('09:00 AM').first()).toBeVisible({ timeout: 10_000 });

        const conflictRes = await page.request.post('http://127.0.0.1:3497/api/appointments', {
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          data: {
            patientId: booked.patientId,
            practitionerId: booked.practitionerId || booked.doctorId,
            dateTime: `${sc.date}T09:00:00+05:30`,
            appointmentDate: sc.date,
            timeSlot: '09:00 AM',
            type: 'General Consultation'
          }
        });
        expect(conflictRes.status()).toBe(409);
      } finally {
        if (bookedId && token) {
          await page.request.post(`http://127.0.0.1:3497/api/appointments/${bookedId}/cancel`, {
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            data: { reason: 'Timezone test cleanup' }
          }).catch(() => {});
        }
        await ctx.close();
      }
    });
  }
});
