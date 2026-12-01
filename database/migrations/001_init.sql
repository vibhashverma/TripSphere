-- TripSphere schema v1. PostgreSQL is the system of record.
-- Concurrency model: inventory(room_type_id,date) rows are the lock/consistency unit.
-- CHECK (held_units + booked_units <= total_units) makes overbooking impossible at the DB level.

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  password_hash text NOT NULL,
  full_name     text NOT NULL,
  phone         text,
  role          text NOT NULL DEFAULT 'traveler' CHECK (role IN ('traveler','property_manager','support_agent','admin')),
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_uq ON users (lower(email));

CREATE TABLE role_permissions (
  role       text NOT NULL,
  permission text NOT NULL,
  PRIMARY KEY (role, permission)
);

CREATE TABLE refresh_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id);

CREATE TABLE properties (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL,
  slug         text NOT NULL UNIQUE,
  description  text NOT NULL DEFAULT '',
  destination  text NOT NULL,
  city         text NOT NULL,
  country      text NOT NULL,
  address      text NOT NULL DEFAULT '',
  lat          numeric(9,6),
  lng          numeric(9,6),
  property_type text NOT NULL DEFAULT 'hotel' CHECK (property_type IN ('hotel','resort','apartment','hostel','villa')),
  star_rating  smallint CHECK (star_rating BETWEEN 1 AND 5),
  rating       numeric(3,2) NOT NULL DEFAULT 0 CHECK (rating BETWEEN 0 AND 10),
  review_count integer NOT NULL DEFAULT 0,
  amenities    text[] NOT NULL DEFAULT '{}',
  images       text[] NOT NULL DEFAULT '{}',
  currency     char(3) NOT NULL DEFAULT 'USD',
  tax_rate     numeric(6,4) NOT NULL DEFAULT 0.10 CHECK (tax_rate >= 0 AND tax_rate < 1),
  timezone     text NOT NULL DEFAULT 'UTC',
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX properties_destination_idx ON properties (lower(destination));

CREATE TABLE property_managers (
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  property_id uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, property_id)
);

CREATE TABLE cancellation_policies (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id        uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name               text NOT NULL,
  free_until_days    integer NOT NULL CHECK (free_until_days >= 0),   -- full refund if cancelled >= N days before check-in
  late_fee_percent   numeric(5,2) NOT NULL CHECK (late_fee_percent BETWEEN 0 AND 100), -- fee % of total once inside window
  noshow_fee_percent numeric(5,2) NOT NULL DEFAULT 100 CHECK (noshow_fee_percent BETWEEN 0 AND 100)
);
CREATE UNIQUE INDEX cancellation_policies_property_uq ON cancellation_policies (property_id);

CREATE TABLE room_types (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id   uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name          text NOT NULL,
  description   text NOT NULL DEFAULT '',
  bed_type      text NOT NULL DEFAULT 'queen',
  base_occupancy smallint NOT NULL DEFAULT 2 CHECK (base_occupancy > 0),
  max_occupancy smallint NOT NULL DEFAULT 2 CHECK (max_occupancy >= base_occupancy),
  total_units   integer NOT NULL CHECK (total_units >= 0),
  images        text[] NOT NULL DEFAULT '{}',
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive'))
);
CREATE INDEX room_types_property_idx ON room_types (property_id);

CREATE TABLE rate_plans (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_type_id     uuid NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  name             text NOT NULL,
  base_rate        numeric(12,2) NOT NULL CHECK (base_rate > 0),
  extra_adult_fee  numeric(12,2) NOT NULL DEFAULT 0 CHECK (extra_adult_fee >= 0),
  child_fee        numeric(12,2) NOT NULL DEFAULT 0 CHECK (child_fee >= 0),
  discount_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK (discount_percent BETWEEN 0 AND 90),
  refundable       boolean NOT NULL DEFAULT true,
  breakfast        boolean NOT NULL DEFAULT false,
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive'))
);
CREATE INDEX rate_plans_room_idx ON rate_plans (room_type_id);

