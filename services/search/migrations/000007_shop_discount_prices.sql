-- 000007_shop_discount_prices.sql:
-- UC-S18: store active shop-discount effective_price_vnd and original_price_vnd on product_embeddings
-- so search results, cards, price filters, and price sorting reflect active shop discount programs.

ALTER TABLE product_embeddings
    ADD COLUMN IF NOT EXISTS effective_price_vnd BIGINT NOT NULL DEFAULT 0 CHECK (effective_price_vnd >= 0);

ALTER TABLE product_embeddings
    ADD COLUMN IF NOT EXISTS original_price_vnd BIGINT NOT NULL DEFAULT 0 CHECK (original_price_vnd >= 0);

ALTER TABLE product_embeddings
    ADD COLUMN IF NOT EXISTS discount_updated_at TIMESTAMPTZ NOT NULL DEFAULT '1970-01-01T00:00:00Z';

CREATE INDEX IF NOT EXISTS idx_product_embeddings_public_effective_price
    ON product_embeddings (status, (CASE WHEN effective_price_vnd > 0 THEN effective_price_vnd ELSE min_price_vnd END))
    WHERE deleted = FALSE;
