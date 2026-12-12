-- Per-shop AI assistant profile, FAQ knowledge base, preview conversations, usage conversation link,
-- and first_response_at on handoff tickets.
CREATE TABLE IF NOT EXISTS assistant_shop_profiles (
    shop_id TEXT PRIMARY KEY,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    display_name TEXT NOT NULL DEFAULT '',
    greeting TEXT NOT NULL DEFAULT '',
    tone TEXT NOT NULL DEFAULT 'formal' CHECK (tone IN ('formal', 'friendly')),
    starter_prompts JSONB NOT NULL DEFAULT '[]'::jsonb,
    handoff_preset_topics JSONB NOT NULL DEFAULT '[]'::jsonb,
    handoff_custom_topics JSONB NOT NULL DEFAULT '[]'::jsonb,
    daily_cost_limit_vnd BIGINT NOT NULL DEFAULT 0 CHECK (daily_cost_limit_vnd >= 0),
    knowledge_disabled BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS assistant_shop_knowledge (
    id TEXT PRIMARY KEY,
    shop_id TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('shipping', 'returns', 'size', 'other')),
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    position INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_assistant_shop_knowledge_shop_pos
    ON assistant_shop_knowledge (shop_id, position ASC);

ALTER TABLE assistant_conversations
    ADD COLUMN IF NOT EXISTS is_preview BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_assistant_conversations_shop_preview_created
    ON assistant_conversations (shop_id, is_preview, created_at DESC);

ALTER TABLE assistant_usage_logs
    ADD COLUMN IF NOT EXISTS conversation_id TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_assistant_usage_logs_shop_created
    ON assistant_usage_logs (shop_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_assistant_usage_logs_conv_blocked
    ON assistant_usage_logs (conversation_id)
    WHERE conversation_id <> '' AND blocked_reason <> '';

ALTER TABLE assistant_handoff_tickets
    ADD COLUMN IF NOT EXISTS first_response_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_assistant_handoff_conv_created
    ON assistant_handoff_tickets (conversation_id, created_at DESC)
    WHERE conversation_id <> '';
