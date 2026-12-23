-- Platform VAT rate, set by an admin. Append-only: the rate in force is the latest effective_from <= now.
CREATE TABLE IF NOT EXISTS vat_rates (
    id             TEXT PRIMARY KEY,
    seq            BIGSERIAL NOT NULL,
    vat_bps        INT NOT NULL CHECK (vat_bps BETWEEN 0 AND 2000),
    effective_from TIMESTAMPTZ NOT NULL,
    created_by     TEXT NOT NULL,
    note           TEXT NOT NULL DEFAULT '',
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_vat_rates_effective
    ON vat_rates (effective_from DESC, seq DESC);

-- Rate at the time of ordering. The amount is derived from the current total, which an address change can move.
ALTER TABLE orders
    ADD COLUMN IF NOT EXISTS vat_bps INT NOT NULL DEFAULT 0 CHECK (vat_bps BETWEEN 0 AND 2000);
