-- Incident follow-up (INC-3 payment mismatch): a reservation can legitimately have more than one payment
-- (e.g. a mismatched payment that was refunded, followed by a correct retry). Refunds are therefore unique per PAYMENT, not per reservation.
DROP INDEX IF EXISTS refunds_one_per_reservation_uq;
CREATE UNIQUE INDEX refunds_one_per_payment_uq ON refunds (payment_id);
CREATE INDEX refunds_reservation_idx ON refunds (reservation_id, created_at DESC);
