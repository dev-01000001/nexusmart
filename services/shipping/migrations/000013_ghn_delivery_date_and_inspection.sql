-- GHN integration: the delivery date the carrier gave, and what the shop lets buyers do with a parcel before paying.
-- Idempotent.

-- NULL for shipments whose carrier gave no date; the service then estimates one from the route.
ALTER TABLE shipments
    ADD COLUMN IF NOT EXISTS expected_delivery_at TIMESTAMPTZ;

ALTER TABLE shop_shipping_settings
    ADD COLUMN IF NOT EXISTS inspection_policy TEXT NOT NULL DEFAULT 'VIEW_ONLY'
        CHECK (inspection_policy IN ('NOT_ALLOWED', 'VIEW_ONLY', 'TRY_ON'));
