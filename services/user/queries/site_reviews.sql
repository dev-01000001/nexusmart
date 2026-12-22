-- name: ListSitePublishRules :many
SELECT * FROM site_publish_rules
ORDER BY rule;

-- name: UpdateSitePublishRule :one
UPDATE site_publish_rules
SET enabled = $2,
    required_approvals = $3,
    lookback_days = $4,
    updated_by = $5,
    updated_at = NOW()
WHERE rule = $1
RETURNING *;

-- name: CountShopContentViolationsSince :one
SELECT COUNT(*)::bigint
FROM shop_violations
WHERE shop_id = $1
  AND kind IN ('PROHIBITED_CATEGORY_PRODUCT', 'PRICE_INFLATION')
  AND created_at >= $2;

-- name: CreateSitePublishReview :one
INSERT INTO site_publish_reviews (
    id, site_id, shop_id, kind, page_id, version_id, snapshot, note, reasons, required_approvals, submitted_by
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11
)
RETURNING *;

-- name: GetSitePublishReview :one
SELECT * FROM site_publish_reviews
WHERE id = $1;

-- name: GetSitePublishReviewForUpdate :one
SELECT * FROM site_publish_reviews
WHERE id = $1
FOR UPDATE;

-- name: CloseSitePublishReview :one
UPDATE site_publish_reviews
SET status = $2,
    closed_reason = $3,
    closed_at = NOW()
WHERE id = $1 AND status = 'PENDING'
RETURNING *;

-- name: CancelPendingSiteReview :execrows
UPDATE site_publish_reviews
SET status = 'CANCELLED',
    closed_at = NOW()
WHERE site_id = $1 AND kind <> 'PAGE' AND status = 'PENDING';

-- name: CancelPendingPageReview :execrows
UPDATE site_publish_reviews
SET status = 'CANCELLED',
    closed_at = NOW()
WHERE page_id = sqlc.arg(page_id)::uuid AND kind = 'PAGE' AND status = 'PENDING';

-- name: UpsertSitePublishDecision :one
-- A reviewer who approved may still reject while the request waits for the second approval.
INSERT INTO site_publish_review_decisions (
    review_id, decided_by, decision, reason
) VALUES (
    $1, $2, $3, $4
)
ON CONFLICT (review_id, decided_by) DO UPDATE SET
    decision = EXCLUDED.decision,
    reason = EXCLUDED.reason,
    created_at = NOW()
RETURNING *;

-- name: ListSitePublishDecisions :many
SELECT * FROM site_publish_review_decisions
WHERE review_id = $1
ORDER BY created_at, decided_by;

-- name: GetLatestSiteReview :one
SELECT * FROM site_publish_reviews
WHERE site_id = $1 AND kind <> 'PAGE'
ORDER BY created_at DESC, id
LIMIT 1;

-- name: ListLatestPageReviews :many
SELECT DISTINCT ON (page_id) * FROM site_publish_reviews
WHERE shop_id = $1 AND kind = 'PAGE'
ORDER BY page_id, created_at DESC, id;

-- name: ListSitePublishReviews :many
-- Waiting requests come first, oldest on top; closed ones follow, newest on top.
SELECT
    sqlc.embed(r),
    sh.name AS shop_name,
    s.subdomain,
    (SELECT COUNT(*) FROM site_publish_review_decisions d
     WHERE d.review_id = r.id AND d.decision = 'APPROVE')::int AS approval_count
FROM site_publish_reviews r
JOIN sites s ON s.id = r.site_id
JOIN shops sh ON sh.id = r.shop_id
WHERE (sqlc.arg(status)::text = '' OR r.status = sqlc.arg(status)::text)
ORDER BY CASE WHEN r.status = 'PENDING' THEN r.created_at END ASC NULLS LAST, r.created_at DESC, r.id
LIMIT sqlc.arg(page_limit) OFFSET sqlc.arg(page_offset);

-- name: CountSitePublishReviews :one
SELECT COUNT(*)::bigint
FROM site_publish_reviews r
WHERE (sqlc.arg(status)::text = '' OR r.status = sqlc.arg(status)::text);
