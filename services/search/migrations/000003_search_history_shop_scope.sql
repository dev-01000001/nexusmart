-- Scope buyer search_history strictly per (user_id, shop_id) so independent storefront sites
-- never leak search history across shops. Existing rows keep shop_id = ''.
ALTER TABLE search_history
    ADD COLUMN IF NOT EXISTS shop_id TEXT NOT NULL DEFAULT '';

ALTER TABLE search_history
    DROP CONSTRAINT IF EXISTS search_history_user_id_query_folded_key;

ALTER TABLE search_history
    ADD CONSTRAINT search_history_user_id_shop_id_query_folded_key
        UNIQUE (user_id, shop_id, query_folded);

DROP INDEX IF EXISTS idx_search_history_user_created;

CREATE INDEX IF NOT EXISTS idx_search_history_user_shop_created
    ON search_history (user_id, shop_id, created_at DESC);