CREATE TABLE seasonal_rules (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rate_plan_id uuid NOT NULL REFERENCES rate_plans(id) ON DELETE CASCADE,
  name         text NOT NULL,
  start_date   date NOT NULL,
  end_date     date NOT NULL,   -- inclusive
  multiplier   numeric(6,3) NOT NULL CHECK (multiplier > 0),
  CHECK (end_date >= start_date)
);

-- Date-based inventory. One row per room type per night (night of `date`).
CREATE TABLE inventory (
  room_type_id uuid NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  date         date NOT NULL,
  total_units  integer NOT NULL CHECK (total_units >= 0),
  held_units   integer NOT NULL DEFAULT 0 CHECK (held_units >= 0),
  booked_units integer NOT NULL DEFAULT 0 CHECK (booked_units >= 0),
  PRIMARY KEY (room_type_id, date),
  CONSTRAINT inventory_no_overbooking CHECK (held_units + booked_units <= total_units)
);
CREATE INDEX inventory_date_idx ON inventory (date);

CREATE TABLE inventory_holds (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users(id),
  property_id     uuid NOT NULL REFERENCES properties(id),
  room_type_id    uuid NOT NULL REFERENCES room_types(id),
  rate_plan_id    uuid NOT NULL REFERENCES rate_plans(id),
  check_in        date NOT NULL,
  check_out       date NOT NULL,
  units           integer NOT NULL CHECK (units BETWEEN 1 AND 10),
  adults          smallint NOT NULL CHECK (adults >= 1),
  children        smallint NOT NULL DEFAULT 0 CHECK (children >= 0),
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active','converted','expired','released')),
  expires_at      timestamptz NOT NULL,
  quote           jsonb NOT NULL,
  total_amount    numeric(12,2) NOT NULL,
  currency        char(3) NOT NULL,
  idempotency_key text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (check_out > check_in)
);
CREATE UNIQUE INDEX holds_idem_uq ON inventory_holds (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX holds_active_expiry_idx ON inventory_holds (expires_at) WHERE status = 'active';

CREATE TABLE reservations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference       text NOT NULL UNIQUE,
  user_id         uuid NOT NULL REFERENCES users(id),
  property_id     uuid NOT NULL REFERENCES properties(id),
  room_type_id    uuid NOT NULL REFERENCES room_types(id),
  rate_plan_id    uuid NOT NULL REFERENCES rate_plans(id),
  hold_id         uuid NOT NULL UNIQUE REFERENCES inventory_holds(id),
  check_in        date NOT NULL,
  check_out       date NOT NULL,
  units           integer NOT NULL,
  adults          smallint NOT NULL,
  children        smallint NOT NULL DEFAULT 0,
  status          text NOT NULL CHECK (status IN ('payment_pending','payment_failed','confirmed','hold_expired','cancelled','refund_pending','partially_refunded','refunded','refund_failed')),
  total_amount    numeric(12,2) NOT NULL,
  tax_amount      numeric(12,2) NOT NULL,
  currency        char(3) NOT NULL,
  quote           jsonb NOT NULL,
  policy_snapshot jsonb NOT NULL,
  cancelled_at    timestamptz,
  cancellation_fee numeric(12,2),
  refund_amount   numeric(12,2),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (check_out > check_in)
);
CREATE INDEX reservations_user_idx ON reservations (user_id, created_at DESC);
CREATE INDEX reservations_property_idx ON reservations (property_id, check_in);
CREATE INDEX reservations_status_idx ON reservations (status);

CREATE TABLE reservation_guests (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_id uuid NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  full_name      text NOT NULL,
  email          text,
  is_primary     boolean NOT NULL DEFAULT false
);
CREATE INDEX reservation_guests_res_idx ON reservation_guests (reservation_id);

