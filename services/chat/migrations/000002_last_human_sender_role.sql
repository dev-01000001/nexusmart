-- Track the sender role of the latest non-auto-reply (human) message so seller
-- "Unreplied" filtering (unreplied_only=true) is not cleared by automated replies.
-- Idempotent DDL + backfill so Migrate can safely run on every startup.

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

CREATE INDEX IF NOT EXISTS idx_chat_conversations_shop_unreplied
    ON chat_conversations (shop_id, COALESCE(last_message_at, created_at) DESC)
    WHERE last_human_sender_role = 'buyer';
