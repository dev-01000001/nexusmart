-- UC-PAY03 / UC-PAY07 / UC-B26:
-- 1. Expand reconciliation_runs.run_type CHECK to include 'payos' and 'zalopay'.
-- 2. Add indexes for 7-day daily reconciliation backfill lookup and paginated run-items export.
-- 3. Scope single-succeeded-payment unique indexes to non-surcharge payments so prepaid
--    address-change surcharge intents (`idempotency_key LIKE 'address-surcharge:%'`) can
--    coexist on an already-paid order while preserving the UC-B25 invariant for regular payments.

ALTER TABLE reconciliation_runs
    DROP CONSTRAINT IF EXISTS reconciliation_runs_run_type_check;

ALTER TABLE reconciliation_runs
    ADD CONSTRAINT reconciliation_runs_run_type_check
    CHECK (run_type IN ('vietqr', 'payos', 'zalopay', 'cod_file'));

CREATE INDEX IF NOT EXISTS idx_reconciliation_runs_type_date_status
    ON reconciliation_runs (run_type, run_date DESC, status)
    WHERE sales_channel = '';

CREATE INDEX IF NOT EXISTS idx_reconciliation_items_run_order
    ON reconciliation_items (run_id, line_number ASC, created_at ASC, id ASC);

DROP INDEX IF EXISTS idx_payments_one_succeeded_per_order;
CREATE UNIQUE INDEX idx_payments_one_succeeded_per_order
    ON payments (order_id)
    WHERE status = 'succeeded'
      AND COALESCE(idempotency_key, '') NOT LIKE 'address-surcharge:%';

DO $$
DECLARE
    v_dup_groups TEXT;
BEGIN
    SELECT string_agg(order_group_id, ', ' ORDER BY order_group_id)
    INTO v_dup_groups
    FROM (
        SELECT order_group_id
        FROM payments
        WHERE status = 'succeeded'
          AND COALESCE(idempotency_key, '') NOT LIKE 'address-surcharge:%'
        GROUP BY order_group_id
        HAVING COUNT(*) > 1
    ) dups;

    IF v_dup_groups IS NULL THEN
        DROP INDEX IF EXISTS idx_payments_one_succeeded_per_group;
        CREATE UNIQUE INDEX idx_payments_one_succeeded_per_group
            ON payments (order_group_id)
            WHERE status = 'succeeded'
              AND COALESCE(idempotency_key, '') NOT LIKE 'address-surcharge:%';
    ELSE
        RAISE WARNING 'Skipping idx_payments_one_succeeded_per_group rebuild: duplicate succeeded order_group_id(s) found: %', v_dup_groups;
    END IF;
END
$$;
