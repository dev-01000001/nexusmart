-- UC-B09 / UC-A05 / UC-SHIP08:
-- Exchange return workflow (REFUND|EXCHANGE, exchange_sku_id, replacement_order_id, replacement_for_order_id),
-- private evidence keys (evidence/<order_id>/<sha256>.<ext>), and idempotent return shipping fee ledger flag.

ALTER TABLE orders
    ADD COLUMN IF NOT EXISTS replacement_for_order_id TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_orders_replacement_for_order_id
    ON orders (replacement_for_order_id)
    WHERE replacement_for_order_id <> '';

ALTER TABLE return_requests
    ADD COLUMN IF NOT EXISTS return_type TEXT NOT NULL DEFAULT 'REFUND',
    ADD COLUMN IF NOT EXISTS exchange_sku_id TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS replacement_order_id TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS evidence_keys_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS seller_evidence_keys_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS return_fee_recorded BOOLEAN NOT NULL DEFAULT FALSE;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_return_requests_return_type'
          AND conrelid = 'return_requests'::regclass
    ) THEN
        ALTER TABLE return_requests
            ADD CONSTRAINT chk_return_requests_return_type
            CHECK (return_type IN ('REFUND', 'EXCHANGE'));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_return_requests_pending_fee_record
    ON return_requests (updated_at ASC)
    WHERE return_fee_vnd > 0
      AND return_fee_bearer <> ''
      AND return_fee_recorded = FALSE
      AND status IN ('REFUNDED', 'EXCHANGED', 'CLOSED');
