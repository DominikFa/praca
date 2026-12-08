BEGIN;

-- Required for generating real bcrypt ($2a$10$...) hashes compatible with Node's bcrypt
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Reset existing data and identity sequences
TRUNCATE TABLE
  public.verification_logs,
  public.verification_permission,
  public.ticket,
  public.reservation,
  public.event,
  public."user"
RESTART IDENTITY CASCADE;

-- 1. Users (all passwords >= 15 characters to match UserService policy)
INSERT INTO public."user" (id, name, login, password_hash, role) VALUES
  (1, 'Anna Kowalska',     'anna.organizer@example.com',  crypt('OrganizerPass123!',   gen_salt('bf', 10)), 'ORGANIZER'),
  (2, 'Marek Zieliński',   'marek.organizer@example.com', crypt('OrganizerTwo123!',    gen_salt('bf', 10)), 'ORGANIZER'),
  (3, 'Kamil Nowak',       'kamil.verifier@example.com',  crypt('VerifierPass123!',    gen_salt('bf', 10)), 'USER'),
  (4, 'Zofia Wiśniewska',  'zofia.user@example.com',      crypt('ParticipantOne123!',  gen_salt('bf', 10)), 'USER'),
  (5, 'Piotr Lewandowski', 'piotr.user@example.com',      crypt('ParticipantTwo123!',  gen_salt('bf', 10)), 'USER'),
  (6, 'Ewa Dąbrowska',     'ewa.user@example.com',        crypt('ParticipantTri123!',  gen_salt('bf', 10)), 'USER');

-- 2. Events (relative to NOW() so live scanner, upcoming, and past views work immediately)
INSERT INTO public.event (id, name, description, start, "end", organizer_id, slots, current_occupancy, price) VALUES
  (
    1,
    'Tech Summit Live 2026',
    'Całodniowa konferencja technologiczna z warsztatami na żywo i kontrolą dostępu QR.',
    NOW() - INTERVAL '1 hour',
    NOW() + INTERVAL '5 hours',
    1,
    120,
    7, -- Res #1 (3) + Res #2 (2) + active PENDING Res #3 (2)
    89.00
  ),
  (
    2,
    'Noc Muzeów i Sztuki Cyfrowej',
    'Wieczorna wystawa instalacji multimedialnych i koncert audiowizualny.',
    NOW() + INTERVAL '3 days',
    NOW() + INTERVAL '3 days 6 hours',
    1,
    250,
    3, -- Res #6 (2) + Res #7 (1)
    149.50
  ),
  (
    3,
    'Open Source Meetup Szczecin',
    'Bezpłatne spotkanie społeczności programistów i twórców oprogramowania.',
    NOW() + INTERVAL '10 days',
    NOW() + INTERVAL '10 days 3 hours',
    2,
    50,
    4, -- Res #8 (4)
    0.00
  ),
  (
    4,
    'Festiwal Muzyki Elektronicznej — Edycja Jesienna',
    'Zakończone wydarzenie testowe z kompletną historią wejść i statystykami.',
    NOW() - INTERVAL '7 days',
    NOW() - INTERVAL '6 days 18 hours',
    1,
    80,
    3, -- Res #9 (2) + Res #10 (1)
    60.00
  ),
  (
    5,
    'Warsztaty Bezpieczeństwa Aplikacji Webowych',
    'Nadchodzące wydarzenie bez rezerwacji (gotowe do testów edycji lub usunięcia).',
    NOW() + INTERVAL '21 days',
    NOW() + INTERVAL '21 days 4 hours',
    2,
    100,
    0,
    45.00
  );

-- 3. Reservations
INSERT INTO public.reservation (id, status, event_id, user_id, created_at, expires_at, quantity) VALUES
  -- Event #1 (Live)
  (1,  'CONFIRMED', 1, 4, NOW() - INTERVAL '3 hours',  NOW() - INTERVAL '165 minutes', 3),
  (2,  'CONFIRMED', 1, 5, NOW() - INTERVAL '2 hours',  NOW() - INTERVAL '105 minutes', 2),
  (3,  'PENDING',   1, 6, NOW() - INTERVAL '3 minutes', NOW() + INTERVAL '12 minutes',  2),
  (4,  'EXPIRED',   1, 3, NOW() - INTERVAL '50 minutes', NOW() - INTERVAL '35 minutes', 2),
  (5,  'CANCELLED', 1, 4, NOW() - INTERVAL '4 hours',  NOW() - INTERVAL '225 minutes', 1),
  -- Event #2 (Upcoming)
  (6,  'CONFIRMED', 2, 4, NOW() - INTERVAL '1 day',    NOW() - INTERVAL '23 hours 45 minutes', 2),
  (7,  'CONFIRMED', 2, 6, NOW() - INTERVAL '12 hours', NOW() - INTERVAL '11 hours 45 minutes', 1),
  -- Event #3 (Free Upcoming)
  (8,  'CONFIRMED', 3, 5, NOW() - INTERVAL '2 days',   NOW() - INTERVAL '47 hours 45 minutes', 4),
  -- Event #4 (Past)
  (9,  'CONFIRMED', 4, 4, NOW() - INTERVAL '10 days',  NOW() - INTERVAL '9 days 23 hours', 2),
  (10, 'CONFIRMED', 4, 5, NOW() - INTERVAL '9 days',   NOW() - INTERVAL '8 days 23 hours', 1);

