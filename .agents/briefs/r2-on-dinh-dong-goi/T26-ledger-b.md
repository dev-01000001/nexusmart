# T26 — Ledger batch B: L-30 (buyer-borne return fee on a partial return must not eat the seller's kept-item money)

Read `CHUNG.md` first. Finding REF-02 in `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t24-payment-ledger-audit-report.md` (read that section for the scenario and file:line). Owner decision 11/12: a buyer-borne return fee that cannot be collected from the buyer is booked to the platform, never to the seller.

## Bug

Partial return, `return_fee_bearer = BUYER`, `return_fee_vnd` > gross refund of the returned items. Example: order 200,000₫ (item A 15,000₫, item B 185,000₫), buyer returns A, return fee 30,000₫.
- `order` withholds only `min(15,000, 30,000) = 15,000` from the buyer (net refund 0, `CreateRefund` skipped).
- `order` then calls `Payment.RecordReturnShippingFee(fee_vnd = 30,000, bearer = BUYER)`; `payment` debits the full 30,000 from the order's `escrow_liability` (`services/payment/src/service.rs` ~6216-6245), so on `order.completed` the seller gets 170,000 instead of 185,000.

Expected: escrow is debited only by what was actually withheld from the buyer (15,000); the 15,000 excess goes to `platform_promo_expense`.

## Required fix (smallest)

1. `proto/nexusmart/payment/v1/payment.proto`: add `optional int64 buyer_withheld_vnd = 6;` to `RecordReturnShippingFeeRequest` (comment: amount withheld from the buyer's refund for this return; when present with bearer BUYER, payment debits escrow at most this much and books the rest to platform_promo_expense; absent = previous behaviour). Run `make proto` (Go) and make sure the payment crate's `build.rs` picks it up.
2. `services/order`: wherever `RecordReturnShippingFee` is called with bearer BUYER (immediate path and the fee watchdog retry path), set `buyer_withheld_vnd = min(gross refund target of the returned items, return_fee_vnd)`, the same number already deducted from `CreateRefund.amount_vnd`. Check `ComputeEffectiveReturnRefunded` (`internal/store/return_partial.go` ~63-74) against this number and fix it only if it is inconsistent; explain in the report.
3. `services/payment`: in `record_return_shipping_fee` BUYER branch, when `buyer_withheld_vnd` is present, cap the escrow (or post-settlement clawback) part at `min(existing cap, buyer_withheld_vnd)` and book the remainder to `platform_promo_expense`. Keep idempotency per `return_id` and the `buyer_return_fee_vnd` tracking consistent with what was actually taken from escrow (so refund caps and allocation closure still end at exactly 0; check `services/payment/src/service.rs` ~6415-6427 and settlement ~14120-14130).
4. `docs/contracts.md`: only the `RecordReturnShippingFee` paragraph (UC-SHIP08, around the "`BUYER` → when the return ends in a refund" sentence): describe `buyer_withheld_vnd`.

Scope: `proto/nexusmart/payment/v1/payment.proto`, `gen/go` (generated), `services/order/`, `services/payment/`, `docs/contracts.md` (that paragraph only). Do not touch `web/` or `tests/e2e` (if an e2e test asserts the old split, list it in the report).

## Tests (write first, red then green)

- payment unit and test-db (follow `services/payment/tests/r2_money_pg_integration.rs::pg_r2_ship08_partial_return_and_seller_platform_regression`; test-db needs `TEST_PAYMENT_DB_URL`, so check it compiles with `cargo test --no-run` and mark "chờ manager chạy test-db"): the scenario above → seller pending 185,000, `platform_promo_expense` 15,000, escrow and refund_payable end at 0. Full return with fee ≤ refund still behaves exactly as before. Absent `buyer_withheld_vnd` → old behaviour.
- order unit: the request sent to payment carries `buyer_withheld_vnd = 15,000` in the scenario, on both the immediate and the watchdog path; full return case carries `min(total, fee)`.

## Checks

- `make proto` (buf lint + generate), `cd gen/go && go vet ./...`
- `cd services/order && gofmt -l . && go vet ./... && golangci-lint run ./... && go test -race -count=1 ./...`
- `cd services/payment && cargo fmt --all -- --check && cargo clippy --all-targets -- -D warnings && cargo test && cargo test --no-run`

Report (Vietnamese) to `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t26-ledger-b-report.md`. Task ID: `t26-ledger-b`.
