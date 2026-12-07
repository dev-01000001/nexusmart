-- Transactional outbox for reliable chat offline notification delivery (UC-B14).
-- Idempotent DDL so Migrate can safely run on every startup.

CREATE TABLE IF NOT EXISTS outbox_events (
    id             UUID PRIMARY KEY,
    seq            BIGSERIAL,
    aggregate_type TEXT NOT NULL,
    aggregate_id   TEXT NOT NULL,
    event_type     TEXT NOT NULL,
    payload_json   JSONB NOT NULL,
    trace_id       TEXT NOT NULL DEFAULT '',
    traceparent    TEXT NOT NULL DEFAULT '',
    attempts       INT NOT NULL DEFAULT 0,
    last_error     TEXT NOT NULL DEFAULT '',
    claim_token    TEXT NOT NULL DEFAULT '',
    claimed_until  TIMESTAMPTZ,
    published_at   TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_outbox_unpublished_seq
    ON outbox_events (seq ASC)
    WHERE published_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_chat_outbox_aggregate_unpublished_seq
    ON outbox_events (aggregate_id, seq ASC)
    WHERE published_at IS NULL;
