-- NexusMart AIOps Engine initial schema (ADR-0007 Part C: aiops_db)

CREATE TABLE deploy_events (
    id UUID PRIMARY KEY,
    service TEXT NOT NULL,
    version TEXT NOT NULL,
    image TEXT NOT NULL,
    deployed_at TIMESTAMPTZ NOT NULL,
    commit TEXT,
    has_db_migration BOOLEAN NOT NULL DEFAULT FALSE,
    marked_bad BOOLEAN NOT NULL DEFAULT FALSE,
    bad_reason TEXT,
    marked_bad_at TIMESTAMPTZ,
    bad_incident_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_deploy_events_service_deployed_at
    ON deploy_events (service, deployed_at DESC);

CREATE TABLE incidents (
    id UUID PRIMARY KEY,
    service TEXT NOT NULL,
    root_cause_service TEXT NOT NULL,
    category TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('open', 'resolved')),
    opened_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    resolved_at TIMESTAMPTZ,
    deploy_id UUID REFERENCES deploy_events(id) ON DELETE SET NULL,
    anomalies JSONB NOT NULL DEFAULT '[]'::jsonb,
    metrics_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    context JSONB NOT NULL DEFAULT '{}'::jsonb,
    rca_error TEXT,
    remediations JSONB NOT NULL DEFAULT '[]'::jsonb,
    correlated_alerts JSONB NOT NULL DEFAULT '[]'::jsonb,
    healthy_polls INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX idx_incidents_status_opened_at
    ON incidents (status, opened_at DESC);

CREATE INDEX idx_incidents_service_opened_at
    ON incidents (service, opened_at DESC);

CREATE INDEX idx_incidents_root_cause_status
    ON incidents (root_cause_service, status, opened_at DESC);

CREATE INDEX idx_incidents_deploy_id
    ON incidents (deploy_id)
    WHERE deploy_id IS NOT NULL;

CREATE TABLE rca_reports (
    id UUID PRIMARY KEY,
    incident_id UUID NOT NULL UNIQUE REFERENCES incidents(id) ON DELETE CASCADE,
    service TEXT NOT NULL,
    root_cause_service TEXT NOT NULL,
    category TEXT NOT NULL,
    has_rca BOOLEAN NOT NULL DEFAULT TRUE,
    summary TEXT NOT NULL DEFAULT '',
    confidence DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
    recommended_action JSONB,
    insufficient_data BOOLEAN NOT NULL DEFAULT FALSE,
    loki_url TEXT,
    tempo_url TEXT,
    feedback_correct BOOLEAN,
    feedback_note TEXT,
    feedback_submitted_at TIMESTAMPTZ,
    feedback_history JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_rca_reports_feedback_window
    ON rca_reports (feedback_submitted_at DESC)
    WHERE feedback_correct IS NOT NULL;

CREATE INDEX idx_rca_reports_service_feedback
    ON rca_reports (root_cause_service, feedback_submitted_at DESC)
    WHERE feedback_correct IS NOT NULL;

CREATE TABLE maintenance_windows (
    service TEXT PRIMARY KEY,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    reason TEXT NOT NULL DEFAULT '',
    set_at TIMESTAMPTZ NOT NULL,
    until TIMESTAMPTZ,
    silence_id TEXT
);

CREATE INDEX idx_maintenance_windows_active_until
    ON maintenance_windows (active, until);
