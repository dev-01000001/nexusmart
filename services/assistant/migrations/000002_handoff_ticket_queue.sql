-- UC-AI12: CSKH support ticket queue fields (assignment, resolution note, lifecycle timestamps).
ALTER TABLE assistant_handoff_tickets
    ADD COLUMN IF NOT EXISTS assigned_to TEXT NOT NULL DEFAULT '';

ALTER TABLE assistant_handoff_tickets
    ADD COLUMN IF NOT EXISTS resolution_note TEXT NOT NULL DEFAULT '';

ALTER TABLE assistant_handoff_tickets
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE assistant_handoff_tickets
    ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_assistant_handoff_status_created
    ON assistant_handoff_tickets (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_assistant_handoff_assigned_created
    ON assistant_handoff_tickets (assigned_to, created_at DESC)
    WHERE assigned_to <> '';
