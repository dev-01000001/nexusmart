-- =============================================================================
-- One-time ledger adjustment: rebook pre-274b6a51 negative seller_available:*
-- balances caused by return_shipping_fee into seller_fee_receivable:*.
--
-- Purpose:
--   Before commit 274b6a51, seller-borne return shipping fees debited
--   seller_available:<shop_id> directly even when its balance was 0, leaving
--   credit-normal LIABILITY balances negative (e.g. -22,000 or -44,000 VND).
--   Since 274b6a51, uncovered shortfalls are debited to the debit-normal ASSET
--   account seller_fee_receivable:<shop_id> and automatically offset on future
--   escrow_settle postings.
--   For each negative seller_available:<shop_id> account with return_shipping_fee
--   debits, this script posts a balanced double-entry ledger_adjustment:
--     Debit  seller_fee_receivable:<shop_id> (ASSET)     = X
--     Credit seller_available:<shop_id>      (LIABILITY) = X
--   where X = LEAST(-balance_before_vnd, return_fee_debit_vnd), restoring
--   seller_available to 0 without touching positive balances.
--
-- Usage:
--   psql -v ON_ERROR_STOP=1 -d payment_db -f tools/ledger-fix/2026-12-11-rebook-negative-seller-available.sql
--
-- Dry-run:
--   Replace the final `COMMIT;` with `ROLLBACK;` (or pipe through
--   `sed 's/^COMMIT;$/ROLLBACK;/'`) to inspect the verification summary and
--   notices without persisting changes.
--
-- Idempotency:
--   Safe to re-run: selects only currently negative seller_available:* accounts
--   and uses deterministic per-account idempotency_key values with
--   ON CONFLICT (idempotency_key) DO NOTHING.
-- =============================================================================

BEGIN;

DO $$
DECLARE
    rec RECORD;
    ch RECORD;
    v_shop_id TEXT;
    v_receivable_acct TEXT;
    v_pending_acct TEXT;
    v_balance_before BIGINT;
    v_return_fee_debit BIGINT;
    v_remaining BIGINT;
    v_channel_count INTEGER;
    v_slice_amount BIGINT;
    v_idem_key TEXT;
    v_tx_id UUID;
    v_metadata JSONB;
    v_posted_tx_count INTEGER := 0;
    v_posted_total_vnd BIGINT := 0;
