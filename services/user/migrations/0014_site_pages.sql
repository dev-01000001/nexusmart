-- Wave 2 (W2-C): Một bảng site_pages duy nhất lưu cột nháp + cột đã xuất bản (không bảng versions).
CREATE TABLE IF NOT EXISTS site_pages (
    id UUID PRIMARY KEY,
    site_id UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    slug TEXT NOT NULL CHECK (char_length(slug) BETWEEN 1 AND 80),
    is_system BOOLEAN NOT NULL DEFAULT FALSE,
    status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED', 'HIDDEN')),
    draft_title TEXT NOT NULL CHECK (char_length(draft_title) BETWEEN 1 AND 120),
    draft_meta_title TEXT NOT NULL DEFAULT '' CHECK (char_length(draft_meta_title) <= 70),
    draft_meta_description TEXT NOT NULL DEFAULT '' CHECK (char_length(draft_meta_description) <= 160),
    draft_og_image_url TEXT NOT NULL DEFAULT '' CHECK (char_length(draft_og_image_url) <= 500),
    draft_blocks JSONB NOT NULL DEFAULT '[]'::jsonb,
    published_title TEXT NOT NULL DEFAULT '' CHECK (char_length(published_title) <= 120),
    published_meta_title TEXT NOT NULL DEFAULT '' CHECK (char_length(published_meta_title) <= 70),
    published_meta_description TEXT NOT NULL DEFAULT '' CHECK (char_length(published_meta_description) <= 160),
    published_og_image_url TEXT NOT NULL DEFAULT '' CHECK (char_length(published_og_image_url) <= 500),
    published_blocks JSONB NOT NULL DEFAULT '[]'::jsonb,
    published_by UUID NULL,
    published_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_site_pages_site_slug_lower
    ON site_pages (site_id, LOWER(slug));

CREATE INDEX IF NOT EXISTS idx_site_pages_site_status
    ON site_pages (site_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_site_pages_shop_id
    ON site_pages (shop_id);
