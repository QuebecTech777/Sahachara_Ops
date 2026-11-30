import { describe, it, expect } from 'vitest';
import {
  CLINIC_TIMEZONE,
  parseClinicDateTime,
  getClinicDayBounds
} from '../../server/prismaService.ts';

describe('Appointment Clinic Timezone (Asia/Kolkata) Lifecycle Unit Tests', () => {
  it('interprets naive 09:00 AM ISO strings as Asia/Kolkata (+05:30) regardless of UTC server runtime', () => {
    expect(CLINIC_TIMEZONE).toBe('Asia/Kolkata');

    const fromNaive = parseClinicDateTime('2026-12-01T09:00:00');
    const fromExplicit = parseClinicDateTime('2026-12-01T09:00:00+05:30');

    expect(fromNaive.toISOString()).toBe('2026-12-01T03:30:00.000Z');
    expect(fromExplicit.toISOString()).toBe('2026-12-01T03:30:00.000Z');
  });

  it('computes exact Asia/Kolkata day boundaries in UTC for daily filtering, conflicts, and early-morning IST slots', () => {
    const boundsFromDateStr = getClinicDayBounds('2026-12-01');
    expect(boundsFromDateStr.clinicDateStr).toBe('2026-12-01');
    expect(boundsFromDateStr.clinicDateRecord.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(boundsFromDateStr.startOfDay.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(boundsFromDateStr.endOfDay.toISOString()).toBe('2026-12-01T18:29:59.999Z');

    // 01:00 AM IST on 2026-12-01 is 2026-11-30T19:30:00.000Z, which must still map to 2026-12-01 clinic day
    const earlyMorningBounds = getClinicDayBounds('2026-12-01T01:00:00+05:30');
    expect(earlyMorningBounds.clinicDateStr).toBe('2026-12-01');
    expect(earlyMorningBounds.startOfDay.toISOString()).toBe('2026-11-30T18:30:00.000Z');
  });
});
