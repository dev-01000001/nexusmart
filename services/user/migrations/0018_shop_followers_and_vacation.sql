-- 0018_shop_followers_and_vacation.sql: UC-B21 shop followers and vacation mode.

CREATE TABLE IF NOT EXISTS shop_followers (
    shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (shop_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_shop_followers_user_id
    ON shop_followers (user_id, created_at DESC);

ALTER TABLE shops
    ADD COLUMN IF NOT EXISTS vacation_mode BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE shops
    ADD COLUMN IF NOT EXISTS vacation_message TEXT NOT NULL DEFAULT '';

ALTER TABLE shops
    ADD COLUMN IF NOT EXISTS vacation_until TIMESTAMPTZ;
