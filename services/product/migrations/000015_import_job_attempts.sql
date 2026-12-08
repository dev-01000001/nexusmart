-- M-11: Track worker claim attempts on product_import_jobs so repeatedly failing jobs
-- transition to FAILED after max retries instead of blocking a shop indefinitely.
ALTER TABLE product_import_jobs
    ADD COLUMN IF NOT EXISTS attempts INT NOT NULL DEFAULT 0;