-- 4. Tickets
INSERT INTO public.ticket (id, event_id, reservation_id, status, owner_id) VALUES
  -- Event #1: Reservation #1 (Zofia: 1 USED, 2 ACTIVE)
  (1,  1, 1, 'USED',        4),
  (2,  1, 1, 'ACTIVE',      4),
  (3,  1, 1, 'ACTIVE',      4),
  -- Event #1: Reservation #2 (Piotr transferred ticket #4 -> new ticket #5 for Ewa; ticket #6 stays with Piotr)
  (4,  1, 2, 'INVALIDATED', 5),
  (5,  1, 2, 'ACTIVE',      6),
  (6,  1, 2, 'ACTIVE',      5),
  -- Event #1: Reservation #5 (cancelled after confirmation -> ticket invalidated)
  (7,  1, 5, 'INVALIDATED', 4),
  -- Event #2: Reservation #6 (Zofia) & Reservation #7 (manually invalidated by organizer)
  (8,  2, 6, 'ACTIVE',      4),
  (9,  2, 6, 'ACTIVE',      4),
  (10, 2, 7, 'INVALIDATED', 6),
  -- Event #3: Reservation #8 (Piotr)
  (11, 3, 8, 'ACTIVE',      5),
  (12, 3, 8, 'ACTIVE',      5),
  (13, 3, 8, 'ACTIVE',      5),
  (14, 3, 8, 'ACTIVE',      5),
  -- Event #4: Past event tickets
  (15, 4, 9,  'USED',       4),
  (16, 4, 9,  'USED',       4),
  (17, 4, 10, 'ACTIVE',     5);

-- 5. Verifier Permissions
INSERT INTO public.verification_permission (user_id, event_id, start, "end") VALUES
  -- Active window for Kamil on Event #1 (ready to scan immediately)
  (3, 1, NOW() - INTERVAL '2 hours', NOW() + INTERVAL '5 hours'),
  -- Future window for Kamil on Event #2 (triggers UNAUTHORIZED if scanned now)
  (3, 2, NOW() + INTERVAL '2 days 23 hours', NOW() + INTERVAL '3 days 6 hours'),
  -- Active window for Zofia on Event #3 (triggers WRONG_EVENT if scanning Event #1 ticket)
  (4, 3, NOW() - INTERVAL '1 hour', NOW() + INTERVAL '11 days');

-- 6. Verification Logs (covers all 5 verification_logs_result enum values)
INSERT INTO public.verification_logs (id, ticket_id, scanning_user_id, scanned_at, result) VALUES
  (1, 1,  3, NOW() - INTERVAL '35 minutes',      'VALID'),
  (2, 1,  3, NOW() - INTERVAL '34 minutes',      'ALREADY_USED'),
  (3, 4,  3, NOW() - INTERVAL '25 minutes',      'INVALID'),
  (4, 2,  4, NOW() - INTERVAL '20 minutes',      'WRONG_EVENT'),
  (5, 8,  3, NOW() - INTERVAL '15 minutes',      'UNAUTHORIZED'),
  (6, 15, 1, NOW() - INTERVAL '6 days 23 hours', 'VALID'),
  (7, 16, 1, NOW() - INTERVAL '6 days 22 hours', 'VALID');

-- 7. Synchronize all identity sequences with inserted primary keys
SELECT setval(pg_get_serial_sequence('public."user"',            'id'), (SELECT MAX(id) FROM public."user"));
SELECT setval(pg_get_serial_sequence('public.event',             'id'), (SELECT MAX(id) FROM public.event));
SELECT setval(pg_get_serial_sequence('public.reservation',       'id'), (SELECT MAX(id) FROM public.reservation));
SELECT setval(pg_get_serial_sequence('public.ticket',            'id'), (SELECT MAX(id) FROM public.ticket));
SELECT setval(pg_get_serial_sequence('public.verification_logs', 'id'), (SELECT MAX(id) FROM public.verification_logs));

COMMIT;