BEGIN
    FOR rec IN
        SELECT
            a.id AS account_id,
            a.shop_id
        FROM ledger_accounts a
        JOIN ledger_entries e ON e.account_id = a.id
        JOIN ledger_transactions lt ON lt.id = e.transaction_id
        WHERE starts_with(a.id, 'seller_available:')
        GROUP BY a.id, a.shop_id
        HAVING COALESCE(SUM(e.credit_vnd - e.debit_vnd), 0)::BIGINT < 0
           AND COALESCE(SUM(CASE WHEN lt.reference_type = 'return_shipping_fee' THEN e.debit_vnd ELSE 0 END), 0)::BIGINT > 0
        ORDER BY a.id ASC
    LOOP
        v_shop_id := COALESCE(
            NULLIF(BTRIM(rec.shop_id), ''),
            NULLIF(BTRIM(SUBSTRING(rec.account_id FROM LENGTH('seller_available:') + 1)), '')
        );
        IF v_shop_id IS NULL THEN
            RAISE EXCEPTION 'Cannot derive shop_id for account %', rec.account_id;
        END IF;

        v_receivable_acct := 'seller_fee_receivable:' || v_shop_id;
        v_pending_acct := 'seller_pending:' || v_shop_id;

        -- Create seller_fee_receivable:<shop_id> identically to ledger::post_transaction
        -- and ledger::lock_and_get_seller_fee_accounts_tx.
        INSERT INTO ledger_accounts (id, account_type, shop_id)
        VALUES (v_receivable_acct, 'ASSET', v_shop_id)
        ON CONFLICT (id) DO NOTHING;

        -- Lock seller accounts in deterministic ascending order (same lock order as
        -- ledger::lock_and_get_seller_fee_accounts_tx) before re-reading balances.
        PERFORM id
        FROM ledger_accounts
        WHERE id IN (rec.account_id, v_receivable_acct, v_pending_acct)
        ORDER BY id ASC
        FOR UPDATE;

        -- Re-read locked balance and return_shipping_fee debits to avoid TOCTOU races.
        SELECT
            COALESCE(SUM(e.credit_vnd - e.debit_vnd), 0)::BIGINT,
            COALESCE(SUM(CASE WHEN lt.reference_type = 'return_shipping_fee' THEN e.debit_vnd ELSE 0 END), 0)::BIGINT
        INTO v_balance_before, v_return_fee_debit
        FROM ledger_entries e
        JOIN ledger_transactions lt ON lt.id = e.transaction_id
        WHERE e.account_id = rec.account_id;

        IF v_balance_before >= 0 OR v_return_fee_debit <= 0 THEN
            CONTINUE;
        END IF;

        v_remaining := LEAST(-v_balance_before, v_return_fee_debit);

        -- Count distinct channel slices carrying a negative return_shipping_fee balance
        -- so single-channel shops use exact key `ledger-fix-20261211:rebook:<account_id>`
        -- while multi-channel shops stay balanced per sales_channel as well as globally.
        SELECT COUNT(*)::INTEGER
        INTO v_channel_count
        FROM (
            SELECT e.sales_channel, e.storefront_shop_id
            FROM ledger_entries e
            JOIN ledger_transactions lt ON lt.id = e.transaction_id
            WHERE e.account_id = rec.account_id
            GROUP BY e.sales_channel, e.storefront_shop_id
            HAVING COALESCE(SUM(e.credit_vnd - e.debit_vnd), 0)::BIGINT < 0
               AND COALESCE(SUM(CASE WHEN lt.reference_type = 'return_shipping_fee' THEN e.debit_vnd ELSE 0 END), 0)::BIGINT > 0
        ) slices;

        FOR ch IN
            SELECT
                e.sales_channel,
                e.storefront_shop_id,
                COALESCE(SUM(e.credit_vnd - e.debit_vnd), 0)::BIGINT AS ch_balance_vnd,
                COALESCE(SUM(CASE WHEN lt.reference_type = 'return_shipping_fee' THEN e.debit_vnd ELSE 0 END), 0)::BIGINT AS ch_return_fee_debit_vnd
            FROM ledger_entries e
            JOIN ledger_transactions lt ON lt.id = e.transaction_id
            WHERE e.account_id = rec.account_id
            GROUP BY e.sales_channel, e.storefront_shop_id
            HAVING COALESCE(SUM(e.credit_vnd - e.debit_vnd), 0)::BIGINT < 0
               AND COALESCE(SUM(CASE WHEN lt.reference_type = 'return_shipping_fee' THEN e.debit_vnd ELSE 0 END), 0)::BIGINT > 0
            ORDER BY ch_return_fee_debit_vnd DESC, e.sales_channel ASC, e.storefront_shop_id ASC
        LOOP
            EXIT WHEN v_remaining <= 0;

            v_slice_amount := LEAST(
                v_remaining,
                LEAST(-ch.ch_balance_vnd, ch.ch_return_fee_debit_vnd)
            );
            IF v_slice_amount <= 0 THEN
                CONTINUE;
            END IF;

            IF v_channel_count <= 1 THEN
                v_idem_key := 'ledger-fix-20261211:rebook:' || rec.account_id;
            ELSE
                v_idem_key := 'ledger-fix-20261211:rebook:' || rec.account_id
                    || ':' || LOWER(ch.sales_channel)
                    || CASE
                        WHEN ch.storefront_shop_id <> '' THEN ':' || ch.storefront_shop_id
                        ELSE ''
                    END;
            END IF;

            v_metadata := jsonb_build_object(
                'sales_channel', ch.sales_channel,
                'storefront_shop_id', ch.storefront_shop_id,
                'fix_id', '2026-12-11-rebook-negative-seller-available',
                'source_commit', '274b6a51',
                'account_id', rec.account_id,
                'receivable_account_id', v_receivable_acct,
                'shop_id', v_shop_id,
                'balance_before_vnd', v_balance_before,
                'channel_balance_before_vnd', ch.ch_balance_vnd,
                'return_fee_debit_vnd', v_return_fee_debit,
                'rebooked_vnd', v_slice_amount
            );

            v_tx_id := NULL;
            INSERT INTO ledger_transactions (
                idempotency_key,
                reference_type,
                reference_id,
                description,
                sales_channel,
                storefront_shop_id,
                metadata
            )
            VALUES (
                v_idem_key,
                'ledger_adjustment',
                v_shop_id,
                'One-time rebook of pre-274b6a51 negative return_shipping_fee balance from '
                    || rec.account_id || ' to ' || v_receivable_acct,
                ch.sales_channel,
                ch.storefront_shop_id,
                v_metadata
            )
            ON CONFLICT (idempotency_key) DO NOTHING
            RETURNING id INTO v_tx_id;

            IF v_tx_id IS NOT NULL THEN
                INSERT INTO ledger_entries (
                    transaction_id,
                    account_id,
                    debit_vnd,
                    credit_vnd,
                    sales_channel,
                    storefront_shop_id,
                    metadata
                )
                VALUES
                    (
                        v_tx_id,
                        v_receivable_acct,
                        v_slice_amount,
                        0,
                        ch.sales_channel,
                        ch.storefront_shop_id,
                        v_metadata
                    ),
                    (
                        v_tx_id,
                        rec.account_id,
                        0,
                        v_slice_amount,
                        ch.sales_channel,
                        ch.storefront_shop_id,
                        v_metadata
                    );

                v_posted_tx_count := v_posted_tx_count + 1;
                v_posted_total_vnd := v_posted_total_vnd + v_slice_amount;
            END IF;

            v_remaining := v_remaining - v_slice_amount;
        END LOOP;
    END LOOP;

    RAISE NOTICE 'ledger-fix-20261211: posted % adjustment transaction(s) totaling % VND',
        v_posted_tx_count, v_posted_total_vnd;
