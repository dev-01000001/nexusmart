-- UC-SHIP08: Track buyer-borne return shipping fees deducted from sub-order escrow so
-- refund caps, partial-return escrow settlements, and full-return allocation status
-- transitions stay strictly balanced without negative liability balances.

ALTER TABLE payment_shop_allocations
    ADD COLUMN IF NOT EXISTS buyer_return_fee_vnd BIGINT NOT NULL DEFAULT 0
        CHECK (buyer_return_fee_vnd >= 0);
