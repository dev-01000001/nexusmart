-- UC-AI11: Admin-managed policy documents persisted in DB and merged into RAG (DB wins by slug).
CREATE TABLE IF NOT EXISTS assistant_policy_docs (
    slug          TEXT PRIMARY KEY,
    title         TEXT NOT NULL,
    body_markdown TEXT NOT NULL,
    updated_by    TEXT NOT NULL DEFAULT '',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_assistant_policy_docs_updated
    ON assistant_policy_docs (updated_at DESC);

-- UC-AI12: Transactional outbox for assistant.handoff.{created,assigned,closed} events.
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

CREATE INDEX IF NOT EXISTS idx_assistant_outbox_unpublished_seq
    ON outbox_events (seq ASC)
    WHERE published_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_assistant_outbox_aggregate_unpublished_seq
    ON outbox_events (aggregate_id, seq ASC)
    WHERE published_at IS NULL;

-- UC-AI13: Record prompt_version and model on assistant_feedback for quality stats aggregation.
ALTER TABLE assistant_feedback
    ADD COLUMN IF NOT EXISTS prompt_version TEXT NOT NULL DEFAULT '';

ALTER TABLE assistant_feedback
    ADD COLUMN IF NOT EXISTS model TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_assistant_feedback_created_version_model
    ON assistant_feedback (created_at DESC, prompt_version, model);