CREATE TABLE reservation_status_history (
  id             bigserial PRIMARY KEY,
  reservation_id uuid NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  from_status    text,
  to_status      text NOT NULL,
  actor_id       uuid,
  actor_role     text NOT NULL,
  reason         text,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX rsh_res_idx ON reservation_status_history (reservation_id);

CREATE TABLE payments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_id  uuid NOT NULL REFERENCES reservations(id),
  provider        text NOT NULL,
  provider_ref    text UNIQUE,
  status          text NOT NULL CHECK (status IN ('pending','succeeded','failed','refunded')),
  amount          numeric(12,2) NOT NULL,
  currency        char(3) NOT NULL,
  idempotency_key text NOT NULL,
  failure_reason  text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (reservation_id, idempotency_key)
);
-- At most one successful payment per reservation.
CREATE UNIQUE INDEX payments_one_success_uq ON payments (reservation_id) WHERE status = 'succeeded';

CREATE TABLE payment_events (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider          text NOT NULL,
  provider_event_id text NOT NULL,
  provider_ref      text,
  type              text NOT NULL,
  payload           jsonb NOT NULL,
  outcome           text NOT NULL,
  received_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_event_id)   -- duplicate-callback protection
);

CREATE TABLE refunds (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_id  uuid NOT NULL REFERENCES reservations(id),
  payment_id      uuid NOT NULL REFERENCES payments(id),
  amount          numeric(12,2) NOT NULL CHECK (amount >= 0),
  status          text NOT NULL CHECK (status IN ('pending','succeeded','failed')),
  provider_ref    text,
  reason          text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX refunds_one_per_reservation_uq ON refunds (reservation_id);

CREATE TABLE itinerary_items (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reservation_id uuid REFERENCES reservations(id) ON DELETE CASCADE,
  kind           text NOT NULL CHECK (kind IN ('stay','activity','transport','note')),
  title          text NOT NULL,
  item_date      date NOT NULL,
  notes          text NOT NULL DEFAULT '',
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX itinerary_user_idx ON itinerary_items (user_id, item_date);
CREATE UNIQUE INDEX itinerary_stay_uq ON itinerary_items (reservation_id, kind) WHERE kind = 'stay';

CREATE TABLE notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       text NOT NULL,
  subject    text NOT NULL,
  body       text NOT NULL,
  status     text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed')),
  attempts   integer NOT NULL DEFAULT 0,
  read_at    timestamptz,
  dedupe_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);

CREATE TABLE support_requests (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_id uuid REFERENCES reservations(id),
  user_id        uuid REFERENCES users(id),
  agent_id       uuid REFERENCES users(id),
  subject        text NOT NULL,
  status         text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved')),
  notes          text NOT NULL DEFAULT '',
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE jobs (
  id           bigserial PRIMARY KEY,
  type         text NOT NULL,
  payload      jsonb NOT NULL DEFAULT '{}',
  status       text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed','dead')),
  attempts     integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  run_at       timestamptz NOT NULL DEFAULT now(),
  locked_at    timestamptz,
  last_error   text,
  dedupe_key   text UNIQUE,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX jobs_runnable_idx ON jobs (run_at) WHERE status IN ('queued','failed');

CREATE TABLE audit_logs (
  id          bigserial PRIMARY KEY,
  actor_id    uuid,
  actor_role  text,
  action      text NOT NULL,
  entity_type text NOT NULL,
  entity_id   text,
  details     jsonb NOT NULL DEFAULT '{}',
  request_id  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_entity_idx ON audit_logs (entity_type, entity_id);

CREATE TABLE provider_reconciliation (
  id             bigserial PRIMARY KEY,
  provider       text NOT NULL,
  entity_type    text NOT NULL,
  entity_id      text NOT NULL,
  internal_state text NOT NULL,
  provider_state text NOT NULL,
  mismatch       boolean NOT NULL,
  resolution     text,
  created_at     timestamptz NOT NULL DEFAULT now()
);
