-- Wave 2 (W2-A): khách hàng của cửa hàng, tính gộp khi đọc từ orders (không bảng tổng hợp).
-- ponytail: compute-on-read, trần ~100.000 đơn/cửa hàng; vượt ngưỡng mới tách bảng materialized shop_customers.
-- total_spent_vnd loại PENDING/CANCELLED/RETURNED và trừ refunded_vnd (khớp reports.go).

-- name: ListShopCustomers :many
WITH agg AS (
    SELECT buyer_id,
           COUNT(*)::int AS orders_count,
           (COUNT(*) FILTER (WHERE status = 'COMPLETED'))::int AS completed_orders_count,
           (COUNT(*) FILTER (WHERE status = 'CANCELLED'))::int AS cancelled_orders_count,
           (COUNT(*) FILTER (WHERE status = 'RETURNED'))::int AS returned_orders_count,
           COALESCE(SUM(GREATEST(0, total_payable_vnd - refunded_vnd))
               FILTER (WHERE status NOT IN ('PENDING', 'CANCELLED', 'RETURNED')), 0)::bigint AS total_spent_vnd,
           MIN(created_at)::timestamptz AS first_order_at,
           MAX(created_at)::timestamptz AS last_order_at
    FROM orders
    WHERE orders.shop_id = sqlc.arg(shop_id)::text
      AND (COALESCE(cardinality(sqlc.arg(buyer_ids)::text[]), 0) = 0 OR orders.buyer_id = ANY(sqlc.arg(buyer_ids)::text[]))
    GROUP BY buyer_id
), latest AS (
    SELECT DISTINCT ON (buyer_id) buyer_id,
           id AS last_order_id,
           order_code AS last_order_code,
           status AS last_order_status,
           shipping_address_json
    FROM orders
    WHERE orders.shop_id = sqlc.arg(shop_id)::text
      AND (COALESCE(cardinality(sqlc.arg(buyer_ids)::text[]), 0) = 0 OR orders.buyer_id = ANY(sqlc.arg(buyer_ids)::text[]))
    ORDER BY buyer_id, created_at DESC, id DESC
)
SELECT agg.buyer_id,
       agg.orders_count,
       agg.completed_orders_count,
       agg.cancelled_orders_count,
       agg.returned_orders_count,
       agg.total_spent_vnd,
       agg.first_order_at,
       agg.last_order_at,
       latest.last_order_id,
       latest.last_order_code,
       latest.last_order_status,
       latest.shipping_address_json,
       COALESCE(n.note, '')::text AS note,
       COALESCE(n.tags, '{}'::text[])::text[] AS tags,
       n.updated_at AS note_updated_at
FROM agg
JOIN latest ON latest.buyer_id = agg.buyer_id
LEFT JOIN shop_customer_notes n ON n.shop_id = sqlc.arg(shop_id)::text AND n.buyer_id = agg.buyer_id
WHERE (
        sqlc.arg(keyword_pattern)::text = ''
        OR COALESCE(latest.shipping_address_json->>'recipient_name', '') ILIKE sqlc.arg(keyword_pattern)::text ESCAPE '\'
        OR (
            sqlc.arg(phone_last4)::text <> ''
            AND RIGHT(regexp_replace(COALESCE(latest.shipping_address_json->>'recipient_phone', ''), '\D', '', 'g'), 4) = sqlc.arg(phone_last4)::text
        )
    )
  AND (sqlc.arg(tag)::text = '' OR sqlc.arg(tag)::text = ANY(COALESCE(n.tags, '{}'::text[])))
  AND agg.total_spent_vnd >= sqlc.arg(min_spent_vnd)::bigint
  AND agg.orders_count >= sqlc.arg(min_orders)::int
ORDER BY
    CASE WHEN sqlc.arg(sort_by)::text = 'total_spent_desc' THEN agg.total_spent_vnd END DESC NULLS LAST,
    CASE WHEN sqlc.arg(sort_by)::text = 'orders_count_desc' THEN agg.orders_count END DESC NULLS LAST,
    CASE WHEN sqlc.arg(sort_by)::text = 'first_order_desc' THEN agg.first_order_at END DESC NULLS LAST,
    agg.last_order_at DESC,
    agg.buyer_id ASC
LIMIT sqlc.arg(page_limit)::int OFFSET sqlc.arg(page_offset)::bigint;

