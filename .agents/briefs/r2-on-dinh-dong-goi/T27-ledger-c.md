# T27 — Ledger batch C: L-29 + L-34 (prepaid address-change surcharge lifecycle and settlement idempotency keys)

Read `CHUNG.md` first. Findings REF-01, ESC-02 and IDEM-01 in `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t24-payment-ledger-audit-report.md` (read those three sections). These must be fixed in **one** change: fixing settlement of the surcharge alone makes IDEM-01 silently drop ledger postings.

## Context

UC-B26 (spec: "Phí mới cao hơn: yêu cầu trả thêm hoặc giữ địa chỉ cũ"): for an order already paid online (VIETQR/ZALOPAY), a higher shipping fee creates a separate surcharge payment P2 (`initiatePrepaidAddressSurcharge`, `services/order/internal/service/address_update.go` ~1576; key/`order_group_id`/allocation `order_id` = `address-surcharge:<change_id>`). After P2 succeeds, `orders.total_payable_vnd` includes the surcharge but `orders.payment_id` stays P1. Keep this feature; fix its money lifecycle.

## Invariants the fix must establish (each one gets a red-then-green test)

1. **Cancel** of a paid online order with a paid surcharge: buyer gets P1 + P2 back in full; both allocations end with `escrow_liability` 0; `order`'s cancel compensation stops retrying (no endless `pending_cancel_compensation`).
2. **Failed delivery (`SHIPPING -> RETURNED`) and full return**: same, the refund covers P1 + P2 and no `RefundExceedsPaid` loop.
3. **Partial return**: refund caps still correct; never refunds more than P1 + P2 in total.
4. **Order completed**: the surcharge allocation is settled too (it is shipping fee, so it must end in the same accounts the original shipping fee goes to), `escrow_liability` for P2 ends at 0.
5. **Idempotency (IDEM-01)**: escrow settle/release idempotency keys are unique per allocation (include payment id or allocation id), so two payments for the same `(order_id, shop_id)` both post. Existing keys already in `ledger_transactions` of old data must not cause double posting after deploy (explain how: e.g. new key format only for allocations that never had the old key posted, or check by allocation status).
6. Orders without a surcharge behave exactly as before (regression tests).

## Design guidance (pick the smallest that satisfies all invariants, explain the choice in the report)

- Option to evaluate first: give the surcharge allocation the real `order_id` (O1) while keeping `order_group_id`/idempotency key `address-surcharge:<change_id>` (check `validate_address_surcharge_create_payment` and the T17 option-A key rules in `services/payment/src/grpc.rs` `validate_service_create_payment` still pass), so `order.completed`/`order.cancelled` consumers that select allocations by `order_id` naturally include P2; then make order's refund paths (`compensateCancelledOrder` in `lifecycle.go` ~660, returns refund ~`returns.go` 1218-1254, failed delivery `handlers.go` ~693-711) refund per payment: P1 up to its own remaining, surcharge payment(s) for the rest (there is already `refundAddressChangeSurcharge` ~`address_update.go` 1852 to reuse).
- Existing surcharge allocations created before this change (allocation `order_id = address-surcharge:<id>`) must still be handled (data on prod is demo-only with mock providers; a code path that also matches them via the order's address-change records is enough; no data migration unless unavoidable).
- No new RPC unless unavoidable. If proto changes, `make proto` and update `docs/contracts.md` in the same change.

Scope: `services/order/`, `services/payment/`, `proto/` + `gen/go` only if needed, `docs/contracts.md` (only lines about these flows). Do not touch `web/`, `tests/e2e` (list affected e2e tests in the report, e.g. B26 tests).

## Tests

Unit tests in both services + payment test-db (`services/payment/tests/`, follow `tron_bo_0912_pg_integration.rs::pg_b26_prepaid_address_surcharge_coexists_with_succeeded_payment`) and order PG tests if store changes; test-db needs `TEST_*_DB_URL`, so check compile (`cargo test --no-run`) and mark "chờ manager chạy test-db". If an invariant test is green before the fix, report that part of the finding as false.

## Checks

- `cd services/order && gofmt -l . && go vet ./... && golangci-lint run ./... && go test -race -count=1 ./...`
- `cd services/payment && cargo fmt --all -- --check && cargo clippy --all-targets -- -D warnings && cargo test && cargo test --no-run`
- `make proto` if proto changed.

Report (Vietnamese) to `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t27-ledger-c-report.md`. Task ID: `t27-ledger-c`.
