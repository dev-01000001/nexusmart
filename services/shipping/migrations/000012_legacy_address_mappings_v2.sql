-- UC-SHIP01: Upgrade legacy_address_mappings for nationwide NSO 63->34 catalog
-- (supporting 1:N ward splits, merge_scope classification, and is_default_target).
-- Forward-only and idempotent across fresh and upgraded databases.

ALTER TABLE legacy_address_mappings
    DROP CONSTRAINT IF EXISTS uq_legacy_address_norm;

ALTER TABLE legacy_address_mappings
    ADD COLUMN IF NOT EXISTS merge_scope TEXT NOT NULL DEFAULT 'FULL',
    ADD COLUMN IF NOT EXISTS is_default_target BOOLEAN NOT NULL DEFAULT TRUE;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint c
        JOIN pg_class t ON t.oid = c.conrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = current_schema()
          AND t.relname = 'legacy_address_mappings'
          AND c.conname = 'uq_legacy_address_codes_target'
    ) THEN
        -- Remove pre-v2 hardcoded rows (which may share identical code tuples such as Hue aliases)
        -- before creating the v2 natural composite unique key; MigrateAndSeed immediately re-seeds
        -- the full embedded NSO catalog via the updated CatalogChecksum().
        DELETE FROM legacy_address_mappings;

        ALTER TABLE legacy_address_mappings
            ADD CONSTRAINT uq_legacy_address_codes_target
            UNIQUE (legacy_province_code, legacy_district_code, legacy_ward_code, ward_code);
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint c
        JOIN pg_class t ON t.oid = c.conrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = current_schema()
          AND t.relname = 'legacy_address_mappings'
          AND c.conname = 'chk_legacy_address_merge_scope'
    ) THEN
        ALTER TABLE legacy_address_mappings
            ADD CONSTRAINT chk_legacy_address_merge_scope
            CHECK (merge_scope IN ('FULL', 'PARTIAL_ALL_POP', 'PARTIAL_LAND_ONLY', 'PARTIAL', 'PROVINCE_DEFAULT'));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_legacy_mappings_prov_dist_ward
    ON legacy_address_mappings (legacy_province_norm, legacy_district_norm, legacy_ward_norm);

CREATE INDEX IF NOT EXISTS idx_legacy_mappings_prov_ward
    ON legacy_address_mappings (legacy_province_norm, legacy_ward_norm);

CREATE INDEX IF NOT EXISTS idx_legacy_mappings_ward_code
    ON legacy_address_mappings (ward_code);
