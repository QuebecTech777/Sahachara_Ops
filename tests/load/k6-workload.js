import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend } from 'k6/metrics';

const BASE_URL = __ENV.K6_BASE_URL || 'http://127.0.0.1:3497';
const TOKENS_RAW = __ENV.K6_TOKENS || '';
const TARGET_VUS = Number(__ENV.K6_VUS || 25);
const STEADY_DURATION = __ENV.K6_DURATION || '5m';

const searchDuration = new Trend('patient_search_ms');
const dashboardDuration = new Trend('dashboard_ms');
const billingDuration = new Trend('billing_ms');
const syncDuration = new Trend('sync_versions_ms');
const apptDuration = new Trend('appointments_ms');

export const options = {
  scenarios: {
    steady_state: {
      executor: 'constant-vus',
      vus: TARGET_VUS,
      duration: STEADY_DURATION
    }
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    patient_search_ms: ['p(95)<300'],
    dashboard_ms: ['p(95)<800'],
    billing_ms: ['p(95)<700'],
    sync_versions_ms: ['p(95)<200'],
    appointments_ms: ['p(95)<300']
  }
};

export function setup() {
  const tokens = TOKENS_RAW.split(',').filter(Boolean);
  if (tokens.length === 0) {
    throw new Error('K6_TOKENS is required');
  }
  return { tokens };
}

export default function (data) {
  const token = data.tokens[(__VU - 1) % data.tokens.length];
  const headers = { Authorization: `Bearer ${token}` };

  const syncRes = http.get(`${BASE_URL}/api/sync/versions`, { headers });
  check(syncRes, { 'sync 200': (r) => r.status === 200 });
  syncDuration.add(syncRes.timings.duration);

  const patRes = http.get(`${BASE_URL}/api/patients?page=1&limit=50`, { headers });
  check(patRes, { 'patients 200': (r) => r.status === 200 });
  searchDuration.add(patRes.timings.duration);

  const dashRes = http.get(`${BASE_URL}/api/overview`, { headers });
  check(dashRes, { 'overview 200': (r) => r.status === 200 });
  dashboardDuration.add(dashRes.timings.duration);

  const billRes = http.get(`${BASE_URL}/api/billing/invoices?page=1&limit=50`, { headers });
  check(billRes, { 'billing 200': (r) => r.status === 200 });
  billingDuration.add(billRes.timings.duration);

  const apptRes = http.get(`${BASE_URL}/api/appointments?page=1&limit=50`, { headers });
  check(apptRes, { 'appointments 200': (r) => r.status === 200 });
  apptDuration.add(apptRes.timings.duration);

  // Representative authorized clinical/patient mutation every 20th iteration on VU 1
  if (__VU === 1 && __ITER % 20 === 0) {
    const uniq = `${Date.now()}${__ITER}`;
    const createRes = http.post(
      `${BASE_URL}/api/patients`,
      JSON.stringify({
        firstName: 'K6Steady',
        lastName: `Mut${uniq}`,
        age: 35,
        gender: 'Female',
        dateOfBirth: '1991-06-15',
        phone: `9${uniq.slice(-9)}`,
        address: 'Munnar',
        emergencyContact: { name: 'Kin', phone: '9000088888', relation: 'Spouse' }
      }),
      { headers: { ...headers, 'Content-Type': 'application/json' } }
    );
    check(createRes, { 'patient mutation 201': (r) => r.status === 201 });
    if (createRes.status === 201) {
      const created = JSON.parse(createRes.body);
      const id = created.data?.id || created.id;
      if (id) {
        http.del(`${BASE_URL}/api/patients/${id}`, null, { headers });
      }
    }
  }

  sleep(3);
}