END
$$;

-- Verification summary inside the same transaction (visible in both COMMIT and ROLLBACK dry-runs).
WITH account_balances AS (
    SELECT
        a.id,
        a.account_type,
        CASE
            WHEN a.account_type IN ('ASSET', 'EXPENSE') THEN COALESCE(SUM(e.debit_vnd - e.credit_vnd), 0)::BIGINT
            ELSE COALESCE(SUM(e.credit_vnd - e.debit_vnd), 0)::BIGINT
        END AS balance_vnd
    FROM ledger_accounts a
    LEFT JOIN ledger_entries e ON e.account_id = a.id
    GROUP BY a.id, a.account_type
),
unbalanced_tx AS (
    SELECT transaction_id
    FROM ledger_entries
    GROUP BY transaction_id
    HAVING COALESCE(SUM(debit_vnd), 0)::BIGINT <> COALESCE(SUM(credit_vnd), 0)::BIGINT
        OR COUNT(*) < 2
),
totals AS (
    SELECT
        COALESCE(SUM(debit_vnd), 0)::BIGINT AS total_debits_vnd,
        COALESCE(SUM(credit_vnd), 0)::BIGINT AS total_credits_vnd
    FROM ledger_entries
),
fix_stats AS (
    SELECT
        COUNT(DISTINCT lt.id)::BIGINT AS adjustment_tx_count,
        COALESCE(SUM(e.debit_vnd), 0)::BIGINT AS adjustment_total_vnd
    FROM ledger_transactions lt
    JOIN ledger_entries e ON e.transaction_id = lt.id
    WHERE starts_with(lt.idempotency_key, 'ledger-fix-20261211:rebook:')
)
SELECT
    fs.adjustment_tx_count,
    fs.adjustment_total_vnd,
    (SELECT COUNT(*)::BIGINT FROM account_balances WHERE starts_with(id, 'seller_') AND balance_vnd < 0) AS negative_seller_accounts,
    (SELECT COUNT(*)::BIGINT FROM account_balances WHERE starts_with(id, 'seller_available:') AND balance_vnd < 0) AS negative_seller_available,
    (SELECT COUNT(*)::BIGINT FROM account_balances WHERE starts_with(id, 'seller_pending:') AND balance_vnd < 0) AS negative_seller_pending,
    (SELECT COUNT(*)::BIGINT FROM account_balances WHERE starts_with(id, 'seller_fee_receivable:') AND balance_vnd < 0) AS negative_seller_fee_receivable,
    (SELECT COUNT(*)::BIGINT FROM account_balances WHERE id IN ('escrow_liability', 'refund_payable') AND balance_vnd < 0) AS negative_escrow_or_refund,
    (SELECT COUNT(*)::BIGINT FROM unbalanced_tx) AS unbalanced_transactions,
    t.total_debits_vnd,
    t.total_credits_vnd,
    (t.total_debits_vnd = t.total_credits_vnd) AS global_balanced
