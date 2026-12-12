# T25 — Ledger batch A: L-32 (post-settlement clawback order) and L-31 (payout must net fee receivable)

Read `CHUNG.md` first. Both bugs come from the read-only audit `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t24-payment-ledger-audit-report.md` (findings ESC-01 and PAY-01; read those two sections for scenarios and file:line). **Only `services/payment/` is in scope.** Do not touch `services/order`, `proto/`, `web/`, `tests/e2e`.

## L-32 (ESC-01) — clawback for a `released` allocation must take `seller_available` first

`compute_post_settlement_clawback` (`src/domain.rs` ~3371) always drains `seller_pending` first. `seller_pending` holds other orders' money that is still inside the 72 h hold. For an allocation whose `escrow_status == "released"`, its money has already moved to `seller_available`, so the clawback must take `seller_available` first and only fall back to `seller_pending` for the remainder. Keep the current order (pending first) for `pending_release`.

- Pass the allocation's escrow status (or a bool) into the clawback split functions that `create_refund` and `record_return_shipping_fee` (SELLER bearer) use after settlement (`compute_post_settlement_refund_split`, `compute_post_settlement_buyer_fee_clawback_split` if it has the same ordering issue; check each call site in `src/service.rs` ~3603-3625, ~4037-4059, ~6257-6268 and `src/ledger.rs` ~855-862).
- Keep the total and the `InsufficientBalance` rule unchanged; only the split between the two accounts changes.

## L-31 (PAY-01) — payout cannot withdraw money owed as `seller_fee_receivable`

`request_seller_payout` (`src/service.rs` ~5770-5840) compares the amount only with `seller_available:<shop>`. A shop that owes `seller_fee_receivable:<shop>` (seller-borne return fee booked when its balances were empty) can still withdraw everything.

Fix: in `request_seller_payout`, lock the fee receivable account together with `seller_available` (respect the existing lock order used by `lock_and_get_seller_fee_accounts_tx` or equivalent) and reject when `amount_vnd > available_vnd - fee_receivable_vnd` with the existing insufficient-balance error. Do not add auto-offset postings in this task (smallest fix). If `get_seller_balance` is what the seller UI shows as withdrawable, state in the report whether it now disagrees with the new rule; do not change the API shape.

## Tests (write first, red then green)

- Unit tests for the split function: released → available first; pending_release → pending first; insufficient total → same error as before.
- test-db (`services/payment/tests/`, follow the patterns in `r2_money_pg_integration.rs`; these need `TEST_PAYMENT_DB_URL`, so write them, check they compile with `cargo test --no-run`, and mark "chờ manager chạy test-db"):
  - ESC-01 scenario from the audit (order 1 released, order 2 pending_release, post-settlement refund on order 1) → `seller_pending` unchanged, `seller_available` reduced.
  - PAY-01 scenario from the audit (payout, SELLER return fee creates receivable, reject payout, new payout of full available) → rejected; payout of `available - receivable` → accepted.
- If a test you expect to be red is green before the fix, stop and report the finding as false with the evidence.

## Checks

`cd services/payment && cargo fmt --all -- --check && cargo clippy --all-targets -- -D warnings && cargo test && cargo test --no-run`

Report (Vietnamese) to `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t25-ledger-a-report.md`: cause file:line, changes, red then green output, commands and results, test-db files waiting for the manager. Task ID: `t25-ledger-a`.
