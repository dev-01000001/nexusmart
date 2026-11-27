-- Scope seller_payouts idempotency_key uniqueness per shop (SEC-07).
-- Forward-only migration: drop the global UNIQUE constraint from 0001_init.sql by its
-- deterministic PostgreSQL name (avoid scanning pg_constraint across concurrent schemas)
-- and add composite UNIQUE (shop_id, idempotency_key).

ALTER TABLE seller_payouts
    DROP CONSTRAINT IF EXISTS seller_payouts_idempotency_key_key;

ALTER TABLE seller_payouts
    ADD CONSTRAINT uq_seller_payouts_shop_idempotency_key
    UNIQUE (shop_id, idempotency_key);
