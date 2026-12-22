-- 0023_site_publish_reviews.sql: admin-configured review of storefront content before it goes live.

-- Four fixed rules. An enabled rule that matches sends the publish to review, except a BLOCK keyword,
-- which refuses it. No matching rule means the publish goes live at once.
CREATE TABLE IF NOT EXISTS site_publish_rules (
    rule TEXT PRIMARY KEY CHECK (rule IN ('KEYWORD', 'FIRST_PUBLISH', 'PAST_VIOLATION', 'ALL')),
    enabled BOOLEAN NOT NULL,
    required_approvals INT NOT NULL DEFAULT 1 CHECK (required_approvals BETWEEN 1 AND 2),
    lookback_days INT NOT NULL DEFAULT 90 CHECK (lookback_days BETWEEN 1 AND 365),
    updated_by UUID NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO site_publish_rules (rule, enabled, required_approvals) VALUES
    ('KEYWORD', TRUE, 1),
    ('FIRST_PUBLISH', TRUE, 1),
    ('PAST_VIOLATION', TRUE, 2),
    ('ALL', FALSE, 1)
ON CONFLICT (rule) DO NOTHING;

-- snapshot is the exact content submitted: approval publishes it, never the current draft.
CREATE TABLE IF NOT EXISTS site_publish_reviews (
    id UUID PRIMARY KEY,
    site_id UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('SITE', 'ROLLBACK', 'PAGE')),
    page_id UUID NULL,
    version_id UUID NULL REFERENCES site_versions(id),
    snapshot JSONB NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
    required_approvals INT NOT NULL CHECK (required_approvals BETWEEN 1 AND 2),
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
    submitted_by UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    closed_at TIMESTAMPTZ NULL,
    closed_reason TEXT NOT NULL DEFAULT '',
    CONSTRAINT chk_site_publish_review_target CHECK (
        (kind = 'PAGE') = (page_id IS NOT NULL) AND (kind = 'ROLLBACK') = (version_id IS NOT NULL)
    ),
    CONSTRAINT chk_site_publish_review_closed CHECK ((status = 'PENDING') = (closed_at IS NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_site_publish_reviews_one_pending_site
    ON site_publish_reviews (site_id) WHERE status = 'PENDING' AND kind <> 'PAGE';
CREATE UNIQUE INDEX IF NOT EXISTS idx_site_publish_reviews_one_pending_page
    ON site_publish_reviews (page_id) WHERE status = 'PENDING' AND kind = 'PAGE';
CREATE INDEX IF NOT EXISTS idx_site_publish_reviews_status_created
    ON site_publish_reviews (status, created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_site_publish_reviews_site_created
    ON site_publish_reviews (site_id, created_at DESC);

-- One row per reviewer: the primary key stops one person from counting as two approvals.
CREATE TABLE IF NOT EXISTS site_publish_review_decisions (
    review_id UUID NOT NULL REFERENCES site_publish_reviews(id) ON DELETE CASCADE,
    decided_by UUID NOT NULL,
    decision TEXT NOT NULL CHECK (decision IN ('APPROVE', 'REJECT')),
    reason TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (review_id, decided_by)
);
