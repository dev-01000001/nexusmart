-- 000017_import_job_upsert.sql:
-- UC-S13: Add CREATE/UPSERT mode, updated_rows counter, target product/SKU references,
--         updated_product_id, and UPDATED row status to product CSV import tables.
-- UC-A06: Add partial index on products(created_at) WHERE deleted_at IS NULL for platform stats.

ALTER TABLE product_import_jobs
    ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'CREATE';

ALTER TABLE product_import_jobs
    DROP CONSTRAINT IF EXISTS product_import_jobs_mode_check;
ALTER TABLE product_import_jobs
    ADD CONSTRAINT product_import_jobs_mode_check CHECK (mode IN ('CREATE', 'UPSERT'));

ALTER TABLE product_import_jobs
    ADD COLUMN IF NOT EXISTS updated_rows INT NOT NULL DEFAULT 0 CHECK (updated_rows >= 0);

ALTER TABLE product_import_rows
    ADD COLUMN IF NOT EXISTS target_product_id TEXT NOT NULL DEFAULT '';

ALTER TABLE product_import_rows
    ADD COLUMN IF NOT EXISTS target_sku_id TEXT NOT NULL DEFAULT '';

ALTER TABLE product_import_rows
    ADD COLUMN IF NOT EXISTS updated_product_id TEXT NOT NULL DEFAULT '';

ALTER TABLE product_import_rows
    DROP CONSTRAINT IF EXISTS product_import_rows_status_check;
ALTER TABLE product_import_rows
    ADD CONSTRAINT product_import_rows_status_check
    CHECK (status IN ('PENDING', 'VALID', 'INVALID', 'CREATED', 'UPDATED', 'FAILED'));

CREATE INDEX IF NOT EXISTS idx_products_not_deleted_created_at
    ON products (created_at DESC)
    WHERE deleted_at IS NULL;
