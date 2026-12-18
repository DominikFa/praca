import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import autocannon from 'autocannon';
import { Pool } from 'pg';

const API_URL = (process.env.API_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const RUN_ID = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
const PASSWORD = 'TestPassword2026!Secure';

const pool = process.env.DB_PASSWORD
  ? new Pool({
      host: process.env.DB_HOST || 'localhost',
      port: Number(process.env.DB_PORT) || 5432,
      user: process.env.DB_USER || 'postgres',
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME || 'postgres',
    })
  : (() => {
      if (!process.env.DATABASE_URL) {
        throw new Error('Set DB_PASSWORD (with DB_* variables) or DATABASE_URL before running load tests.');
      }
      return new Pool({ connectionString: process.env.DATABASE_URL });
    })();

const createdUserIds: number[] = [];
const createdEventIds: number[] = [];

type JsonRecord = Record<string, unknown>;

async function api(
  method: string,
  path: string,
  options: { token?: string; body?: unknown } = {}
): Promise<{ status: number; raw: string; data: unknown }> {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const raw = await res.text();
  let data: unknown = null;
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = raw;
    }
  }
  return { status: res.status, raw, data };
}

function asObj(value: unknown): JsonRecord {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value), 'Expected a JSON object');
  return value as JsonRecord;
}

function extractToken(data: unknown): string {
  const obj = asObj(data);
  const token = obj.token ?? obj.accessToken ?? obj.jwt;
  assert.equal(typeof token, 'string', `JWT token not found in response: ${JSON.stringify(obj)}`);
  return token as string;
}

function extractId(data: unknown, nestedKey?: string): number {
  const obj = asObj(data);
  const nested =
    nestedKey && obj[nestedKey] && typeof obj[nestedKey] === 'object'
      ? (obj[nestedKey] as JsonRecord).id
      : undefined;
  const candidate =
    obj.id ??
    nested ??
    (obj.event && typeof obj.event === 'object' ? (obj.event as JsonRecord).id : undefined) ??
    (obj.reservation && typeof obj.reservation === 'object'
      ? (obj.reservation as JsonRecord).id
      : undefined);
  assert.equal(typeof candidate, 'number', `Numeric id not found in response: ${JSON.stringify(obj)}`);
  return candidate as number;
}

