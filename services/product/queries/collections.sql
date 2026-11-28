-- Wave 2 (W2-B): shop collections (MANUAL & SMART). SMART rules are evaluated here in SQL.
-- Public visibility filter for products (contract §3.2): same shop, not deleted, shop not suspended,
-- status APPROVED / OUT_OF_STOCK.

-- name: LockShopCollections :exec
SELECT pg_advisory_xact_lock(1937010548, hashtext(sqlc.arg(shop_id)::text));

-- name: CountShopCollections :one
SELECT COUNT(*)::bigint AS cnt
FROM shop_collections
WHERE shop_id = sqlc.arg(shop_id)::text;

-- name: CreateShopCollection :one
INSERT INTO shop_collections (
    id, shop_id, title, slug, description, cover_image_url, kind, rules_json, sort_order, is_visible, position
) VALUES (
    sqlc.arg(id)::text,
    sqlc.arg(shop_id)::text,
    sqlc.arg(title)::text,
    sqlc.arg(slug)::text,
    sqlc.arg(description)::text,
    sqlc.arg(cover_image_url)::text,
    sqlc.arg(kind)::text,
    sqlc.arg(rules_json)::jsonb,
    sqlc.arg(sort_order)::text,
    sqlc.arg(is_visible)::bool,
    sqlc.arg(position)::int
)
RETURNING *;

-- name: GetShopCollectionByID :one
SELECT *
FROM shop_collections
WHERE id = sqlc.arg(id)::text;

-- name: GetShopCollectionByIDForUpdate :one
SELECT *
FROM shop_collections
WHERE id = sqlc.arg(id)::text
FOR UPDATE;

-- name: GetShopCollectionBySlug :one
SELECT *
FROM shop_collections
WHERE shop_id = sqlc.arg(shop_id)::text
  AND slug = sqlc.arg(slug)::text;

-- name: UpdateShopCollection :one
UPDATE shop_collections
SET title = sqlc.arg(title)::text,
    slug = sqlc.arg(slug)::text,
    description = sqlc.arg(description)::text,
    cover_image_url = sqlc.arg(cover_image_url)::text,
    rules_json = sqlc.arg(rules_json)::jsonb,
    sort_order = sqlc.arg(sort_order)::text,
    is_visible = sqlc.arg(is_visible)::bool,
    position = sqlc.arg(position)::int,
    updated_at = NOW()
WHERE id = sqlc.arg(id)::text
  AND shop_id = sqlc.arg(shop_id)::text
RETURNING *;

-- name: TouchShopCollection :exec
UPDATE shop_collections
SET updated_at = NOW()
WHERE id = sqlc.arg(id)::text;

-- name: DeleteShopCollection :execrows
DELETE FROM shop_collections
WHERE id = sqlc.arg(id)::text
  AND shop_id = sqlc.arg(shop_id)::text;

-- name: DeleteShopCollectionProducts :exec
DELETE FROM shop_collection_products
WHERE collection_id = sqlc.arg(collection_id)::text;

-- name: InsertShopCollectionProducts :exec
INSERT INTO shop_collection_products (collection_id, product_id, position)
SELECT sqlc.arg(collection_id)::text, t.product_id, (t.ord - 1)::int
FROM unnest(sqlc.arg(product_ids)::text[]) WITH ORDINALITY AS t(product_id, ord);

-- name: ListShopCollectionManualProductIDs :many
SELECT product_id
FROM shop_collection_products
WHERE collection_id = sqlc.arg(collection_id)::text
ORDER BY position ASC, product_id ASC;

-- name: CountShopOwnedProducts :one
SELECT COUNT(*)::bigint AS cnt
FROM products
WHERE shop_id = sqlc.arg(shop_id)::text
  AND deleted_at IS NULL
  AND id = ANY(sqlc.arg(product_ids)::text[]);

