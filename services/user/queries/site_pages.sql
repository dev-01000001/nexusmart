-- name: CountSitePagesBySiteID :one
SELECT COUNT(*)::bigint FROM site_pages
WHERE site_id = $1;

-- name: CreateSitePage :one
INSERT INTO site_pages (
    id, site_id, shop_id, slug, is_system, status,
    draft_title, draft_meta_title, draft_meta_description, draft_og_image_url, draft_blocks
) VALUES (
    $1, $2, $3, $4, $5, 'DRAFT',
    $6, $7, $8, $9, $10
)
RETURNING *;

-- name: GetSitePageByShopAndID :one
SELECT * FROM site_pages
WHERE shop_id = $1 AND id = $2
LIMIT 1;

-- name: GetSitePageByShopAndIDForUpdate :one
SELECT * FROM site_pages
WHERE shop_id = $1 AND id = $2
LIMIT 1
FOR UPDATE;

-- name: GetSitePageByShopAndSlug :one
SELECT * FROM site_pages
WHERE shop_id = sqlc.arg(shop_id) AND LOWER(slug) = LOWER(sqlc.arg(slug)::text)
LIMIT 1;

-- name: ListSitePagesByShop :many
SELECT * FROM site_pages
WHERE shop_id = sqlc.arg(shop_id)
ORDER BY is_system DESC, created_at ASC, id ASC
LIMIT sqlc.arg(page_limit) OFFSET sqlc.arg(page_offset);

-- name: CountSitePagesByShop :one
SELECT COUNT(*)::bigint FROM site_pages
WHERE shop_id = $1;

-- name: UpdateSitePageDraft :one
UPDATE site_pages
SET slug = $3,
    draft_title = $4,
    draft_meta_title = $5,
    draft_meta_description = $6,
    draft_og_image_url = $7,
    draft_blocks = $8,
    updated_at = NOW()
WHERE shop_id = $1 AND id = $2
RETURNING *;

-- name: PublishSitePageDraft :one
UPDATE site_pages
SET status = 'PUBLISHED',
    published_title = draft_title,
    published_meta_title = draft_meta_title,
    published_meta_description = draft_meta_description,
    published_og_image_url = draft_og_image_url,
    published_blocks = draft_blocks,
    published_by = sqlc.arg(published_by),
    published_at = NOW(),
    updated_at = NOW()
WHERE shop_id = sqlc.arg(shop_id) AND id = sqlc.arg(id)
RETURNING *;

-- name: PublishSitePageSnapshot :one
-- Publishes reviewed content without touching draft_*, which the seller may have edited since.
UPDATE site_pages
SET status = 'PUBLISHED',
    published_title = sqlc.arg(title),
    published_meta_title = sqlc.arg(meta_title),
    published_meta_description = sqlc.arg(meta_description),
    published_og_image_url = sqlc.arg(og_image_url),
    published_blocks = sqlc.arg(blocks),
    published_by = sqlc.arg(published_by),
    published_at = NOW(),
    updated_at = NOW()
WHERE shop_id = sqlc.arg(shop_id) AND id = sqlc.arg(id)
RETURNING *;

-- name: HideSitePage :one
UPDATE site_pages
SET status = 'HIDDEN',
    updated_at = NOW()
WHERE shop_id = $1 AND id = $2
RETURNING *;

-- name: DeleteCustomSitePage :execrows
DELETE FROM site_pages
WHERE shop_id = $1 AND id = $2 AND is_system = FALSE;

-- name: GetPublicSitePageByHost :one
SELECT
    p.id,
    p.site_id,
    p.shop_id,
    p.slug,
    p.is_system,
    p.published_title,
    p.published_meta_title,
    p.published_meta_description,
    p.published_og_image_url,
    p.published_blocks,
    p.published_at,
    p.created_at,
    p.updated_at
FROM domains d
JOIN sites s ON s.id = d.site_id
JOIN shops sh ON sh.id = s.shop_id
JOIN site_pages p ON p.site_id = s.id
WHERE LOWER(d.host) = LOWER(sqlc.arg(host)::text)
  AND d.status = 'ACTIVE'
  AND s.status = 'PUBLISHED'
  AND s.published_version_id IS NOT NULL
  AND sh.status = 'ACTIVE'
  AND p.status = 'PUBLISHED'
  AND LOWER(p.slug) = LOWER(sqlc.arg(slug)::text)
LIMIT 1;

-- name: ListPublicSitePagesByHost :many
SELECT
    p.id,
    p.site_id,
    p.shop_id,
    p.slug,
    p.is_system,
    p.published_title,
    p.published_at,
    p.created_at,
    p.updated_at
FROM domains d
JOIN sites s ON s.id = d.site_id
JOIN shops sh ON sh.id = s.shop_id
JOIN site_pages p ON p.site_id = s.id
WHERE LOWER(d.host) = LOWER(sqlc.arg(host)::text)
  AND d.status = 'ACTIVE'
  AND s.status = 'PUBLISHED'
  AND s.published_version_id IS NOT NULL
  AND sh.status = 'ACTIVE'
  AND p.status = 'PUBLISHED'
ORDER BY p.is_system DESC, p.created_at ASC, p.id ASC;
