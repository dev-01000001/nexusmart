-- Wave 2 (W2-B): Bộ sưu tập thủ công (MANUAL) & tự động (SMART) thuộc product_db.
CREATE TABLE IF NOT EXISTS shop_collections (
    id TEXT PRIMARY KEY,
    shop_id TEXT NOT NULL,
    title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
    slug TEXT NOT NULL CHECK (char_length(slug) BETWEEN 1 AND 80),
    description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 1000),
    cover_image_url TEXT NOT NULL DEFAULT '' CHECK (char_length(cover_image_url) <= 500),
    kind TEXT NOT NULL CHECK (kind IN ('MANUAL', 'SMART')),
    rules_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    sort_order TEXT NOT NULL DEFAULT 'MANUAL'
        CHECK (sort_order IN ('MANUAL', 'NEWEST', 'PRICE_ASC', 'PRICE_DESC', 'RATING_DESC')),
    is_visible BOOLEAN NOT NULL DEFAULT TRUE,
    position INT NOT NULL DEFAULT 0 CHECK (position >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (shop_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_shop_collections_shop_pos
    ON shop_collections (shop_id, position ASC, created_at DESC, id ASC);

CREATE INDEX IF NOT EXISTS idx_shop_collections_public_slug
    ON shop_collections (shop_id, slug)
    WHERE is_visible = TRUE;

CREATE TABLE IF NOT EXISTS shop_collection_products (
    collection_id TEXT NOT NULL REFERENCES shop_collections(id) ON DELETE CASCADE,
    product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    position INT NOT NULL DEFAULT 0 CHECK (position >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (collection_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_shop_collection_products_pos
    ON shop_collection_products (collection_id, position ASC, product_id ASC);

CREATE INDEX IF NOT EXISTS idx_shop_collection_products_product
    ON shop_collection_products (product_id);
