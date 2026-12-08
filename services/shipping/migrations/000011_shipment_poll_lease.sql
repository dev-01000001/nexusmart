-- Track per-shipment fallback polling timestamps to prevent head-of-line starvation
-- and coordinate concurrent pollers via FOR UPDATE SKIP LOCKED (M-17).
-- Forward-only, backward-compatible (nullable TIMESTAMPTZ), idempotent.

ALTER TABLE shipments
    ADD COLUMN IF NOT EXISTS last_polled_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_shipments_active_poll
    ON shipments (last_polled_at ASC NULLS FIRST, updated_at ASC, id ASC)
    WHERE status IN ('created', 'picking', 'delivering', 'failed', 'returning');