FROM fix_stats fs
CROSS JOIN totals t;

-- Hard invariant gate: rollback the entire transaction if any seller_* account remains negative
-- or if the ledger is unbalanced.
DO $$
DECLARE
    v_negative_seller_count BIGINT;
    v_unbalanced_tx_count BIGINT;
    v_total_debits_vnd BIGINT;
    v_total_credits_vnd BIGINT;
BEGIN
    SELECT COUNT(*)::BIGINT
    INTO v_negative_seller_count
    FROM (
        SELECT
            a.id,
            CASE
                WHEN a.account_type IN ('ASSET', 'EXPENSE') THEN COALESCE(SUM(e.debit_vnd - e.credit_vnd), 0)::BIGINT
                ELSE COALESCE(SUM(e.credit_vnd - e.debit_vnd), 0)::BIGINT
            END AS balance_vnd
        FROM ledger_accounts a
        LEFT JOIN ledger_entries e ON e.account_id = a.id
        WHERE starts_with(a.id, 'seller_')
        GROUP BY a.id, a.account_type
    ) s
    WHERE s.balance_vnd < 0;

    IF v_negative_seller_count <> 0 THEN
        RAISE EXCEPTION 'Ledger invariant check failed: % seller_* account(s) still have negative balance',
            v_negative_seller_count;
    END IF;

    SELECT
        COALESCE(SUM(debit_vnd), 0)::BIGINT,
        COALESCE(SUM(credit_vnd), 0)::BIGINT
    INTO v_total_debits_vnd, v_total_credits_vnd
    FROM ledger_entries;

    IF v_total_debits_vnd <> v_total_credits_vnd THEN
        RAISE EXCEPTION 'Ledger invariant check failed: total_debits_vnd (%) <> total_credits_vnd (%)',
            v_total_debits_vnd, v_total_credits_vnd;
    END IF;

    SELECT COUNT(*)::BIGINT
    INTO v_unbalanced_tx_count
    FROM (
        SELECT transaction_id
        FROM ledger_entries
        GROUP BY transaction_id
        HAVING COALESCE(SUM(debit_vnd), 0)::BIGINT <> COALESCE(SUM(credit_vnd), 0)::BIGINT
            OR COUNT(*) < 2
    ) u;

    IF v_unbalanced_tx_count <> 0 THEN
        RAISE EXCEPTION 'Ledger invariant check failed: % unbalanced ledger transaction(s) found',
            v_unbalanced_tx_count;
    END IF;
END
$$;

COMMIT;
