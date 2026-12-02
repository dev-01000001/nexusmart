-- Track the sender role of the latest non-auto-reply (human) message so seller
-- "Unreplied" filtering (unreplied_only=true) is not cleared by automated replies.
-- Serialized with a transaction-scoped advisory lock and guarded via pg_attribute /
-- pg_index against to_regclass('chat_conversations') so concurrent replica startups
-- and non-default search_path configurations stay safe and idempotent (one-time backfill).

DO $$
DECLARE
    tbl_oid regclass;
BEGIN
    PERFORM pg_advisory_xact_lock(742910002);

    tbl_oid := to_regclass('chat_conversations');
    IF tbl_oid IS NULL THEN
        RETURN;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_attribute
        WHERE attrelid = tbl_oid
          AND attname = 'last_human_sender_role'
          AND attnum > 0
          AND NOT attisdropped
    ) THEN
        ALTER TABLE chat_conversations
            ADD COLUMN IF NOT EXISTS last_human_sender_role TEXT NOT NULL DEFAULT '';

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
        FROM pg_index i
        JOIN pg_class idx ON idx.oid = i.indexrelid
        WHERE i.indrelid = tbl_oid
          AND idx.relname = 'idx_chat_conversations_shop_unreplied'
    ) THEN
        CREATE INDEX IF NOT EXISTS idx_chat_conversations_shop_unreplied
            ON chat_conversations (shop_id, COALESCE(last_message_at, created_at) DESC)
            WHERE last_human_sender_role = 'buyer';
    END IF;
END
$$;
