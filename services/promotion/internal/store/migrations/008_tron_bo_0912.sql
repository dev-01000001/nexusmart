-- 008_tron_bo_0912.sql:
-- UC-B16: flash_sales.queue_enabled flag for waiting-queue admission control.
-- UC-B22: vouchers.new_user_only flag restricting vouchers to first-time buyers.
-- UC-S18: shop_discount_programs.event_version, shop_discount_program_items.product_id,
--         and transactional outbox_events (D9-bis) for promotion.shop_discount_changed.

ALTER TABLE flash_sales
    ADD COLUMN IF NOT EXISTS queue_enabled BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE vouchers
    ADD COLUMN IF NOT EXISTS new_user_only BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE shop_discount_programs
    ADD COLUMN IF NOT EXISTS event_version BIGINT NOT NULL DEFAULT 0 CHECK (event_version >= 0);

ALTER TABLE shop_discount_program_items
    ADD COLUMN IF NOT EXISTS product_id TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_shop_discount_items_shop_product
    ON shop_discount_program_items (shop_id, product_id)
    WHERE product_id <> '';

CREATE INDEX IF NOT EXISTS idx_shop_discount_programs_due
    ON shop_discount_programs (status, starts_at, ends_at)
    WHERE status IN ('SCHEDULED', 'ACTIVE') AND ended_at IS NULL;

CREATE TABLE IF NOT EXISTS outbox_events (
    id            TEXT PRIMARY KEY,
    seq           BIGSERIAL NOT NULL,
    event_type    TEXT NOT NULL,
    aggregate_id  TEXT NOT NULL DEFAULT '',
    trace_id      TEXT NOT NULL DEFAULT '',
    traceparent   TEXT NOT NULL DEFAULT '',
    payload_json  JSONB NOT NULL,
    published_at  TIMESTAMPTZ,
    attempts      INT NOT NULL DEFAULT 0,
    last_error    TEXT NOT NULL DEFAULT '',
    claimed_until TIMESTAMPTZ,
    claim_token   TEXT NOT NULL DEFAULT '',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_promotion_outbox_pending_seq
    ON outbox_events (seq ASC)
    WHERE published_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_promotion_outbox_agg_pending_seq
    ON outbox_events (aggregate_id, seq ASC)
    WHERE published_at IS NULL;
