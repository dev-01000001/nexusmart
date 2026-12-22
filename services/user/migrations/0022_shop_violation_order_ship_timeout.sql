-- 0022_shop_violation_order_ship_timeout.sql: allow ORDER_SHIP_TIMEOUT (order auto-cancelled without a shipment).

ALTER TABLE shop_violations
    DROP CONSTRAINT IF EXISTS shop_violations_kind_check;

ALTER TABLE shop_violations
    ADD CONSTRAINT shop_violations_kind_check
    CHECK (kind IN ('PROHIBITED_CATEGORY_PRODUCT', 'ORDER_CONFIRM_TIMEOUT', 'ORDER_SHIP_TIMEOUT', 'PRICE_INFLATION'));
