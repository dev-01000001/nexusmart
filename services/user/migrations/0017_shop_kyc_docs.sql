-- 0017_shop_kyc_docs.sql: Private KYC document object keys attached to shop applications (UC-S01 / UC-A01).

ALTER TABLE shops
    ADD COLUMN IF NOT EXISTS kyc_doc_keys TEXT[] NOT NULL DEFAULT '{}';
