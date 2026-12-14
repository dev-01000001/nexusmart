-- 0021_refresh_token_expires_cap.sql: Cap rotated refresh token expiry for login-handoff sessions.

ALTER TABLE refresh_tokens
    ADD COLUMN IF NOT EXISTS expires_cap_at TIMESTAMPTZ;
