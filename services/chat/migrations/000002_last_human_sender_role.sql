-- Track the sender role of the latest non-auto-reply (human) message so seller
-- "Unreplied" filtering (unreplied_only=true) is not cleared by automated replies.
-- Wrapped in a PL/pgSQL guard so repeated startup Migrate() calls perform only
-- catalog checks once the column and partial index already exist (avoiding an
-- ACCESS EXCLUSIVE table lock and repeated full-table backfill scans).

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND table_name = 'chat_conversations'
          AND column_name = 'last_human_sender_role'
    ) THEN
        ALTER TABLE chat_conversations
            ADD COLUMN last_human_sender_role TEXT NOT NULL DEFAULT '';

        UPDATE chat_conversations c
        SET last_human_sender_role = COALESCE(
            (
                SELECT m.sender_role
                FROM chat_messages m
                WHERE m.conversation_id = c.id
                  AND m.is_auto_reply = FALSE
                ORDER BY m.seq DESC
                LIMIT 1
            ),
            ''
        )
        WHERE c.last_human_sender_role = ''
          AND EXISTS (
              SELECT 1
              FROM chat_messages m
              WHERE m.conversation_id = c.id
                AND m.is_auto_reply = FALSE
          );
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_indexes
        WHERE schemaname = current_schema()
          AND tablename = 'chat_conversations'
          AND indexname = 'idx_chat_conversations_shop_unreplied'
    ) THEN
        CREATE INDEX idx_chat_conversations_shop_unreplied
            ON chat_conversations (shop_id, COALESCE(last_message_at, created_at) DESC)
            WHERE last_human_sender_role = 'buyer';
    END IF;
END
$$;
