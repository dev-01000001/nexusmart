-- Replace full-table shop trigram and status indexes with targeted partial indexes (F-15):
-- 1. Partial GIN pg_trgm indexes matching SuggestActiveShops (status = 'ACTIVE' AND name <> ''),
--    with fastupdate = off so newly written rows go straight into the GIN tree instead of a
--    pending list that inflates Bitmap Index Scan cost.
-- 2. Partial covering B-tree index on (shop_id) WHERE status = 'SUSPENDED' for ListSuspendedShopIDs,
--    removing the full-table status index that the planner could abuse as a full scan for ACTIVE.
CREATE INDEX IF NOT EXISTS idx_search_shops_active_name_folded_trgm
    ON search_shops USING GIN (name_folded gin_trgm_ops)
    WITH (fastupdate = off)
    WHERE status = 'ACTIVE' AND name <> '';

CREATE INDEX IF NOT EXISTS idx_search_shops_active_slug_trgm
    ON search_shops USING GIN (slug gin_trgm_ops)
    WITH (fastupdate = off)
    WHERE status = 'ACTIVE' AND name <> '';

DROP INDEX IF EXISTS idx_search_shops_name_folded_trgm;
DROP INDEX IF EXISTS idx_search_shops_slug_trgm;

CREATE INDEX IF NOT EXISTS idx_search_shops_suspended_shop_id
    ON search_shops (shop_id)
    WHERE status = 'SUSPENDED';

DROP INDEX IF EXISTS idx_search_shops_status;

ALTER INDEX IF EXISTS idx_search_categories_name_folded_trgm SET (fastupdate = off);
ALTER INDEX IF EXISTS idx_search_categories_slug_trgm SET (fastupdate = off);
