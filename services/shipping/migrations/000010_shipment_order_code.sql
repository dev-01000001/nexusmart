-- Store human-readable display order_code (e.g. NM-YYYYMMDD-XXXXXXXX) on shipments for shipping labels.
-- Forward-only, backward-compatible (DEFAULT ''), idempotent.

ALTER TABLE shipments
    ADD COLUMN IF NOT EXISTS order_code TEXT NOT NULL DEFAULT '';
