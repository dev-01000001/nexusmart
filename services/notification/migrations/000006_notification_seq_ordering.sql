-- manager-09: Add monotonic sequence column for deterministic tie-breaking when notifications
-- share the same created_at (e.g., COD order.created and order.confirmed emitted in the same second).
-- Idempotent: notification re-runs all embedded .sql files on every startup.
-- Using explicit CREATE SEQUENCE IF NOT EXISTS + BIGINT DEFAULT nextval avoids orphan sequences
-- that PostgreSQL's ADD COLUMN IF NOT EXISTS ... BIGSERIAL can leave behind on repeated startups.
CREATE SEQUENCE IF NOT EXISTS notifications_seq_seq;

ALTER TABLE notifications
    ADD COLUMN IF NOT EXISTS seq BIGINT NOT NULL DEFAULT nextval('notifications_seq_seq');

ALTER SEQUENCE notifications_seq_seq OWNED BY notifications.seq;
