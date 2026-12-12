# T27R: adversarial review of the uncommitted T27 diff (money flow), read-only

Read `CHUNG.md` first. **Do not edit any file in the repo.** Write only the report `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t27r-review-report.md`.

## What changed

T27 (brief `T27-ledger-c.md`, coder report `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t27-ledger-c-report.md`) is the uncommitted `git diff` in `/Users/Apple/Document/nexusmart-on-dinh-dong-goi` (plus 4 new test files: `services/order/internal/service/t27_ledger_c_test.go`, `services/order/internal/store/t27_ledger_c_pg_test.go`, `services/payment/tests/t27_ledger_c_unit.rs`, `services/payment/tests/pg_t27_ledger_c_integration.rs`). Read the diff with `git diff` in that worktree.

Core design change: the prepaid address-change surcharge payment P2 (`payments.order_id = order_group_id = idempotency_key = "address-surcharge:<change_id>"`) now gets its `payment_shop_allocations.order_id` = the real order id (same as P1's allocation). Escrow settle/release ledger idempotency keys now include `allocation_id`, with a guard that skips posting when the old key already exists.

## Find real defects (not style)

For each finding: `file:line`, a concrete scenario (amounts, order of events), what goes wrong (wrong amount, double posting, stuck state, unbalanced ledger, negative balance, deadlock), and how sure you are (confirmed by reading code vs plausible).

1. **Every query in `services/payment/src/` (all files, not only the ones in the diff) that reads `payment_shop_allocations` or `payments` by `order_id`**, including admin reconciliation, seller ledger / balance, payout, refund caps, refund listing, `GetPayment`, COD fee adjustment, return shipping fee, escrow release and matured holds, chargeback/dispute paths, SSE, ZaloPay refund, workers. Now that P1 and P2 allocations share `order_id`: list each query, say whether it is still correct, and flag any `LIMIT 1` without a P1-first ordering, any `SUM`/`COUNT` that now double-counts or mixes P2 in where it should not (or leaves it out where it should be included), any `fetch_one` that can now see 2 rows.
2. **Order side** (`services/order/internal/service/{address_update,returns,handlers,lifecycle}.go`, store): refund leg planning (`planOrderRefundLegs`, `refundOrderAcrossPayments`): can the sum of legs exceed P1+P2 or the return's target? Idempotency keys per leg stable across watchdog retries and across sync cancel vs async `order.cancelled`? What if P2 is refunded/settled first, or P2 is ABORTED/superseded, or there are two surcharges? `RecordPaymentRefunded` attribution: can a refund be counted twice in `orders.refunded_vnd`?
3. **IDEM-01 upgrade safety** on a DB that already has postings under the old keys `escrow-settle:{order_id}:{shop_id}` / `escrow-release:{order_id}:{shop_id}` (prod has demo data): any path that now double-posts, or skips a posting it should make (for example a new P2 allocation of an order whose P1 was settled under the old key)?
4. **Lock order**: the documented order is `payments -> payment_shop_allocations -> ledger_accounts`, multi-row locks `ORDER BY id`. Does `lock_payment_groups_tx` and every changed path keep it? Any path that locks allocations before payments, or payments in two separate statements?
5. **Ledger balance**: every new or changed ledger transaction builder (`build_combined_buyer_return_shipping_fee_tx`, `build_escrow_settle_tx_for_allocation`, `build_escrow_release_tx_for_allocation`): debits equal credits for all inputs including 0 and caps; no account goes below 0 where the code assumes it cannot.
6. **Contract drift**: do the changes in `docs/contracts.md` match the code? Is the new optional `surcharge_refs` event field backward compatible both ways during a rolling deploy (old payment + new order, new payment + old order)?
7. **Tests**: do the T27 tests actually assert the invariants (balances end at 0, totals equal P1+P2) or only that no error happened? Name any invariant the brief lists that has no test.

Do not report: formatting, naming, missing comments, things outside the money flow.

## Report format

Vietnamese. Findings first, most severe first, each with severity P0/P1/P2, `file:line`, scenario, effect, confidence. Then a table of the queries checked in item 1 with verdict. Then "Không phát hiện vấn đề" sections for items with nothing found, saying what you checked. Model: run everything on `gemini-4-neon-xhigh`; do not use the built-in `pro`/`flash` subagents.