function extractList(data: unknown, key: string): JsonRecord[] {
  if (Array.isArray(data)) return data as JsonRecord[];
  const obj = asObj(data);
  const list = obj[key] ?? obj.data;
  assert.ok(Array.isArray(list), `Array not found in response: ${JSON.stringify(obj)}`);
  return list as JsonRecord[];
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return NaN;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

async function runAutocannon(
  options: autocannon.Options
): Promise<{ result: autocannon.Result; exactP95: number | null }> {
  const samples: number[] = [];

  const result = await new Promise<autocannon.Result>((resolve, reject) => {
    const instance = autocannon(options, (err, res) => {
      if (err) reject(err);
      else resolve(res);
    });
    const emitter = instance as unknown as {
      on: (event: string, listener: (...args: unknown[]) => void) => unknown;
    };
    emitter.on('response', (_client, _statusCode, _resBytes, responseTime) => {
      if (typeof responseTime === 'number' && Number.isFinite(responseTime)) {
        samples.push(responseTime);
      }
    });
  });

  if (samples.length === 0) {
    return { result, exactP95: null };
  }
  samples.sort((a, b) => a - b);
  return { result, exactP95: percentile(samples, 95) };
}

async function createAccount(label: string, role: 'USER' | 'ORGANIZER') {
  const name = `Load_${label}_${RUN_ID}`;
  const login = `load.${label.toLowerCase()}.${RUN_ID}@example.test`;
  const reg = await api('POST', '/api/users/register', {
    body: { name, login, password: PASSWORD },
  });
  assert.equal(reg.status, 201, `register(${label}) returned ${reg.status}: ${reg.raw}`);
  let token = extractToken(reg.data);

  const dbUser = await pool.query<{ id: number }>('SELECT id FROM "user" WHERE login = $1', [login]);
  assert.equal(dbUser.rowCount, 1);
  const id = dbUser.rows[0].id;
  createdUserIds.push(id);

  if (role === 'ORGANIZER') {
    await pool.query('UPDATE "user" SET role = $1 WHERE id = $2', ['ORGANIZER', id]);
    const loginRes = await api('POST', '/api/users/login', {
      body: { login, password: PASSWORD },
    });
    assert.equal(loginRes.status, 200, `login(${label}) returned ${loginRes.status}: ${loginRes.raw}`);
    token = extractToken(loginRes.data);
  }

  return { id, token };
}

async function prepareFixtures() {
  const org = await createAccount('Org', 'ORGANIZER');
  const buyer = await createAccount('Buyer', 'USER');

  const start = new Date(Date.now() + 3600_000).toISOString();
  const end = new Date(Date.now() + 5 * 3600_000).toISOString();
  const evRes = await api('POST', '/api/events', {
    token: org.token,
    body: { name: `LoadEvent_${RUN_ID}`, description: 'Load test event', start, end, slots: 100, price: 20 },
  });
  assert.equal(evRes.status, 201, `createEvent returned ${evRes.status}: ${evRes.raw}`);
  const eventId = extractId(evRes.data, 'event');
  createdEventIds.push(eventId);

  const resCreate = await api('POST', '/api/reservations', {
    token: buyer.token,
    body: { eventId, quantity: 1 },
  });
  assert.equal(resCreate.status, 201, `createReservation returned ${resCreate.status}: ${resCreate.raw}`);
  const reservationId = extractId(resCreate.data, 'reservation');

  const resConfirm = await api('POST', `/api/reservations/${reservationId}/confirm`, {
    token: buyer.token,
  });
  assert.equal(resConfirm.status, 200, `confirmReservation returned ${resConfirm.status}: ${resConfirm.raw}`);

  const myTickets = await api('GET', '/api/tickets/my', { token: buyer.token });
  assert.equal(myTickets.status, 200, `getMyTickets returned ${myTickets.status}: ${myTickets.raw}`);
  const list = extractList(myTickets.data, 'tickets');
  const ticket = list.find((t) => Number(t.reservation_id ?? t.reservationId) === reservationId);
  assert.ok(ticket && typeof ticket.qrToken === 'string', 'qrToken not found for load-test ticket');

  return {
    userToken: buyer.token,
    scannerToken: org.token,
    qrToken: ticket.qrToken as string,
    eventId,
  };
}

async function cleanup() {
  try {
    if (createdEventIds.length > 0) {
      await pool.query(
        'DELETE FROM "verification_logs" WHERE ticket_id IN (SELECT id FROM "ticket" WHERE event_id = ANY($1::int[]))',
        [createdEventIds]
      );
      await pool.query('DELETE FROM "ticket" WHERE event_id = ANY($1::int[])', [createdEventIds]);
      await pool.query('DELETE FROM "reservation" WHERE event_id = ANY($1::int[])', [createdEventIds]);
      await pool.query('DELETE FROM "verification_permission" WHERE event_id = ANY($1::int[])', [
        createdEventIds,
      ]);
      await pool.query('DELETE FROM "event" WHERE id = ANY($1::int[])', [createdEventIds]);
    }
    if (createdUserIds.length > 0) {
      await pool.query('DELETE FROM "verification_logs" WHERE scanning_user_id = ANY($1::int[])', [
        createdUserIds,
      ]);
      await pool.query('DELETE FROM "verification_permission" WHERE user_id = ANY($1::int[])', [
        createdUserIds,
      ]);
      await pool.query('DELETE FROM "user" WHERE id = ANY($1::int[])', [createdUserIds]);
    }
  } finally {
    await pool.end();
  }
}

interface Scenario {
  name: string;
  amount: number;
  connections: number;
  maxP95Ms: number;
  note?: string;
  options: autocannon.Options;
}

async function main() {
  try {
    const { userToken, scannerToken, qrToken, eventId } = await prepareFixtures();

    const eventCountRow = await pool.query<{ c: string }>('SELECT COUNT(*)::text AS c FROM "event"');
    console.log(`Environment note: ${eventCountRow.rows[0].c} event(s) in DB, 1 ticket in test user's wallet.`);

    const scenarios: Scenario[] = [
      {
        name: 'WN-02: GET /api/events',
        amount: 1000,
        connections: 30,
        maxP95Ms: 500,
        options: {
          url: `${API_URL}/api/events`,
          method: 'GET',
          amount: 1000,
          connections: 30,
        },
      },
      {
        name: 'WN-02: GET /api/tickets/my',
        amount: 1000,
        connections: 30,
        maxP95Ms: 500,
        options: {
          url: `${API_URL}/api/tickets/my`,
          method: 'GET',
          amount: 1000,
          connections: 30,
          headers: { Authorization: `Bearer ${userToken}` },
        },
      },
      {
        name: 'WN-01: POST /api/tickets/verify',
        amount: 500,
        connections: 30,
        maxP95Ms: 300,
        note: 'Single-ticket worst-case row-lock contention (1 VALID + 499 ALREADY_USED, all HTTP 200).',
        options: {
          url: `${API_URL}/api/tickets/verify`,
          method: 'POST',
          amount: 500,
          connections: 30,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${scannerToken}`,
          },
          body: JSON.stringify({ qrToken, eventId }),
        },
      },
    ];

    for (const sc of scenarios) {
      console.log(`\n> ${sc.name} (amount=${sc.amount}, connections=${sc.connections})`);
      if (sc.note) console.log(`  Note: ${sc.note}`);

      const { result, exactP95 } = await runAutocannon(sc.options);
      const { p50, p97_5, p99 } = result.latency;
      const effectiveP95 = exactP95 ?? p97_5;
      const p95Label = exactP95 !== null ? `p95=${exactP95.toFixed(1)} ms` : `p95<=${p97_5} ms (from p97.5)`;

      const totalAttempts = result.requests.total + result.errors;
      const errorRate =
        totalAttempts > 0 ? ((result.errors + result.non2xx) / totalAttempts) * 100 : 0;
      const statusStats = (result as { statusCodeStats?: unknown }).statusCodeStats ?? {};

      console.log(
        `  p50=${p50} ms | ${p95Label} | p97.5=${p97_5} ms | p99=${p99} ms | errors=${result.errors} | non2xx=${result.non2xx} | errorRate=${errorRate.toFixed(2)}% | status=${JSON.stringify(statusStats)}`
      );

      assert.equal(result.errors, 0, `${sc.name}: connection/timeout errors detected`);
      assert.equal(result.non2xx, 0, `${sc.name}: non-2xx HTTP responses detected`);
      assert.ok(
        effectiveP95 <= sc.maxP95Ms,
        `${sc.name}: ${p95Label} exceeds threshold p95 <= ${sc.maxP95Ms} ms`
      );
    }

    console.log('\nAll load tests satisfy WN-01 and WN-02.');
  } finally {
    await cleanup();
  }
}

main().catch((err) => {
  console.error('\nLOAD TEST FAILURE:', err);
  process.exitCode = 1;
});