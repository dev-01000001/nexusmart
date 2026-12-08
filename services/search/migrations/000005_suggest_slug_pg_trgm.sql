-- Add GIN pg_trgm indexes on slug columns so Suggest* OR predicates can use
-- Bitmap Index Scans across both name_folded and slug instead of Seq Scan (F-15).
CREATE INDEX IF NOT EXISTS idx_search_categories_slug_trgm
    ON search_categories USING GIN (slug gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_search_shops_slug_trgm
    ON search_shops USING GIN (slug gin_trgm_ops);
