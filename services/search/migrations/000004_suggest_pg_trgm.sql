-- Enable pg_trgm for typo-tolerant category and shop suggestions (UC-B12).
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS idx_search_categories_name_folded_trgm
    ON search_categories USING GIN (name_folded gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_search_shops_name_folded_trgm
    ON search_shops USING GIN (name_folded gin_trgm_ops);
