-- 0015_sessions_and_email_change.sql: UC-B19 active session tracking metadata on refresh_tokens.

ALTER TABLE refresh_tokens
    ADD COLUMN IF NOT EXISTS user_agent TEXT NOT NULL DEFAULT '';

ALTER TABLE refresh_tokens
    ADD COLUMN IF NOT EXISTS ip_address TEXT NOT NULL DEFAULT '';

ALTER TABLE refresh_tokens
    ADD COLUMN IF NOT EXISTS last_used_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_active
    ON refresh_tokens (user_id, last_used_at DESC)
    WHERE revoked_at IS NULL;
