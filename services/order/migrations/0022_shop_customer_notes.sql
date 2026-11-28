-- Wave 2 (W2-A): Index phục vụ tính gộp khách hàng khi đọc từ orders + bảng ghi chú/tag riêng.
CREATE INDEX IF NOT EXISTS idx_orders_shop_buyer_created
    ON orders (shop_id, buyer_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS shop_customer_notes (
    shop_id TEXT NOT NULL,
    buyer_id TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 2000),
    tags TEXT[] NOT NULL DEFAULT '{}'::text[] CHECK (cardinality(tags) <= 20),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (shop_id, buyer_id)
);

CREATE INDEX IF NOT EXISTS idx_shop_customer_notes_tags
    ON shop_customer_notes USING GIN (tags);
