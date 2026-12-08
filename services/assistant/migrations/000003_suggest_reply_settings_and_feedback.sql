-- UC-AI10: per-shop suggest-reply toggle (default ON) and suggestion outcome tracking.
CREATE TABLE IF NOT EXISTS assistant_shop_settings (
    shop_id TEXT PRIMARY KEY,
    suggest_reply_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS assistant_reply_suggestions (
    id TEXT PRIMARY KEY,
    shop_id TEXT NOT NULL,
    user_id TEXT NOT NULL DEFAULT '',
    conversation_id TEXT NOT NULL DEFAULT '',
    suggestion_count INT NOT NULL DEFAULT 0 CHECK (suggestion_count >= 0),
    outcome TEXT NOT NULL DEFAULT '' CHECK (outcome IN ('', 'accepted', 'edited', 'dismissed')),
    selected_option_id TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    decided_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_assistant_reply_suggestions_shop_created
    ON assistant_reply_suggestions (shop_id, created_at DESC);
