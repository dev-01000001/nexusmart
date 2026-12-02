-- Persist seller-borne promotion/discount amount (G - R) on payment_shop_allocations
-- derived from order.completed subtotal_vnd so seller ledger escrow_settle descriptions
-- explain both seller-borne promotions and platform fees (manager-10).
-- Forward-only, backward-compatible (DEFAULT 0; existing settled rows stay 0 without backfill).

ALTER TABLE payment_shop_allocations
    ADD COLUMN IF NOT EXISTS shop_discount_vnd BIGINT NOT NULL DEFAULT 0
    CHECK (shop_discount_vnd >= 0);
