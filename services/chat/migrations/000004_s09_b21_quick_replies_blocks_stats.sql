-- UC-S09 / UC-B21: quick replies on chat_shop_auto_replies, buyer blocking table,
-- and partial covering index for 30-day shop response stats.
-- Idempotent DDL so db.Migrate can safely run on every startup.

CREATE TABLE IF NOT EXISTS chat_blocked_buyers (
    shop_id    TEXT NOT NULL,
    buyer_id   TEXT NOT NULL,
    reason     TEXT NOT NULL DEFAULT '',
    blocked_by TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (shop_id, buyer_id)
);

CREATE INDEX IF NOT EXISTS idx_chat_blocked_buyers_shop_created
    ON chat_blocked_buyers (shop_id, created_at DESC, buyer_id ASC);

DO $$
DECLARE
    auto_tbl regclass;
    msg_tbl  regclass;
BEGIN
    PERFORM pg_advisory_xact_lock(742910004);

    auto_tbl := to_regclass('chat_shop_auto_replies');
    IF auto_tbl IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM pg_attribute
        WHERE attrelid = auto_tbl
          AND attname = 'quick_replies'
          AND attnum > 0
          AND NOT attisdropped
    ) THEN
        ALTER TABLE chat_shop_auto_replies
            ADD COLUMN IF NOT EXISTS quick_replies JSONB NOT NULL DEFAULT '[]'::jsonb;
    END IF;

    msg_tbl := to_regclass('chat_messages');
    IF msg_tbl IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM pg_index i
        JOIN pg_class idx ON idx.oid = i.indexrelid
        WHERE i.indrelid = msg_tbl
          AND idx.relname = 'idx_chat_messages_conv_human_seq'
    ) THEN
        CREATE INDEX IF NOT EXISTS idx_chat_messages_conv_human_seq
            ON chat_messages (conversation_id, seq ASC)
            INCLUDE (sender_role, created_at)
            WHERE is_auto_reply = FALSE;
    END IF;
END
$$;
