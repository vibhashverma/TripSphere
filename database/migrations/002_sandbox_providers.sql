-- MOCK external systems. These tables simulate third-party provider state (payment sandbox, hotel inventory
-- provider) so reconciliation can be exercised. They are NOT part of TripSphere's domain data and would not
-- exist in a real-provider deployment.
CREATE TABLE sandbox_provider_payments (
  provider_ref    text PRIMARY KEY,
  idempotency_key text NOT NULL UNIQUE,
  amount          numeric(12,2) NOT NULL,
  currency        char(3) NOT NULL,
  token           text NOT NULL,
  status          text NOT NULL CHECK (status IN ('pending','succeeded','failed')),
  refunded_amount numeric(12,2) NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sandbox_provider_refunds (
  provider_ref    text PRIMARY KEY,
  idempotency_key text NOT NULL UNIQUE,
  payment_ref     text NOT NULL REFERENCES sandbox_provider_payments(provider_ref),
  amount          numeric(12,2) NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sandbox_provider_inventory (
  room_type_id uuid PRIMARY KEY,
  total_units  integer NOT NULL
);
