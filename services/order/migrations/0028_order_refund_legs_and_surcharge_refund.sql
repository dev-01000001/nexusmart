-- T27b (L-29 / REF-01 / P0-1 / P1-1 / P1-4 / P1-5 / P2-1 / P2-2):
-- 1. Persist frozen per-payment refund leg plans on return_requests and orders so multi-payment
--    refunds (primary payment + prepaid address-change surcharge(s)) replay exact deterministic
--    (payment_id, order_id, amount_vnd, idempotency_key) tuples across retries/crashes without
--    re-guessing from aggregate orders.refunded_vnd or payments.status.
-- 2. Track durable surcharge refund completion on aborted-but-paid order_address_changes rows
--    so ScanPendingAddressChanges retries transient CreateRefund failures until completed.

ALTER TABLE return_requests
    ADD COLUMN IF NOT EXISTS refund_legs_json JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE orders
    ADD COLUMN IF NOT EXISTS compensation_refund_legs_json JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE order_address_changes
    ADD COLUMN IF NOT EXISTS surcharge_refund_done BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_order_address_changes_pending_surcharge_refund
    ON order_address_changes (next_attempt_at, created_at, id)
    WHERE state = 'ABORTED'
      AND surcharge_paid = TRUE
      AND surcharge_refund_done = FALSE
      AND surcharge_payment_id <> ''
      AND surcharge_amount_vnd > 0;
