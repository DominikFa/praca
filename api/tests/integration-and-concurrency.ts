import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Pool } from 'pg';

const API_URL = (process.env.API_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const QR_SECRET = process.env.QR_SECRET;
const SKIP_SLOW_WORKER_TEST = process.env.SKIP_SLOW_WORKER_TEST === '1';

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
        throw new Error('Set DB_PASSWORD (with DB_* variables) or DATABASE_URL before running tests.');
      }
      return new Pool({ connectionString: process.env.DATABASE_URL });
    })();

const RUN_ID = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
const PASSWORD = 'TestPassword2026!Secure'; // >= 15 characters (PU-01)
const UNAUTH_MESSAGE =
  'You are not authorized to scan this ticket for this event at this time';

const createdUserIds: number[] = [];
const createdEventIds: number[] = [];

type JsonRecord = Record<string, unknown>;

async function api(
  method: string,
  path: string,
  options: { token?: string; body?: unknown } = {}
): Promise<{ status: number; raw: string; data: unknown }> {
  const headers: Record<string, string> = {};
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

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
    (obj.reservation && typeof obj.reservation === 'object'
      ? (obj.reservation as JsonRecord).id
      : undefined) ??
    (obj.event && typeof obj.event === 'object'
      ? (obj.event as JsonRecord).id
      : undefined) ??
    (obj.user && typeof obj.user === 'object'
      ? (obj.user as JsonRecord).id
      : undefined);

  assert.equal(typeof candidate, 'number', `Numeric id not found in response: ${JSON.stringify(obj)}`);
  return candidate as number;
}

function extractList(data: unknown, key?: string): JsonRecord[] {
  if (Array.isArray(data)) return data as JsonRecord[];
  const obj = asObj(data);
  const maybe =
    (key && obj[key]) ??
    obj.tickets ??
    obj.events ??
    obj.reservations ??
    obj.logs ??
    obj.users ??
    obj.data;
  assert.ok(Array.isArray(maybe), `Array not found in response: ${JSON.stringify(obj)}`);
  return maybe as JsonRecord[];
}

function buildJwt(payload: JsonRecord, alg: 'HS256' | 'none', secret?: string): string {
  const headerB64 = Buffer.from(JSON.stringify({ alg, typ: 'JWT' })).toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  if (alg === 'none') {
    return `${headerB64}.${payloadB64}.`;
  }
  const sig = crypto
    .createHmac('sha256', secret ?? '')
    .update(`${headerB64}.${payloadB64}`)
    .digest('base64url');
  return `${headerB64}.${payloadB64}.${sig}`;
}

interface TestUser {
  id: number;
  name: string;
  login: string;
  token: string;
}

interface TestEvent {
  id: number;
  name: string;
}

interface IssuedTicket {
  ticketId: number;
  reservationId: number;
  qrToken: string;
}

async function registerUser(
  label: string,
  role: 'USER' | 'ORGANIZER' = 'USER',
  password = PASSWORD
): Promise<TestUser> {
  const name = `Test_${label}_${RUN_ID}`;
  const login = `${label.toLowerCase()}.${RUN_ID}@example.test`;
  const res = await api('POST', '/api/users/register', {
    body: { name, login, password },
  });
  assert.equal(res.status, 201, `register(${label}) returned ${res.status}: ${res.raw}`);
  let token = extractToken(res.data);

  const dbUser = await pool.query<{ id: number }>(
    'SELECT id FROM "user" WHERE login = $1',
    [login]
  );
  assert.equal(dbUser.rowCount, 1, `User ${login} not found in database`);
  const id = dbUser.rows[0].id;
  createdUserIds.push(id);

  if (role === 'ORGANIZER') {
    await pool.query('UPDATE "user" SET role = $1 WHERE id = $2', ['ORGANIZER', id]);
    const loginRes = await api('POST', '/api/users/login', {
      body: { login, password },
    });
    assert.equal(loginRes.status, 200, `Organizer re-login returned ${loginRes.status}`);
    token = extractToken(loginRes.data);
  }

  return { id, name, login, token };
}

async function createEvent(
  organizerToken: string,
  label: string,
  slots = 50,
  hoursFromNowStart = 1,
  hoursFromNowEnd = 5,
  price = 25.5
): Promise<TestEvent> {
  const name = `${label}_${RUN_ID}`;
  const start = new Date(Date.now() + hoursFromNowStart * 3600_000).toISOString();
  const end = new Date(Date.now() + hoursFromNowEnd * 3600_000).toISOString();
  const res = await api('POST', '/api/events', {
    token: organizerToken,
    body: { name, description: 'Automated test event', start, end, slots, price },
  });
  assert.equal(res.status, 201, `createEvent(${label}) returned ${res.status}: ${res.raw}`);
  const id = extractId(res.data, 'event');
  createdEventIds.push(id);
  return { id, name };
}

async function grantVerifier(
  organizerToken: string,
  eventId: number,
  userId: number,
  startOffsetHours: number,
  endOffsetHours: number
): Promise<void> {
  const start = new Date(Date.now() + startOffsetHours * 3600_000).toISOString();
  const end = new Date(Date.now() + endOffsetHours * 3600_000).toISOString();
  const res = await api('POST', `/api/events/${eventId}/verifiers`, {
    token: organizerToken,
    body: { userId, start, end },
  });
  assert.equal(res.status, 201, `grantVerifier returned ${res.status}: ${res.raw}`);
}

async function buyTickets(
  userToken: string,
  eventId: number,
  quantity: number
): Promise<IssuedTicket[]> {
  const createRes = await api('POST', '/api/reservations', {
    token: userToken,
    body: { eventId, quantity },
  });
  assert.equal(createRes.status, 201, `createReservation returned ${createRes.status}: ${createRes.raw}`);
  const reservationId = extractId(createRes.data, 'reservation');

  const confirmRes = await api('POST', `/api/reservations/${reservationId}/confirm`, {
    token: userToken,
  });
  assert.equal(confirmRes.status, 200, `confirmReservation returned ${confirmRes.status}: ${confirmRes.raw}`);

  const myRes = await api('GET', '/api/tickets/my', { token: userToken });
  assert.equal(myRes.status, 200, `getMyTickets returned ${myRes.status}: ${myRes.raw}`);

  const list = extractList(myRes.data, 'tickets');
  const matching = list.filter((t) => Number(t.reservation_id ?? t.reservationId) === reservationId);
  assert.equal(matching.length, quantity, `Expected ${quantity} tickets for reservation ${reservationId}`);

  return matching.map((t) => {
    const ticketId = Number(t.id);
    const qrToken = String(t.qrToken ?? '');
    assert.ok(qrToken.length > 10, `Missing qrToken for ticket ${ticketId}`);
    return { ticketId, reservationId, qrToken };
  });
}

