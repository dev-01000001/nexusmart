-- UC-A14: Support REQUEST_TOPUP flow for underpaid VietQR transfers in reconciliation_queue.
-- Expands resolution_status CHECK with 'awaiting_topup' and tracks shortfall_vnd,
-- topup_payment_id, topup_attempt, and request metadata.

ALTER TABLE reconciliation_queue
    DROP CONSTRAINT IF EXISTS reconciliation_queue_resolution_status_check;

ALTER TABLE reconciliation_queue
    ADD CONSTRAINT reconciliation_queue_resolution_status_check
    CHECK (resolution_status IN ('pending', 'assigned', 'refunded', 'suspended', 'awaiting_topup'));

ALTER TABLE reconciliation_queue
    ADD COLUMN IF NOT EXISTS shortfall_vnd BIGINT NOT NULL DEFAULT 0
        CHECK (shortfall_vnd >= 0),
    ADD COLUMN IF NOT EXISTS topup_payment_id UUID NULL REFERENCES payments(id),
    ADD COLUMN IF NOT EXISTS topup_attempt INTEGER NOT NULL DEFAULT 0
        CHECK (topup_attempt >= 0),
    ADD COLUMN IF NOT EXISTS topup_requested_by TEXT NULL,
    ADD COLUMN IF NOT EXISTS topup_requested_note TEXT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_reconciliation_queue_topup_payment_id
    ON reconciliation_queue (topup_payment_id)
    WHERE topup_payment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_reconciliation_queue_awaiting_topup_payment
    ON reconciliation_queue (expected_payment_id)
    WHERE resolution_status = 'awaiting_topup' AND expected_payment_id IS NOT NULL;
