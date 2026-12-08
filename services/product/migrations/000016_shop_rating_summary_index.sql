-- 000016_shop_rating_summary_index.sql:
-- UC-B21: Partial covering index for GetShopRatingSummary across all published reviews of a shop.

CREATE INDEX IF NOT EXISTS idx_product_reviews_shop_published_rating
    ON product_reviews (shop_id, rating)
    WHERE status = 'PUBLISHED';