async function getTicketDbState(ticketId: number): Promise<{ status: string; latestLog: string | null }> {
  const t = await pool.query<{ status: string }>('SELECT status FROM "ticket" WHERE id = $1', [ticketId]);
  assert.equal(t.rowCount, 1, `Ticket ${ticketId} does not exist in database`);
  const l = await pool.query<{ result: string }>(
    'SELECT result FROM "verification_logs" WHERE ticket_id = $1 ORDER BY scanned_at DESC, id DESC LIMIT 1',
    [ticketId]
  );
  return { status: t.rows[0].status, latestLog: l.rows[0]?.result ?? null };
}

function assertMaskedLogin(masked: string, realLogin: string, context: string) {
  assert.ok(masked.length > 0 && masked !== realLogin, `${context}: login must be masked`);
  assert.ok(
    masked.toLowerCase().startsWith(realLogin.slice(0, 3).toLowerCase()),
    `${context}: expected first 3 characters preserved, got: ${masked}`
  );
  const localPart = realLogin.slice(0, realLogin.indexOf('@'));
  assert.ok(
    !masked.includes(localPart),
    `${context}: full local part of email leaked: ${masked}`
  );
}

async function runSection(name: string, fn: () => Promise<void>) {
  process.stdout.write(`> ${name}... `);
  await fn();
  console.log('PASS');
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

async function main() {
  try {
    // ------------------------------------------------------------------
    // 0. Seed base accounts and events
    // ------------------------------------------------------------------
    const orgA = await registerUser('OrgA', 'ORGANIZER');
    const orgB = await registerUser('OrgB', 'ORGANIZER');
    const buyer = await registerUser('Buyer', 'USER');
    const otherUser = await registerUser('Other', 'USER');
    const verifierBoth = await registerUser('VerBoth', 'USER');   // active on A and B
    const verifierOnlyA = await registerUser('VerOnlyA', 'USER'); // active on A, none on B
    const verifierExpB = await registerUser('VerExpB', 'USER');   // active on A, expired on B
    const verifierFutB = await registerUser('VerFutB', 'USER');   // active on A, future on B
    const verifierOnlyB = await registerUser('VerOnlyB', 'USER'); // none on A, active on B
    const verifierNone = await registerUser('VerNone', 'USER');   // no permissions

    const usersById = new Map<number, TestUser>(
      [orgA, orgB, buyer, otherUser, verifierBoth, verifierOnlyA, verifierExpB, verifierFutB, verifierOnlyB, verifierNone].map(
        (u) => [u.id, u]
      )
    );

    const eventA = await createEvent(orgA.token, 'EventA', 50);
    const eventA2 = await createEvent(orgA.token, 'EventA2', 50);
    const eventB = await createEvent(orgB.token, 'EventB', 50);

    await grantVerifier(orgA.token, eventA.id, verifierBoth.id, -1, 2);
    await grantVerifier(orgB.token, eventB.id, verifierBoth.id, -1, 2);
    await grantVerifier(orgA.token, eventA.id, verifierOnlyA.id, -1, 2);
    await grantVerifier(orgA.token, eventA.id, verifierExpB.id, -1, 2);
    await grantVerifier(orgB.token, eventB.id, verifierExpB.id, -4, -1); // expired
    await grantVerifier(orgA.token, eventA.id, verifierFutB.id, -1, 2);
    await grantVerifier(orgB.token, eventB.id, verifierFutB.id, 1, 4);   // future
    await grantVerifier(orgB.token, eventB.id, verifierOnlyB.id, -1, 2);

    const [ticketA2] = await buyTickets(buyer.token, eventA2.id, 1);
    const [ticketB] = await buyTickets(buyer.token, eventB.id, 1);
    const [ticketBForUsed] = await buyTickets(buyer.token, eventB.id, 1);
    const [ticketBForInv] = await buyTickets(buyer.token, eventB.id, 1);

    // ------------------------------------------------------------------
    // 1. WN-10: minimal user schema (5 columns) & email masking
    // ------------------------------------------------------------------
    await runSection('WN-10: 5 columns in "user" + email masking in /api/users/search', async () => {
      const cols = await pool.query<{ column_name: string }>(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'user'
         ORDER BY column_name`
      );
      const colNames = cols.rows.map((r) => r.column_name);
      assert.deepEqual(colNames, ['id', 'login', 'name', 'password_hash', 'role']);

      const searchRes = await api('GET', `/api/users/search?name=${encodeURIComponent(`Buyer_${RUN_ID}`)}`, {
        token: orgA.token,
      });
      assert.equal(searchRes.status, 200);
      const results = extractList(searchRes.data, 'users');
      const match = results.find((u) => Number(u.id) === buyer.id);
      assert.ok(match, 'Search should return the Buyer user');
      assertMaskedLogin(String(match.maskedLogin ?? ''), buyer.login, 'GET /api/users/search');

      // Query shorter than 2 characters should be rejected (PU-10 / PU-15)
      const shortRes = await api('GET', '/api/users/search?name=a', { token: orgA.token });
      assert.equal(shortRes.status, 400);
    });

    // ------------------------------------------------------------------
    // 2. WN-06: bcrypt hashes with unique per-user salts + auth basics
    // ------------------------------------------------------------------
    await runSection('WN-06 & PU-01/02/03: bcrypt salts, password policy, generic login error, profile edit', async () => {
      const rows = await pool.query<{ login: string; password_hash: string }>(
        'SELECT login, password_hash FROM "user" WHERE id = ANY($1::int[])',
        [[buyer.id, otherUser.id]]
      );
      assert.equal(rows.rowCount, 2);
      for (const r of rows.rows) {
        assert.notEqual(r.password_hash, PASSWORD);
        assert.match(r.password_hash, /^\$2[aby]\$\d{2}\$.{53}$/);
      }
      assert.notEqual(
        rows.rows[0].password_hash,
        rows.rows[1].password_hash,
        'Identical passwords must produce different bcrypt hashes (unique salt)'
      );

      // PU-01: password shorter than 15 chars rejected
      const shortPwdRes = await api('POST', '/api/users/register', {
        body: { name: 'ShortPwd', login: `short.${RUN_ID}@example.test`, password: 'TooShortPassword' }, // wait: 16 chars
      });
      assert.equal(shortPwdRes.status, 201, '16-char password should be accepted');
      const shortDb = await pool.query<{ id: number }>('SELECT id FROM "user" WHERE login = $1', [
        `short.${RUN_ID}@example.test`,
      ]);
      if (shortDb.rowCount === 1) createdUserIds.push(shortDb.rows[0].id);

      const tooShortRes = await api('POST', '/api/users/register', {
        body: { name: 'TooShort', login: `tooshort.${RUN_ID}@example.test`, password: '14chars_only!!' },
      });
      assert.equal(tooShortRes.status, 400, '14-char password must be rejected');

      // PU-02: identical generic error for wrong password vs non-existent user
      const wrongPass = await api('POST', '/api/users/login', {
        body: { login: buyer.login, password: 'WrongPassword12345!' },
      });
      const unknownUser = await api('POST', '/api/users/login', {
        body: { login: `nobody.${RUN_ID}@example.test`, password: 'WrongPassword12345!' },
      });
      assert.equal(wrongPass.status, 401);
      assert.equal(unknownUser.status, 401);
      const wrongMsg = String(asObj(wrongPass.data).message ?? asObj(wrongPass.data).error ?? '');
      const unknownMsg = String(asObj(unknownUser.data).message ?? asObj(unknownUser.data).error ?? '');
      assert.equal(wrongMsg, unknownMsg, 'Login errors must not reveal whether an account exists');

      // PU-03: profile read & update on otherUser (leaves buyer.name untouched for leak checks)
      const updatedName = `Updated_Other_${RUN_ID}`;
      const patchMe = await api('PATCH', '/api/users/me', {
        token: otherUser.token,
        body: { name: updatedName },
      });
      assert.equal(patchMe.status, 200);
      const getMe = await api('GET', '/api/users/me', { token: otherUser.token });
      assert.equal(getMe.status, 200);
      const meObj = asObj(getMe.data);
      const meName = meObj.name ?? (meObj.user && typeof meObj.user === 'object' ? (meObj.user as JsonRecord).name : undefined);
      assert.equal(meName, updatedName);
    });

    // ------------------------------------------------------------------
    // 3. WN-06: 401 & 403 across all 26 protected endpoints (Tables 2.1, 2.4-2.8)
    // ------------------------------------------------------------------
    await runSection('WN-06: 401/403 access control matrix (Tables 2.1 & 2.4-2.8)', async () => {
      // Public endpoints return 200 without auth
      const pubList = await api('GET', `/api/events?upcoming=true&search=${encodeURIComponent(eventA.name)}`);
      assert.equal(pubList.status, 200);
      const pubOne = await api('GET', `/api/events/${eventA.id}`);
      assert.equal(pubOne.status, 200);

      const nowIso = new Date().toISOString();
      const laterIso = new Date(Date.now() + 3600_000).toISOString();

      const protectedEndpoints: Array<[string, string, unknown?]> = [
        // Table 2.4
        ['GET', '/api/users/me'],
        ['PATCH', '/api/users/me', { name: 'NoAuth' }],
        ['GET', '/api/users/search?name=Te'],
        // Table 2.5
        ['GET', '/api/events/my'],
        ['POST', '/api/events', { name: 'X', start: nowIso, end: laterIso, slots: 1, price: 0 }],
        ['PATCH', `/api/events/${eventA.id}`, { name: 'X' }],
        ['DELETE', `/api/events/${eventA.id}`],
        ['GET', `/api/events/${eventA.id}/verifiers`],
        ['POST', `/api/events/${eventA.id}/verifiers`, { userId: otherUser.id, start: nowIso, end: laterIso }],
        ['PATCH', `/api/events/${eventA.id}/verifiers/${verifierOnlyA.id}`, { start: nowIso, end: laterIso }],
        ['DELETE', `/api/events/${eventA.id}/verifiers/${verifierOnlyA.id}`],
        ['GET', `/api/events/${eventA.id}/reservations`],
        // Table 2.6
        ['POST', '/api/reservations', { eventId: eventA.id, quantity: 1 }],
        ['GET', '/api/reservations/my'],
        ['GET', `/api/reservations/${ticketB.reservationId}`],
        ['POST', `/api/reservations/${ticketB.reservationId}/confirm`],
        ['POST', `/api/reservations/${ticketB.reservationId}/cancel`],
        // Table 2.7
        ['GET', '/api/tickets/my'],
        ['GET', '/api/tickets/scanner/events'],
        ['POST', '/api/tickets/verify', { qrToken: ticketB.qrToken, eventId: eventB.id }],
        ['GET', `/api/tickets/${ticketB.ticketId}`],
        ['POST', `/api/tickets/${ticketB.ticketId}/transfer`, { recipientUserId: otherUser.id }],
        ['PATCH', `/api/tickets/${ticketB.ticketId}/invalidate`],
        // Table 2.8
        ['GET', '/api/analytics/overview'],
        ['GET', `/api/analytics/events/${eventA.id}`],
        ['GET', `/api/analytics/events/${eventA.id}/logs`],
      ];

      const forgedAuth = buildJwt({ userId: buyer.id, id: buyer.id, role: 'ORGANIZER' }, 'HS256', 'wrong-secret');
      const noneAlgAuth = buildJwt({ userId: buyer.id, id: buyer.id, role: 'ORGANIZER' }, 'none');

      for (const [method, path, body] of protectedEndpoints) {
        const noTok = await api(method, path, { body });
        assert.equal(noTok.status, 401, `${method} ${path} (no token) expected 401, got ${noTok.status}`);

        const badTok = await api(method, path, { token: forgedAuth, body });
        assert.equal(badTok.status, 401, `${method} ${path} (bad signature) expected 401, got ${badTok.status}`);

        const noneTok = await api(method, path, { token: noneAlgAuth, body });
        assert.equal(noneTok.status, 401, `${method} ${path} (alg:none) expected 401, got ${noneTok.status}`);
      }

      // USER -> ORGANIZER-only endpoints (403)
      const orgOnlyCalls: Array<[string, string, unknown?]> = [
        ['GET', '/api/events/my'],
        ['POST', '/api/events', { name: 'Bad', description: '', start: nowIso, end: laterIso, slots: 10, price: 10 }],
        ['PATCH', `/api/events/${eventA.id}`, { name: 'Hacked' }],
        ['DELETE', `/api/events/${eventA.id}`],
        ['GET', `/api/events/${eventA.id}/verifiers`],
        ['POST', `/api/events/${eventA.id}/verifiers`, { userId: otherUser.id, start: nowIso, end: laterIso }],
        ['PATCH', `/api/events/${eventA.id}/verifiers/${verifierOnlyA.id}`, { start: nowIso, end: laterIso }],
        ['DELETE', `/api/events/${eventA.id}/verifiers/${verifierOnlyA.id}`],
        ['GET', `/api/events/${eventA.id}/reservations`],
        ['PATCH', `/api/tickets/${ticketB.ticketId}/invalidate`],
        ['GET', '/api/analytics/overview'],
        ['GET', `/api/analytics/events/${eventA.id}`],
        ['GET', `/api/analytics/events/${eventA.id}/logs`],
      ];
      for (const [method, path, body] of orgOnlyCalls) {
        const res = await api(method, path, { token: buyer.token, body });
        assert.equal(res.status, 403, `USER ${method} ${path} expected 403, got ${res.status}`);
      }

      // ORGANIZER -> USER-only endpoints per Tables 2.1, 2.6, 2.7 (403)
      const userOnlyCalls: Array<[string, string, unknown?]> = [
        ['POST', '/api/reservations', { eventId: eventA.id, quantity: 1 }],
        ['GET', '/api/reservations/my'],
        ['GET', '/api/tickets/my'],
        ['POST', `/api/reservations/${ticketB.reservationId}/confirm`],
        ['POST', `/api/reservations/${ticketB.reservationId}/cancel`],
      ];
      for (const [method, path, body] of userOnlyCalls) {
        const res = await api(method, path, { token: orgB.token, body });
        assert.equal(res.status, 403, `ORGANIZER ${method} ${path} expected 403, got ${res.status}`);
      }

      // Cross-user and cross-organizer resource isolation (403)
      const crossCalls: Array<[string, string, string, unknown?]> = [
        ['GET', `/api/reservations/${ticketB.reservationId}`, otherUser.token],
        ['GET', `/api/reservations/${ticketB.reservationId}`, orgA.token],
        ['POST', `/api/reservations/${ticketB.reservationId}/confirm`, otherUser.token],
        ['POST', `/api/reservations/${ticketB.reservationId}/cancel`, otherUser.token],
        ['GET', `/api/tickets/${ticketB.ticketId}`, otherUser.token],
        ['GET', `/api/tickets/${ticketB.ticketId}`, orgA.token],
        ['POST', `/api/tickets/${ticketB.ticketId}/transfer`, otherUser.token, { recipientUserId: verifierNone.id }],
        ['POST', `/api/tickets/${ticketB.ticketId}/transfer`, orgB.token, { recipientUserId: verifierNone.id }],
        ['PATCH', `/api/events/${eventA.id}`, orgB.token, { name: 'CrossOrg' }],
        ['DELETE', `/api/events/${eventA.id}`, orgB.token],
        ['GET', `/api/events/${eventA.id}/verifiers`, orgB.token],
        ['POST', `/api/events/${eventA.id}/verifiers`, orgB.token, { userId: otherUser.id, start: nowIso, end: laterIso }],
        ['PATCH', `/api/events/${eventA.id}/verifiers/${verifierOnlyA.id}`, orgB.token, { start: nowIso, end: laterIso }],
        ['DELETE', `/api/events/${eventA.id}/verifiers/${verifierOnlyA.id}`, orgB.token],
        ['GET', `/api/events/${eventA.id}/reservations`, orgB.token],
        ['GET', `/api/analytics/events/${eventA.id}`, orgB.token],
        ['GET', `/api/analytics/events/${eventA.id}/logs`, orgB.token],
        ['PATCH', `/api/tickets/${ticketB.ticketId}/invalidate`, orgA.token],
      ];
      for (const [method, path, token, body] of crossCalls) {
        const res = await api(method, path, { token, body });
        assert.equal(res.status, 403, `CROSS ${method} ${path} expected 403, got ${res.status}`);
      }
    });

    // ------------------------------------------------------------------
    // 4. TC-V01..TC-V10 (two-event UNAUTHORIZED vs WRONG_EVENT rule)
    //    + VALID / ALREADY_USED / INVALID / forged JWT regressions
    // ------------------------------------------------------------------
    await runSection('TC-V01..TC-V10 + VALID/ALREADY_USED/INVALID/JWT regressions', async () => {
      // First scan (VALID) -> returns ticket with ownerName and eventName
      const firstUse = await api('POST', '/api/tickets/verify', {
        token: verifierBoth.token,
        body: { qrToken: ticketBForUsed.qrToken, eventId: eventB.id },
      });
      assert.equal(firstUse.status, 200);
      const firstBody = asObj(firstUse.data);
      assert.equal(firstBody.valid, true);
      assert.equal(firstBody.result, 'VALID');
      assert.ok(firstBody.ticket && typeof firstBody.ticket === 'object');
      const validTicketObj = asObj(firstBody.ticket);
      assert.equal(validTicketObj.id, ticketBForUsed.ticketId);
      assert.equal(validTicketObj.ownerName, buyer.name);
      assert.equal(validTicketObj.eventName, eventB.name);

      // Second scan (ALREADY_USED) -> returns ticket + ISO-8601 firstScannedAt
      const secondUse = await api('POST', '/api/tickets/verify', {
        token: verifierBoth.token,
        body: { qrToken: ticketBForUsed.qrToken, eventId: eventB.id },
      });
      assert.equal(secondUse.status, 200);
      const secondBody = asObj(secondUse.data);
      assert.equal(secondBody.valid, false);
      assert.equal(secondBody.result, 'ALREADY_USED');
      assert.ok(secondBody.ticket && typeof secondBody.ticket === 'object');
      assert.equal(typeof secondBody.firstScannedAt, 'string');
      assert.ok(!Number.isNaN(Date.parse(String(secondBody.firstScannedAt))));

      // Cross-event permission matrix
      const cases: Array<{
        id: string;
        token: string;
        selectedEventId: number;
        ticket: IssuedTicket;
        ticketEventName: string;
        expected: 'UNAUTHORIZED' | 'WRONG_EVENT';
        statusAfter: 'ACTIVE' | 'USED';
      }> = [
        { id: 'TC-V01', token: verifierOnlyA.token, selectedEventId: eventA.id, ticket: ticketB, ticketEventName: eventB.name, expected: 'UNAUTHORIZED', statusAfter: 'ACTIVE' },
        { id: 'TC-V02', token: verifierExpB.token, selectedEventId: eventA.id, ticket: ticketB, ticketEventName: eventB.name, expected: 'UNAUTHORIZED', statusAfter: 'ACTIVE' },
        { id: 'TC-V03', token: verifierFutB.token, selectedEventId: eventA.id, ticket: ticketB, ticketEventName: eventB.name, expected: 'UNAUTHORIZED', statusAfter: 'ACTIVE' },
        { id: 'TC-V04', token: verifierBoth.token, selectedEventId: eventA.id, ticket: ticketB, ticketEventName: eventB.name, expected: 'WRONG_EVENT', statusAfter: 'ACTIVE' },
        { id: 'TC-V05', token: verifierOnlyB.token, selectedEventId: eventA.id, ticket: ticketB, ticketEventName: eventB.name, expected: 'UNAUTHORIZED', statusAfter: 'ACTIVE' },
        { id: 'TC-V06', token: verifierNone.token, selectedEventId: eventA.id, ticket: ticketB, ticketEventName: eventB.name, expected: 'UNAUTHORIZED', statusAfter: 'ACTIVE' },
        { id: 'TC-V07', token: orgA.token, selectedEventId: eventA.id, ticket: ticketB, ticketEventName: eventB.name, expected: 'UNAUTHORIZED', statusAfter: 'ACTIVE' },
        { id: 'TC-V08', token: orgA.token, selectedEventId: eventA.id, ticket: ticketA2, ticketEventName: eventA2.name, expected: 'WRONG_EVENT', statusAfter: 'ACTIVE' },
        { id: 'TC-V09', token: verifierBoth.token, selectedEventId: eventA.id, ticket: ticketBForUsed, ticketEventName: eventB.name, expected: 'WRONG_EVENT', statusAfter: 'USED' },
        { id: 'TC-V10', token: verifierOnlyA.token, selectedEventId: eventA.id, ticket: ticketBForUsed, ticketEventName: eventB.name, expected: 'UNAUTHORIZED', statusAfter: 'USED' },
      ];

      for (const tc of cases) {
        const res = await api('POST', '/api/tickets/verify', {
          token: tc.token,
          body: { qrToken: tc.ticket.qrToken, eventId: tc.selectedEventId },
        });
        assert.equal(res.status, 200, `${tc.id}: expected HTTP 200`);
        const body = asObj(res.data);
        assert.equal(body.valid, false, `${tc.id}: valid must be false`);
        assert.equal(body.result, tc.expected, `${tc.id}: got ${body.result}, expected ${tc.expected}`);
        assert.equal('ticket' in body, false, `${tc.id}: ticket object must not be returned for ${tc.expected}`);
        assert.equal('firstScannedAt' in body, false, `${tc.id}: firstScannedAt must not be returned for ${tc.expected}`);
        assert.ok(!res.raw.includes(buyer.name), `${tc.id}: ownerName leaked in response`);
        assert.ok(!res.raw.includes(tc.ticketEventName), `${tc.id}: eventName leaked in response`);

        if (tc.expected === 'UNAUTHORIZED') {
          assert.equal(body.message, UNAUTH_MESSAGE, `${tc.id}: unexpected UNAUTHORIZED message`);
        }

        const db = await getTicketDbState(tc.ticket.ticketId);
        assert.equal(db.status, tc.statusAfter, `${tc.id}: ticket status mutated unexpectedly`);
        assert.equal(db.latestLog, tc.expected, `${tc.id}: verification_logs entry mismatch`);
      }

      // Manual invalidation by organizer (PU-17) -> INVALID without ticket details
      const invRes = await api('PATCH', `/api/tickets/${ticketBForInv.ticketId}/invalidate`, {
        token: orgB.token,
      });
      assert.equal(invRes.status, 200);
      const scanInv = await api('POST', '/api/tickets/verify', {
        token: verifierBoth.token,
        body: { qrToken: ticketBForInv.qrToken, eventId: eventB.id },
      });
      assert.equal(scanInv.status, 200);
      const invBody = asObj(scanInv.data);
      assert.equal(invBody.valid, false);
      assert.equal(invBody.result, 'INVALID');
      assert.equal('ticket' in invBody, false);
      assert.ok(!scanInv.raw.includes(buyer.name), 'INVALID response leaked ownerName');
      assert.ok(!scanInv.raw.includes(eventB.name), 'INVALID response leaked eventName');
      assert.equal((await getTicketDbState(ticketBForInv.ticketId)).latestLog, 'INVALID');

      // Forged JWT signature and alg:none -> INVALID with no DB log entry
      const logsBefore = await pool.query<{ c: string }>(
        'SELECT COUNT(*)::text AS c FROM "verification_logs" WHERE ticket_id = $1',
        [ticketB.ticketId]
      );
      for (const badQr of [
        buildJwt({ ticketId: ticketB.ticketId, eventId: eventB.id, iat: Math.floor(Date.now() / 1000) }, 'HS256', 'fake-qr-secret'),
        buildJwt({ ticketId: ticketB.ticketId, eventId: eventB.id, iat: Math.floor(Date.now() / 1000) }, 'none'),
      ]) {
        const res = await api('POST', '/api/tickets/verify', {
          token: verifierBoth.token,
          body: { qrToken: badQr, eventId: eventB.id },
        });
        assert.equal(res.status, 200);
        const body = asObj(res.data);
        assert.equal(body.valid, false);
        assert.equal(body.result, 'INVALID');
        assert.equal('ticket' in body, false);
      }
      const logsAfter = await pool.query<{ c: string }>(
        'SELECT COUNT(*)::text AS c FROM "verification_logs" WHERE ticket_id = $1',
        [ticketB.ticketId]
      );
      assert.equal(logsAfter.rows[0].c, logsBefore.rows[0].c, 'Forged QR token must not insert a log entry');

      // Tests requiring QR_SECRET (non-existent ticketId + mismatched eventId in QR payload)
      if (QR_SECRET) {
        const scannerLogsBefore = await pool.query<{ c: string }>(
          'SELECT COUNT(*)::text AS c FROM "verification_logs" WHERE scanning_user_id = $1',
          [verifierBoth.id]
        );
        const ghostQr = buildJwt({ ticketId: 999_999_999, eventId: eventB.id, iat: Math.floor(Date.now() / 1000) }, 'HS256', QR_SECRET);
        const ghostRes = await api('POST', '/api/tickets/verify', {
          token: verifierBoth.token,
          body: { qrToken: ghostQr, eventId: eventB.id },
        });
        assert.equal(ghostRes.status, 200);
        const ghostBody = asObj(ghostRes.data);
        assert.equal(ghostBody.valid, false);
        assert.equal(ghostBody.result, 'INVALID');
        assert.equal('ticket' in ghostBody, false);
        const scannerLogsAfter = await pool.query<{ c: string }>(
          'SELECT COUNT(*)::text AS c FROM "verification_logs" WHERE scanning_user_id = $1',
          [verifierBoth.id]
        );
        assert.equal(
          scannerLogsAfter.rows[0].c,
          scannerLogsBefore.rows[0].c,
          'Non-existent ticketId must not insert a log entry'
        );

        const mismatchedQr = buildJwt({ ticketId: ticketB.ticketId, eventId: eventA.id, iat: Math.floor(Date.now() / 1000) }, 'HS256', QR_SECRET);
        const mmRes = await api('POST', '/api/tickets/verify', {
          token: verifierBoth.token,
          body: { qrToken: mismatchedQr, eventId: eventB.id },
        });
        assert.equal(mmRes.status, 200);
        assert.equal(asObj(mmRes.data).result, 'WRONG_EVENT');
        assert.equal('ticket' in asObj(mmRes.data), false);
        assert.ok(!mmRes.raw.includes(buyer.name), 'Mismatched QR response leaked ownerName');
        assert.ok(!mmRes.raw.includes(eventB.name), 'Mismatched QR response leaked eventName');
      } else {
        process.stdout.write('(skipped ghost/mismatched QR — QR_SECRET not set) ');
      }
    });

    // ------------------------------------------------------------------
    // 5. WN-03 (K2): 15 concurrent clients reserving a 10-slot event
    // ------------------------------------------------------------------
    await runSection('WN-03: 15 concurrent POST /api/reservations for 10 slots', async () => {
      const limitedEvent = await createEvent(orgA.token, 'RaceSlots', 10);
      const raceBuyers: TestUser[] = [];
      for (let i = 0; i < 15; i++) {
        raceBuyers.push(await registerUser(`RaceClient${i}`, 'USER'));
      }

      const responses = await Promise.all(
        raceBuyers.map((u) =>
          api('POST', '/api/reservations', {
            token: u.token,
            body: { eventId: limitedEvent.id, quantity: 1 },
          })
        )
      );
      const okCount = responses.filter((r) => r.status === 201).length;
      const conflictCount = responses.filter((r) => r.status === 409).length;
      assert.equal(okCount, 10, `Expected 10 responses with 201, got ${okCount}`);
      assert.equal(conflictCount, 5, `Expected 5 responses with 409, got ${conflictCount}`);

      const evRow = await pool.query<{ current_occupancy: number }>(
        'SELECT current_occupancy FROM "event" WHERE id = $1',
        [limitedEvent.id]
      );
      assert.equal(evRow.rows[0].current_occupancy, 10);

      const resRow = await pool.query<{ c: string }>(
        `SELECT COUNT(*)::text AS c FROM "reservation" WHERE event_id = $1 AND status = 'PENDING'`,
        [limitedEvent.id]
      );
      assert.equal(Number(resRow.rows[0].c), 10);
    });

    // ------------------------------------------------------------------
    // 6. WN-03 (K2): 10 concurrent scans of the same active ticket
    // ------------------------------------------------------------------
    await runSection('WN-03: 10 concurrent POST /api/tickets/verify', async () => {
      const [raceTicket] = await buyTickets(buyer.token, eventB.id, 1);
      const responses = await Promise.all(
        Array.from({ length: 10 }, () =>
          api('POST', '/api/tickets/verify', {
            token: verifierBoth.token,
            body: { qrToken: raceTicket.qrToken, eventId: eventB.id },
          })
        )
      );
      assert.ok(responses.every((r) => r.status === 200));
      const results = responses.map((r) => asObj(r.data).result);
      assert.equal(results.filter((x) => x === 'VALID').length, 1);
      assert.equal(results.filter((x) => x === 'ALREADY_USED').length, 9);

      const db = await getTicketDbState(raceTicket.ticketId);
      assert.equal(db.status, 'USED');

      const logCounts = await pool.query<{ result: string; c: string }>(
        'SELECT result, COUNT(*)::text AS c FROM "verification_logs" WHERE ticket_id = $1 GROUP BY result',
        [raceTicket.ticketId]
      );
      const map = Object.fromEntries(logCounts.rows.map((r) => [r.result, Number(r.c)]));
      assert.equal(map.VALID, 1);
      assert.equal(map.ALREADY_USED, 9);
    });

    // ------------------------------------------------------------------
    // 7. WN-03 (K2): verify vs cancel race (10 rounds)
    // ------------------------------------------------------------------
    await runSection('WN-03: verify vs cancel race (mutual exclusion)', async () => {
      let verifyWins = 0;
      let cancelWins = 0;

      for (let i = 0; i < 10; i++) {
        const [t] = await buyTickets(buyer.token, eventB.id, 1);
        const occBefore = (
          await pool.query<{ current_occupancy: number }>('SELECT current_occupancy FROM "event" WHERE id = $1', [
            eventB.id,
          ])
        ).rows[0].current_occupancy;

        const [verifyRes, cancelRes] = await Promise.all([
          api('POST', '/api/tickets/verify', {
            token: verifierBoth.token,
            body: { qrToken: t.qrToken, eventId: eventB.id },
          }),
          api('POST', `/api/reservations/${t.reservationId}/cancel`, {
            token: buyer.token,
          }),
        ]);

        const vResult = asObj(verifyRes.data).result;
        const db = await getTicketDbState(t.ticketId);
        const rState = await pool.query<{ status: string }>('SELECT status FROM "reservation" WHERE id = $1', [
          t.reservationId,
        ]);
        const occAfter = (
          await pool.query<{ current_occupancy: number }>('SELECT current_occupancy FROM "event" WHERE id = $1', [
            eventB.id,
          ])
        ).rows[0].current_occupancy;

        if (vResult === 'VALID') {
          verifyWins++;
          assert.equal(cancelRes.status, 409, `Round ${i}: cancel must return 409 after VALID`);
          assert.equal(db.status, 'USED');
          assert.equal(db.latestLog, 'VALID');
          assert.equal(rState.rows[0].status, 'CONFIRMED');
          assert.equal(occAfter, occBefore, `Round ${i}: occupancy must not drop when cancel returns 409`);
        } else {
          cancelWins++;
          assert.equal(vResult, 'INVALID', `Round ${i}: verify must return INVALID after cancel`);
          assert.equal('ticket' in asObj(verifyRes.data), false);
          assert.ok(!verifyRes.raw.includes(buyer.name), `Round ${i}: ownerName leaked after cancel`);
          assert.ok(!verifyRes.raw.includes(eventB.name), `Round ${i}: eventName leaked after cancel`);
          assert.equal(cancelRes.status, 200);
          assert.equal(db.status, 'INVALIDATED');
          assert.equal(db.latestLog, 'INVALID');
          assert.equal(rState.rows[0].status, 'CANCELLED');
          assert.equal(occAfter, occBefore - 1, `Round ${i}: occupancy must decrease by 1 after cancel`);
        }
      }
      process.stdout.write(`(verifyWins=${verifyWins}, cancelWins=${cancelWins}) `);
    });

    // ------------------------------------------------------------------
    // 8. WN-03 (K2): verify vs transfer race (10 rounds)
    // ------------------------------------------------------------------
    await runSection('WN-03: verify vs transfer race (mutual exclusion)', async () => {
      let verifyWins = 0;
      let transferWins = 0;

      for (let i = 0; i < 10; i++) {
        const [t] = await buyTickets(buyer.token, eventB.id, 1);
        const [verifyRes, transferRes] = await Promise.all([
          api('POST', '/api/tickets/verify', {
            token: verifierBoth.token,
            body: { qrToken: t.qrToken, eventId: eventB.id },
          }),
          api('POST', `/api/tickets/${t.ticketId}/transfer`, {
            token: buyer.token,
            body: { recipientUserId: otherUser.id },
          }),
        ]);

        const vResult = asObj(verifyRes.data).result;
        const db = await getTicketDbState(t.ticketId);
        const recipTickets = await pool.query<{ c: string }>(
          `SELECT COUNT(*)::text AS c FROM "ticket" WHERE owner_id = $1 AND reservation_id = $2 AND status = 'ACTIVE'`,
          [otherUser.id, t.reservationId]
        );

        if (vResult === 'VALID') {
          verifyWins++;
          assert.equal(transferRes.status, 409, `Round ${i}: transfer must return 409 after VALID`);
          assert.equal(db.status, 'USED');
          assert.equal(db.latestLog, 'VALID');
          assert.equal(Number(recipTickets.rows[0].c), 0, `Round ${i}: recipient must not receive ticket on 409`);
        } else {
          transferWins++;
          assert.equal(vResult, 'INVALID', `Round ${i}: verify must return INVALID after transfer`);
          assert.equal('ticket' in asObj(verifyRes.data), false);
          assert.ok(!verifyRes.raw.includes(buyer.name), `Round ${i}: ownerName leaked after transfer`);
          assert.ok(!verifyRes.raw.includes(eventB.name), `Round ${i}: eventName leaked after transfer`);
          assert.equal(transferRes.status, 200);
          assert.equal(db.status, 'INVALIDATED');
          assert.equal(db.latestLog, 'INVALID');
          assert.equal(Number(recipTickets.rows[0].c), 1, `Round ${i}: recipient must receive exactly 1 ACTIVE ticket`);
        }
      }
      process.stdout.write(`(verifyWins=${verifyWins}, transferWins=${transferWins}) `);
    });

    // ------------------------------------------------------------------
    // 9. WN-04: 15-min reservation expiration (on confirm + background worker)
    // ------------------------------------------------------------------
    await runSection('WN-04: default 15-min TTL + immediate expiration on /confirm', async () => {
      const expEvent = await createEvent(orgA.token, 'ExpireConfirm', 5);
      const createRes = await api('POST', '/api/reservations', {
        token: buyer.token,
        body: { eventId: expEvent.id, quantity: 2 },
      });
      assert.equal(createRes.status, 201);
      const resId = extractId(createRes.data, 'reservation');

      // Check default expires_at is ~15 minutes after created_at
      const ttlRow = await pool.query<{ ttl_seconds: number }>(
        'SELECT EXTRACT(EPOCH FROM (expires_at - created_at))::float AS ttl_seconds FROM "reservation" WHERE id = $1',
        [resId]
      );
      assert.ok(
        ttlRow.rows[0].ttl_seconds >= 890 && ttlRow.rows[0].ttl_seconds <= 910,
        `Expected ~900s reservation TTL, got ${ttlRow.rows[0].ttl_seconds}s`
      );

      await pool.query(
        `UPDATE "reservation" SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`,
        [resId]
      );

      const confirmRes = await api('POST', `/api/reservations/${resId}/confirm`, {
        token: buyer.token,
      });
      assert.equal(confirmRes.status, 409);

      const rRow = await pool.query<{ status: string }>('SELECT status FROM "reservation" WHERE id = $1', [resId]);
      const eRow = await pool.query<{ current_occupancy: number }>(
        'SELECT current_occupancy FROM "event" WHERE id = $1',
        [expEvent.id]
      );
      assert.equal(rRow.rows[0].status, 'EXPIRED');
      assert.equal(eRow.rows[0].current_occupancy, 0);
    });

    if (!SKIP_SLOW_WORKER_TEST) {
      await runSection('WN-04: background expiration worker (<= 60 s + buffer)', async () => {
        const expEvent = await createEvent(orgA.token, 'ExpireWorker', 5);
        const createRes = await api('POST', '/api/reservations', {
          token: buyer.token,
          body: { eventId: expEvent.id, quantity: 3 },
        });
        assert.equal(createRes.status, 201);
        const resId = extractId(createRes.data, 'reservation');

        await pool.query(
          `UPDATE "reservation" SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`,
          [resId]
        );

        const started = Date.now();
        let expired = false;
        while (Date.now() - started < 65_000) {
          const rRow = await pool.query<{ status: string }>('SELECT status FROM "reservation" WHERE id = $1', [resId]);
          if (rRow.rows[0].status === 'EXPIRED') {
            expired = true;
            break;
          }
          await new Promise((r) => setTimeout(r, 2000));
        }
        assert.ok(expired, 'Background worker did not mark reservation as EXPIRED within 65 s');
        const eRow = await pool.query<{ current_occupancy: number }>(
          'SELECT current_occupancy FROM "event" WHERE id = $1',
          [expEvent.id]
        );
        assert.equal(eRow.rows[0].current_occupancy, 0);
      });
    } else {
      console.log('> Skipped slow worker test (SKIP_SLOW_WORKER_TEST=1)');
    }

    // ------------------------------------------------------------------
    // 10. PU-13, PU-14, PU-15, PU-16, PU-18 validations & analytics logs
    // ------------------------------------------------------------------
    await runSection('PU-13/14/15/16/18: validations, delete guard, revoke, log filtering & masking', async () => {
      // PU-13: end <= start rejected
      const badDatesEvent = await api('POST', '/api/events', {
        token: orgA.token,
        body: {
          name: `BadDates_${RUN_ID}`,
          description: 'Invalid dates',
          start: new Date(Date.now() + 5 * 3600_000).toISOString(),
          end: new Date(Date.now() + 2 * 3600_000).toISOString(),
          slots: 10,
          price: 10,
        },
      });
      assert.equal(badDatesEvent.status, 400);

      // PU-13: shrinking slots below current_occupancy rejected
      const currentOcc = (
        await pool.query<{ current_occupancy: number }>('SELECT current_occupancy FROM "event" WHERE id = $1', [
          eventB.id,
        ])
      ).rows[0].current_occupancy;
      if (currentOcc > 0) {
        const shrinkRes = await api('PATCH', `/api/events/${eventB.id}`, {
          token: orgB.token,
          body: { slots: currentOcc - 1 },
        });
        assert.ok(
          shrinkRes.status === 400 || shrinkRes.status === 409,
          `Shrinking slots below occupancy expected 400/409, got ${shrinkRes.status}`
        );
      }

      // PU-14: event with active reservations cannot be deleted (409), empty event can (204)
      const delBlocked = await api('DELETE', `/api/events/${eventB.id}`, { token: orgB.token });
      assert.equal(delBlocked.status, 409);

      const emptyEvent = await createEvent(orgA.token, 'ToDelete', 5);
      const delOk = await api('DELETE', `/api/events/${emptyEvent.id}`, { token: orgA.token });
      assert.equal(delOk.status, 204);

      // PU-15: verifier window end <= start rejected
      const badVerifierWindow = await api('POST', `/api/events/${eventA.id}/verifiers`, {
        token: orgA.token,
        body: {
          userId: otherUser.id,
          start: new Date(Date.now() + 4 * 3600_000).toISOString(),
          end: new Date(Date.now() + 2 * 3600_000).toISOString(),
        },
      });
      assert.equal(badVerifierWindow.status, 400);

      // PU-16: revoking verifier permission immediately blocks scanning
      const revokeRes = await api('DELETE', `/api/events/${eventA.id}/verifiers/${verifierOnlyA.id}`, {
        token: orgA.token,
      });
      assert.equal(revokeRes.status, 204);
      const afterRevoke = await api('POST', '/api/tickets/verify', {
        token: verifierOnlyA.token,
        body: { qrToken: ticketA2.qrToken, eventId: eventA.id },
      });
      assert.equal(asObj(afterRevoke.data).result, 'UNAUTHORIZED');

      // PU-18: analytics overview, event stats, filtered & masked verification logs
      const ov = await api('GET', '/api/analytics/overview', { token: orgB.token });
      assert.equal(ov.status, 200);
      const evStats = await api('GET', `/api/analytics/events/${eventB.id}`, { token: orgB.token });
      assert.equal(evStats.status, 200);

      const logsRes = await api('GET', `/api/analytics/events/${eventB.id}/logs?result=UNAUTHORIZED`, {
        token: orgB.token,
      });
      assert.equal(logsRes.status, 200);
      const logEntries = extractList(logsRes.data, 'logs');
      assert.ok(logEntries.length > 0, 'Expected at least one UNAUTHORIZED log entry for eventB');
      for (const entry of logEntries) {
        assert.equal(entry.result, 'UNAUTHORIZED', 'Log filter ?result=UNAUTHORIZED returned wrong entry');
        const scanner = usersById.get(Number(entry.scanningUserId));
        if (scanner) {
          assertMaskedLogin(
            String(entry.scannerMaskedLogin ?? ''),
            scanner.login,
            'GET /api/analytics/events/:eventId/logs'
          );
        }
      }
    });

    console.log('\nAll integration, security, and concurrency tests passed.');
  } finally {
    await cleanup();
  }
}

main().catch((err) => {
  console.error('\nTEST FAILURE:', err);
  process.exitCode = 1;
});