-- name: CountShopCustomers :one
WITH agg AS (
    SELECT buyer_id,
           COUNT(*)::int AS orders_count,
           COALESCE(SUM(GREATEST(0, total_payable_vnd - refunded_vnd))
               FILTER (WHERE status NOT IN ('PENDING', 'CANCELLED', 'RETURNED')), 0)::bigint AS total_spent_vnd
    FROM orders
    WHERE orders.shop_id = sqlc.arg(shop_id)::text
      AND (COALESCE(cardinality(sqlc.arg(buyer_ids)::text[]), 0) = 0 OR orders.buyer_id = ANY(sqlc.arg(buyer_ids)::text[]))
    GROUP BY buyer_id
), latest AS (
    SELECT DISTINCT ON (buyer_id) buyer_id, shipping_address_json
    FROM orders
    WHERE orders.shop_id = sqlc.arg(shop_id)::text
      AND (COALESCE(cardinality(sqlc.arg(buyer_ids)::text[]), 0) = 0 OR orders.buyer_id = ANY(sqlc.arg(buyer_ids)::text[]))
    ORDER BY buyer_id, created_at DESC, id DESC
)
SELECT COUNT(*)::bigint
FROM agg
JOIN latest ON latest.buyer_id = agg.buyer_id
LEFT JOIN shop_customer_notes n ON n.shop_id = sqlc.arg(shop_id)::text AND n.buyer_id = agg.buyer_id
WHERE (
        sqlc.arg(keyword_pattern)::text = ''
        OR COALESCE(latest.shipping_address_json->>'recipient_name', '') ILIKE sqlc.arg(keyword_pattern)::text ESCAPE '\'
        OR (
            sqlc.arg(phone_last4)::text <> ''
            AND RIGHT(regexp_replace(COALESCE(latest.shipping_address_json->>'recipient_phone', ''), '\D', '', 'g'), 4) = sqlc.arg(phone_last4)::text
        )
    )
  AND (sqlc.arg(tag)::text = '' OR sqlc.arg(tag)::text = ANY(COALESCE(n.tags, '{}'::text[])))
  AND agg.total_spent_vnd >= sqlc.arg(min_spent_vnd)::bigint
  AND agg.orders_count >= sqlc.arg(min_orders)::int;

-- name: ListShopCustomerAvailableTags :many
SELECT DISTINCT t.tag::text AS tag
FROM shop_customer_notes n
CROSS JOIN LATERAL unnest(n.tags) AS t(tag)
WHERE n.shop_id = sqlc.arg(shop_id)::text
ORDER BY tag ASC
LIMIT 50;

-- name: GetShopCustomer :one
WITH agg AS (
    SELECT buyer_id,
           COUNT(*)::int AS orders_count,
           (COUNT(*) FILTER (WHERE status = 'COMPLETED'))::int AS completed_orders_count,
           (COUNT(*) FILTER (WHERE status = 'CANCELLED'))::int AS cancelled_orders_count,
           (COUNT(*) FILTER (WHERE status = 'RETURNED'))::int AS returned_orders_count,
           COALESCE(SUM(GREATEST(0, total_payable_vnd - refunded_vnd))
               FILTER (WHERE status NOT IN ('PENDING', 'CANCELLED', 'RETURNED')), 0)::bigint AS total_spent_vnd,
           MIN(created_at)::timestamptz AS first_order_at,
           MAX(created_at)::timestamptz AS last_order_at
    FROM orders
    WHERE orders.shop_id = sqlc.arg(shop_id)::text AND orders.buyer_id = sqlc.arg(buyer_id)::text
    GROUP BY buyer_id
), latest AS (
    SELECT buyer_id,
           id AS last_order_id,
           order_code AS last_order_code,
           status AS last_order_status,
           shipping_address_json
    FROM orders
    WHERE orders.shop_id = sqlc.arg(shop_id)::text AND orders.buyer_id = sqlc.arg(buyer_id)::text
    ORDER BY created_at DESC, id DESC
    LIMIT 1
)
SELECT agg.buyer_id,
       agg.orders_count,
       agg.completed_orders_count,
       agg.cancelled_orders_count,
       agg.returned_orders_count,
       agg.total_spent_vnd,
       agg.first_order_at,
       agg.last_order_at,
       latest.last_order_id,
       latest.last_order_code,
       latest.last_order_status,
       latest.shipping_address_json,
       COALESCE(n.note, '')::text AS note,
       COALESCE(n.tags, '{}'::text[])::text[] AS tags,
       n.updated_at AS note_updated_at
FROM agg
JOIN latest ON latest.buyer_id = agg.buyer_id
LEFT JOIN shop_customer_notes n ON n.shop_id = sqlc.arg(shop_id)::text AND n.buyer_id = agg.buyer_id;

-- name: ListShopCustomerOrders :many
SELECT id, order_code, status, total_payable_vnd, refunded_vnd, created_at
FROM orders
WHERE shop_id = sqlc.arg(shop_id)::text AND buyer_id = sqlc.arg(buyer_id)::text
ORDER BY created_at DESC, id DESC
LIMIT sqlc.arg(page_limit)::int OFFSET sqlc.arg(page_offset)::bigint;

-- name: ShopCustomerHasOrders :one
SELECT EXISTS (
    SELECT 1 FROM orders WHERE shop_id = sqlc.arg(shop_id)::text AND buyer_id = sqlc.arg(buyer_id)::text
)::boolean AS has_orders;

-- name: UpsertShopCustomerNotes :exec
INSERT INTO shop_customer_notes (shop_id, buyer_id, note, tags, updated_at)
VALUES (sqlc.arg(shop_id)::text, sqlc.arg(buyer_id)::text, sqlc.arg(note)::text, sqlc.arg(tags)::text[], NOW())
ON CONFLICT (shop_id, buyer_id) DO UPDATE SET
    note = CASE WHEN sqlc.arg(set_note)::boolean THEN EXCLUDED.note ELSE shop_customer_notes.note END,
    tags = CASE WHEN sqlc.arg(set_tags)::boolean THEN EXCLUDED.tags ELSE shop_customer_notes.tags END,
    updated_at = NOW();
