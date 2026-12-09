-- 0020_shop_violation_price_inflation.sql: UC-S18 allow PRICE_INFLATION shop violation kind.

ALTER TABLE shop_violations
    DROP CONSTRAINT IF EXISTS shop_violations_kind_check;

ALTER TABLE shop_violations
    ADD CONSTRAINT shop_violations_kind_check
    CHECK (kind IN ('PROHIBITED_CATEGORY_PRODUCT', 'ORDER_CONFIRM_TIMEOUT', 'PRICE_INFLATION'));
