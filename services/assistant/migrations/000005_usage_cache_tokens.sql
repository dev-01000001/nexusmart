-- Vòng 3b: Record Anthropic prompt cache token counts on assistant_usage_logs.
ALTER TABLE assistant_usage_logs
    ADD COLUMN IF NOT EXISTS cache_creation_input_tokens INT NOT NULL DEFAULT 0;

ALTER TABLE assistant_usage_logs
    ADD COLUMN IF NOT EXISTS cache_read_input_tokens INT NOT NULL DEFAULT 0;
