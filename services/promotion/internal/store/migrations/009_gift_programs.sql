-- 009_gift_programs.sql: "Mua X tặng Y" programs. Free units are counted in PostgreSQL only
-- (gifted_count and promotion_user_usage kind 'GIFT'); there is no Redis counter to reconcile.

CREATE TABLE IF NOT EXISTS shop_gift_programs (
    id                  TEXT PRIMARY KEY,
    shop_id             TEXT NOT NULL,
    name                TEXT NOT NULL,
    starts_at           TIMESTAMPTZ NOT NULL,
    ends_at             TIMESTAMPTZ NOT NULL,
    ended_at            TIMESTAMPTZ,
    buy_quantity        INTEGER NOT NULL CHECK (buy_quantity > 0),
    gift_quantity       INTEGER NOT NULL CHECK (gift_quantity > 0),
    -- '' = the gift is the purchased SKU itself.
    gift_sku_id         TEXT NOT NULL DEFAULT '',
    min_order_vnd       BIGINT NOT NULL DEFAULT 0 CHECK (min_order_vnd >= 0),
    -- Limits in gift units; 0 = no limit.
    max_gifts_per_order INTEGER NOT NULL DEFAULT 0 CHECK (max_gifts_per_order >= 0),
    per_user_limit      INTEGER NOT NULL DEFAULT 0 CHECK (per_user_limit >= 0),
    total_limit         INTEGER NOT NULL DEFAULT 0 CHECK (total_limit >= 0),
    gifted_count        INTEGER NOT NULL DEFAULT 0 CHECK (gifted_count >= 0),
    rules_version       INTEGER NOT NULL DEFAULT 1,
    created_by          TEXT NOT NULL DEFAULT '',
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (ends_at > starts_at),
    CHECK (total_limit = 0 OR gifted_count <= total_limit)
);

CREATE INDEX IF NOT EXISTS idx_shop_gift_programs_shop_created
    ON shop_gift_programs (shop_id, created_at DESC);

CREATE TABLE IF NOT EXISTS shop_gift_program_skus (
    program_id TEXT NOT NULL REFERENCES shop_gift_programs(id) ON DELETE CASCADE,
    sku_id     TEXT NOT NULL,
    product_id TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (program_id, sku_id)
);

CREATE INDEX IF NOT EXISTS idx_shop_gift_program_skus_sku
    ON shop_gift_program_skus (sku_id);

ALTER TABLE promotion_reservations
    ADD COLUMN IF NOT EXISTS gift_items_json JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE promotion_user_usage
    DROP CONSTRAINT IF EXISTS promotion_user_usage_kind_check;
ALTER TABLE promotion_user_usage
    ADD CONSTRAINT promotion_user_usage_kind_check
    CHECK (kind IN ('VOUCHER', 'FLASH', 'SHOP_PROGRAM', 'GIFT'));
