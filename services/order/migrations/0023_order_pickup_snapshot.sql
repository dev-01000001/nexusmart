-- Snapshot pickup location used for shipping fee calculation at checkout (UC-SHIP06 / review3 #2).
-- Backward-compatible: legacy orders default to empty strings and fall back to resolveShopPickupAddress.
ALTER TABLE orders
    ADD COLUMN IF NOT EXISTS pickup_province_code TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS pickup_ward_code TEXT NOT NULL DEFAULT '';
