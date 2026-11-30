import { describe, it, expect } from 'vitest';
import {
  generateSessionToken,
  verifySessionToken,
  CLINICAL_PERMISSIONS
} from '../../server/rbacMiddleware.ts';
import { sanitizeMetadata } from '../../server/telemetry/sanitizer.ts';
import { assertIsolatedTestDatabase } from '../../scripts/lib/test-env-guard.ts';

describe('RBAC, Session Token & Isolation Qualification Unit Tests', () => {
  it('enforces Doctor vs Vaidya clinical discipline separation in CLINICAL_PERMISSIONS', () => {
    expect(CLINICAL_PERMISSIONS.RX_CREATE).toContain('DOCTOR');
    expect(CLINICAL_PERMISSIONS.PANCHAKARMA_MANAGE).not.toContain('DOCTOR');
    expect(CLINICAL_PERMISSIONS.PANCHAKARMA_MANAGE).toContain('VAIDYA');
    expect(CLINICAL_PERMISSIONS.TRIAGE_MANAGE).not.toContain('VAIDYA');
  });

  it('restricts refund approval exclusively to SUPER_ADMIN', () => {
    expect(CLINICAL_PERMISSIONS.REFUND_APPROVE).toEqual(['SUPER_ADMIN']);
    expect(CLINICAL_PERMISSIONS.REFUND_REQUEST).toContain('ACCOUNTANT');
    expect(CLINICAL_PERMISSIONS.REFUND_REQUEST).not.toContain('RECEPTIONIST');
  });

  it('signs and verifies jti-backed HMAC session tokens and rejects tampered tokens', () => {
    const token = generateSessionToken({
      userId: 'usr-unit-1',
      email: 'unit@sahachara.com',
      role: 'DOCTOR',
      name: 'Dr. Unit',
      jti: 'jti-unit-123'
    });
    const decoded = verifySessionToken(token);
    expect(decoded.valid).toBe(true);
    expect(decoded.payload?.userId).toBe('usr-unit-1');
    expect(decoded.payload?.jti).toBe('jti-unit-123');
    expect(verifySessionToken(token + 'x').valid).toBe(false);
  });

  it('redacts sensitive credentials and clinical tokens in telemetry sanitizer', () => {
    const out = sanitizeMetadata({
      authorization: 'Bearer secret-jwt',
      password: 'Password123!',
      activationPin: '998877',
      domain: 'patients'
    }) as Record<string, unknown>;
    expect(out.authorization).not.toBe('Bearer secret-jwt');
    expect(out.password).not.toBe('Password123!');
    expect(out.activationPin).not.toBe('998877');
    expect(out.domain).toBe('patients');
  });

  it('fails closed when test isolation guard receives non-local or Supabase URL', () => {
    expect(() => assertIsolatedTestDatabase('postgresql://postgres:pw@db.xyz.supabase.co:5432/postgres')).toThrow();
    expect(() => assertIsolatedTestDatabase('postgresql://highflyer@localhost:5432/prod_db')).toThrow();
    expect(assertIsolatedTestDatabase('postgresql://highflyer@localhost:5432/sahachara_ops_test_db')).toContain(
      'sahachara_ops_test_db'
    );
  });
});
