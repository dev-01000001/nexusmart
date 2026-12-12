-- Track the latest automated greeting timestamp per conversation so greeting
-- auto-replies fire at most once per 24-hour sliding window independently of
-- cooldown_minutes (keyword/offline auto-replies keep using last_auto_reply_at).
-- Serialized with a transaction-scoped advisory lock and guarded via pg_attribute
-- against to_regclass('chat_conversations') so concurrent replica startups and
-- repeated db.Migrate runs stay safe and idempotent (one-time backfill).

DO $$
DECLARE
    tbl_oid regclass;
BEGIN
    PERFORM pg_advisory_xact_lock(742910005);

    tbl_oid := to_regclass('chat_conversations');
    IF tbl_oid IS NULL THEN
        RETURN;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_attribute
        WHERE attrelid = tbl_oid
          AND attname = 'last_greeting_at'
          AND attnum > 0
          AND NOT attisdropped
    ) THEN
        ALTER TABLE chat_conversations
            ADD COLUMN IF NOT EXISTS last_greeting_at TIMESTAMPTZ;

        IF to_regclass('chat_messages') IS NOT NULL THEN
            UPDATE chat_conversations c
            SET last_greeting_at = sub.max_created_at
            FROM (
                SELECT conversation_id, MAX(created_at) AS max_created_at
                FROM chat_messages
                WHERE is_auto_reply = TRUE
                  AND metadata->>'trigger' = 'greeting'
                GROUP BY conversation_id
            ) sub
            WHERE c.id = sub.conversation_id
              AND c.last_greeting_at IS NULL;
        END IF;
    END IF;
END
$$;
