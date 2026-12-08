-- 0016_shop_violations.sql: Idempotent shop violation log (UC-A02 prohibited category, UC-S04 48h confirm timeout).

CREATE TABLE IF NOT EXISTS shop_violations (
    id UUID PRIMARY KEY,
    shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('PROHIBITED_CATEGORY_PRODUCT', 'ORDER_CONFIRM_TIMEOUT')),
    ref_type TEXT NOT NULL,
    ref_id TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_by_service TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (kind, ref_id)
);

CREATE INDEX IF NOT EXISTS idx_shop_violations_shop_created
    ON shop_violations (shop_id, created_at DESC, id DESC);