-- name: CountShopCollectionsFiltered :one
SELECT COUNT(*)::bigint AS cnt
FROM shop_collections
WHERE shop_id = sqlc.arg(shop_id)::text
  AND (sqlc.arg(include_hidden)::bool OR is_visible = TRUE)
  AND (sqlc.arg(keyword)::text = '' OR title ILIKE '%' || sqlc.arg(keyword)::text || '%' ESCAPE '\');

-- name: ListShopCollectionsFiltered :many
SELECT *
FROM shop_collections
WHERE shop_id = sqlc.arg(shop_id)::text
  AND (sqlc.arg(include_hidden)::bool OR is_visible = TRUE)
  AND (sqlc.arg(keyword)::text = '' OR title ILIKE '%' || sqlc.arg(keyword)::text || '%' ESCAPE '\')
ORDER BY position ASC, created_at DESC, id ASC
LIMIT sqlc.arg(limit_val)::int
OFFSET sqlc.arg(offset_val)::int;

-- name: CountShopCollectionProducts :many
-- Publicly visible product count per collection (MANUAL: listed products; SMART: rule matches).
WITH RECURSIVE coll AS (
    SELECT c.id, c.shop_id, c.kind,
           COALESCE((c.rules_json ->> 'match') = 'ANY', FALSE) AS match_any,
           CASE WHEN jsonb_typeof(c.rules_json -> 'category_ids') = 'array'
                THEN c.rules_json -> 'category_ids' ELSE '[]'::jsonb END AS category_ids,
           COALESCE((c.rules_json ->> 'min_price_vnd')::bigint, 0) AS min_price_vnd,
           COALESCE((c.rules_json ->> 'max_price_vnd')::bigint, 0) AS max_price_vnd,
           COALESCE((c.rules_json ->> 'in_stock_only')::boolean, FALSE) AS in_stock_only
    FROM shop_collections c
    WHERE c.id = ANY(sqlc.arg(collection_ids)::text[])
),
cat_tree AS (
    SELECT coll.id AS collection_id, jsonb_array_elements_text(coll.category_ids) AS category_id
    FROM coll
    WHERE coll.kind = 'SMART'
    UNION
    SELECT ct.collection_id, child.id
    FROM categories child
    JOIN cat_tree ct ON child.parent_id = ct.category_id
),
matched AS (
    SELECT coll.id AS collection_id, cp.product_id
    FROM coll
    JOIN shop_collection_products cp ON cp.collection_id = coll.id
    WHERE coll.kind = 'MANUAL'
    UNION ALL
    SELECT coll.id AS collection_id, p.id AS product_id
    FROM coll
    JOIN products p ON p.shop_id = coll.shop_id
    WHERE coll.kind = 'SMART'
      AND p.deleted_at IS NULL
      AND CASE WHEN coll.match_any THEN
            (jsonb_array_length(coll.category_ids) > 0
              AND EXISTS (SELECT 1 FROM cat_tree ct WHERE ct.collection_id = coll.id AND ct.category_id = p.category_id))
            OR ((coll.min_price_vnd > 0 OR coll.max_price_vnd > 0)
              AND EXISTS (
                SELECT 1 FROM skus s
                WHERE s.product_id = p.id
                  AND s.status <> 'INACTIVE'
                  AND (coll.min_price_vnd <= 0 OR s.price_vnd >= coll.min_price_vnd)
                  AND (coll.max_price_vnd <= 0 OR s.price_vnd <= coll.max_price_vnd)))
            OR (coll.in_stock_only
              AND p.status = 'APPROVED'
              AND EXISTS (
                SELECT 1 FROM skus s
                WHERE s.product_id = p.id
                  AND s.status = 'ACTIVE'
                  AND (s.stock - s.reserved_stock - s.flash_sale_reserved_stock) > 0))
          ELSE
            (jsonb_array_length(coll.category_ids) = 0
              OR EXISTS (SELECT 1 FROM cat_tree ct WHERE ct.collection_id = coll.id AND ct.category_id = p.category_id))
            AND ((coll.min_price_vnd <= 0 AND coll.max_price_vnd <= 0)
              OR EXISTS (
                SELECT 1 FROM skus s
                WHERE s.product_id = p.id
                  AND s.status <> 'INACTIVE'
                  AND (coll.min_price_vnd <= 0 OR s.price_vnd >= coll.min_price_vnd)
                  AND (coll.max_price_vnd <= 0 OR s.price_vnd <= coll.max_price_vnd)))
            AND (NOT coll.in_stock_only
              OR (p.status = 'APPROVED'
                AND EXISTS (
                  SELECT 1 FROM skus s
                  WHERE s.product_id = p.id
                    AND s.status = 'ACTIVE'
                    AND (s.stock - s.reserved_stock - s.flash_sale_reserved_stock) > 0)))
          END
)
SELECT m.collection_id::text AS collection_id, COUNT(*)::int AS product_count
FROM matched m
JOIN coll ON coll.id = m.collection_id
JOIN products p ON p.id = m.product_id
WHERE p.shop_id = coll.shop_id
  AND p.deleted_at IS NULL
  AND p.shop_suspended = FALSE
  AND p.status IN ('APPROVED', 'OUT_OF_STOCK')
GROUP BY m.collection_id;

-- name: ListShopCollectionProducts :many
-- Publicly visible products of one collection. sort_by: manual | newest | price_asc | price_desc | rating_desc.
WITH RECURSIVE coll AS (
    SELECT c.id, c.shop_id, c.kind,
           COALESCE((c.rules_json ->> 'match') = 'ANY', FALSE) AS match_any,
           CASE WHEN jsonb_typeof(c.rules_json -> 'category_ids') = 'array'
                THEN c.rules_json -> 'category_ids' ELSE '[]'::jsonb END AS category_ids,
           COALESCE((c.rules_json ->> 'min_price_vnd')::bigint, 0) AS min_price_vnd,
           COALESCE((c.rules_json ->> 'max_price_vnd')::bigint, 0) AS max_price_vnd,
           COALESCE((c.rules_json ->> 'in_stock_only')::boolean, FALSE) AS in_stock_only
    FROM shop_collections c
    WHERE c.id = sqlc.arg(collection_id)::text
),
cat_tree AS (
    SELECT coll.id AS collection_id, jsonb_array_elements_text(coll.category_ids) AS category_id
    FROM coll
    WHERE coll.kind = 'SMART'
    UNION
    SELECT ct.collection_id, child.id
    FROM categories child
    JOIN cat_tree ct ON child.parent_id = ct.category_id
),
matched AS (
    SELECT cp.product_id, cp.position AS manual_position
    FROM coll
    JOIN shop_collection_products cp ON cp.collection_id = coll.id
    WHERE coll.kind = 'MANUAL'
    UNION ALL
    SELECT p.id AS product_id, 0 AS manual_position
    FROM coll
    JOIN products p ON p.shop_id = coll.shop_id
    WHERE coll.kind = 'SMART'
      AND p.deleted_at IS NULL
      AND CASE WHEN coll.match_any THEN
            (jsonb_array_length(coll.category_ids) > 0
              AND EXISTS (SELECT 1 FROM cat_tree ct WHERE ct.collection_id = coll.id AND ct.category_id = p.category_id))
            OR ((coll.min_price_vnd > 0 OR coll.max_price_vnd > 0)
              AND EXISTS (
                SELECT 1 FROM skus s
                WHERE s.product_id = p.id
                  AND s.status <> 'INACTIVE'
                  AND (coll.min_price_vnd <= 0 OR s.price_vnd >= coll.min_price_vnd)
                  AND (coll.max_price_vnd <= 0 OR s.price_vnd <= coll.max_price_vnd)))
            OR (coll.in_stock_only
              AND p.status = 'APPROVED'
              AND EXISTS (
                SELECT 1 FROM skus s
                WHERE s.product_id = p.id
                  AND s.status = 'ACTIVE'
                  AND (s.stock - s.reserved_stock - s.flash_sale_reserved_stock) > 0))
          ELSE
            (jsonb_array_length(coll.category_ids) = 0
              OR EXISTS (SELECT 1 FROM cat_tree ct WHERE ct.collection_id = coll.id AND ct.category_id = p.category_id))
            AND ((coll.min_price_vnd <= 0 AND coll.max_price_vnd <= 0)
              OR EXISTS (
                SELECT 1 FROM skus s
                WHERE s.product_id = p.id
                  AND s.status <> 'INACTIVE'
                  AND (coll.min_price_vnd <= 0 OR s.price_vnd >= coll.min_price_vnd)
                  AND (coll.max_price_vnd <= 0 OR s.price_vnd <= coll.max_price_vnd)))
            AND (NOT coll.in_stock_only
              OR (p.status = 'APPROVED'
                AND EXISTS (
                  SELECT 1 FROM skus s
                  WHERE s.product_id = p.id
                    AND s.status = 'ACTIVE'
                    AND (s.stock - s.reserved_stock - s.flash_sale_reserved_stock) > 0)))
          END
)
SELECT p.id, p.shop_id, p.category_id, p.name, p.description, p.images, p.status,
       p.rejection_reason, p.min_price_vnd, p.max_price_vnd, p.deleted_at, p.created_at, p.updated_at,
       p.slug, p.search_text, p.rating_sum, p.review_count, p.flagged_keywords, p.first_approved_at, p.shop_suspended
FROM matched m
JOIN products p ON p.id = m.product_id
JOIN coll ON coll.shop_id = p.shop_id
WHERE p.deleted_at IS NULL
  AND p.shop_suspended = FALSE
  AND p.status IN ('APPROVED', 'OUT_OF_STOCK')
ORDER BY
  CASE WHEN sqlc.arg(sort_by)::text = 'manual' THEN m.manual_position END ASC,
  CASE WHEN sqlc.arg(sort_by)::text = 'price_asc' THEN p.min_price_vnd END ASC,
  CASE WHEN sqlc.arg(sort_by)::text = 'price_desc' THEN p.max_price_vnd END DESC,
  CASE WHEN sqlc.arg(sort_by)::text = 'rating_desc' THEN
    CASE WHEN p.review_count > 0 THEN (p.rating_sum * 100 + p.review_count / 2) / p.review_count ELSE 0 END
  END DESC,
  CASE WHEN sqlc.arg(sort_by)::text = 'rating_desc' THEN p.review_count END DESC,
  p.created_at DESC,
  p.id DESC
LIMIT sqlc.arg(limit_val)::int
OFFSET sqlc.arg(offset_val)::int;
