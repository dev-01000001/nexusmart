-- UC-B26 / UC-A14 / UC-B22 / UC-A07:
-- 1) Address change prepaid surcharge & in-place update columns + AWAITING_SURCHARGE_PAYMENT state.
-- 2) Admin order lookup indexes (amount_vnd, order_code_prefix, buyer_phone_suffix).
-- 3) Non-cancelled buyer-shop order index for HasBuyerOrders (UC-B22).
-- 4) Flash sale item index on order_items for GetFlashSaleOrderStats (UC-A07).

ALTER TABLE orders
    ADD COLUMN IF NOT EXISTS pending_address_change_payment_id TEXT NOT NULL DEFAULT '';

ALTER TABLE order_address_changes
    ADD COLUMN IF NOT EXISTS shipment_updated_in_place BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS needs_surcharge_payment BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS surcharge_amount_vnd BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS surcharge_payment_id TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS surcharge_payment_method TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS surcharge_qr_url TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS surcharge_qr_code TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS surcharge_pay_url TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS surcharge_expires_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS surcharge_paid BOOLEAN NOT NULL DEFAULT FALSE;

DO $$
DECLARE
    cname TEXT;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_order_address_changes_surcharge_nonneg'
          AND conrelid = 'order_address_changes'::regclass
    ) THEN
        ALTER TABLE order_address_changes
            ADD CONSTRAINT chk_order_address_changes_surcharge_nonneg
            CHECK (surcharge_amount_vnd >= 0);
    END IF;

    -- Replace inline state CHECK constraint from 0021 to allow AWAITING_SURCHARGE_PAYMENT.
    FOR cname IN
        SELECT conname FROM pg_constraint
        WHERE conrelid = 'order_address_changes'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%state%'
    LOOP
        EXECUTE format('ALTER TABLE order_address_changes DROP CONSTRAINT %I', cname);
    END LOOP;

    ALTER TABLE order_address_changes
        ADD CONSTRAINT chk_order_address_changes_state
        CHECK (state IN (
            'OPEN',
            'AWAITING_SURCHARGE_PAYMENT',
            'SHIPMENT_CANCELLED',
            'COD_ADJUSTED',
            'APPLIED',
            'REVERTING_COD',
            'RESTORING_SHIPMENT',
            'COMPLETED',
            'ABORTED'
        ));
END $$;

CREATE INDEX IF NOT EXISTS idx_order_address_changes_surcharge_payment_id
    ON order_address_changes (surcharge_payment_id)
    WHERE surcharge_payment_id <> '';

-- UC-A14: Admin reconciliation order lookup indexes.
CREATE INDEX IF NOT EXISTS idx_orders_total_payable_created
    ON orders (total_payable_vnd, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_order_code_lower_prefix
    ON orders (LOWER(order_code) text_pattern_ops);

CREATE INDEX IF NOT EXISTS idx_orders_recipient_phone_last4
    ON orders ((RIGHT(regexp_replace(COALESCE(shipping_address_json->>'recipient_phone', ''), '[^0-9]', '', 'g'), 4)));

-- UC-B22: Fast non-cancelled buyer order existence check for new_user_only vouchers.
CREATE INDEX IF NOT EXISTS idx_orders_buyer_shop_active
    ON orders (buyer_id, shop_id)
    WHERE status <> 'CANCELLED';

-- UC-A07: Flash sale order stats lookup by flash_sale_item_id.
CREATE INDEX IF NOT EXISTS idx_order_items_flash_sale_item_id
    ON order_items (flash_sale_item_id)
    WHERE flash_sale_item_id <> '';
