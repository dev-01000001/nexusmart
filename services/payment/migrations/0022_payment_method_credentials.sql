-- UC-A13: Encrypted payment gateway credentials in payment_method_configs
-- and write-only audit trail (never stores plaintext secrets).

ALTER TABLE payment_method_configs
    ADD COLUMN IF NOT EXISTS credentials_ciphertext BYTEA NULL,
    ADD COLUMN IF NOT EXISTS credentials_nonce BYTEA NULL,
    ADD COLUMN IF NOT EXISTS credential_previews JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS credentials_updated_at TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS credentials_updated_by TEXT NOT NULL DEFAULT '';

ALTER TABLE payment_method_configs
    DROP CONSTRAINT IF EXISTS chk_payment_method_configs_credentials_pair;

ALTER TABLE payment_method_configs
    ADD CONSTRAINT chk_payment_method_configs_credentials_pair
    CHECK (
        (credentials_ciphertext IS NULL AND credentials_nonce IS NULL)
        OR (
            credentials_ciphertext IS NOT NULL
            AND credentials_nonce IS NOT NULL
            AND octet_length(credentials_nonce) = 12
        )
    );

CREATE TABLE IF NOT EXISTS payment_credential_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    method TEXT NOT NULL CHECK (method IN ('COD', 'VIETQR', 'ZALOPAY')),
    updated_by TEXT NOT NULL,
    updated_keys TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
    credential_previews JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payment_credential_audit_logs_method_created
    ON payment_credential_audit_logs (method, created_at DESC);
