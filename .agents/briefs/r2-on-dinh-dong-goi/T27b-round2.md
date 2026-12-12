# T27b: round 2 of T27 (L-29 + L-34), after review T27R

Read `CHUNG.md`, `T27-ledger-c.md` (round 1 brief), your round 1 report `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t27-ledger-c-report.md` and the review `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t27r-review-report.md` (all findings P0-1 .. P2-2).

The worktree base moved: branch `feat/r2-on-dinh-dong-goi` is now at `5989ec86` (merge of `release/r2-t2`, which only touched assistant, gateway assistant routes, `pkg/common/auth`, `docker-compose.yml` and `docs/contracts.md`; contracts.md auto-merged with your changes). Your round 1 changes are re-applied as uncommitted changes; a backup is commit `b4b1e226` on branch `wip/t27-r1`.

Manager verified two review claims in code: (a) `create_refund` sets `payments.status = 'refunded'` as soon as a refund (even a pending, unsent VietQR refund) consumes the remainder (`service.rs` ~3769), while `orders.refunded_vnd` counts only settled refunds, so `inspectFullyRefundedPayments` compares two different things; (b) at `5989ec86` the order-completed path locked only allocations; round 1 added `lock_payment_groups_tx` after the `backfill_allocation_order_code_tx` UPDATE, creating an allocations -> payments lock order.

## Design changes (decided by the manager)

### A. Keep the surcharge allocation's `order_id` as `address-surcharge:<change_id>` (revert the shared order_id)

The shared `order_id` caused P0-2 (mixed versions / rollback lose money), P1-1 (an aborted but paid surcharge is settled into `shipping_fee_payable`, taken by buyer return fee, blocks `release_escrow`) and needed "non-surcharge first" patches in `get_payment`, `create_refund`, `adjust_cod_shipping_fee`, `record_return_shipping_fee`, `list_seller_ledger`.

- `order` keeps creating P2 exactly as at `5989ec86` (allocation `order_id = address-surcharge:<change_id>`).
- `payment` touches a surcharge allocation for an order event **only** through refs that `order` sends: `surcharge_refs` on `order.completed` / `order.cancelled` (you already added these), and a new optional `surcharge_refs` (repeated string) on `RecordReturnShippingFeeRequest` (proto first, `make proto`, contracts.md) so a BUYER return fee can draw from applied surcharges (closes P1-2). `order.returned` too if the returned path needs it.
- `order` puts in refs only surcharges that are APPLIED/COMPLETED and paid. An ABORTED surcharge is never in refs.
- Revert every round 1 change that only existed because of the shared order_id (the "non-surcharge first" orderings, `shop_discount_vnd` ordering in `list_seller_ledger`, etc.). Less code is the goal.
- IDEM-01 (`escrow-settle/release` keys with `allocation_id`): with separate order_ids, two allocations no longer share `(order_id, shop_id)` for surcharges. Keep the key change **only** if you can show another reachable scenario at `5989ec86` (for example a superseded/retry payment of the same group that ends up `held` next to the live one) and add a test that is red without it. Otherwise drop it together with the legacy guard, and say so in the report. Changing ledger keys on a DB that already has postings is a risk we take only for a real case.
- Aborted but paid surcharge: `refundAddressChangeSurchargeBestEffort` has no retry, so a transient error leaves the buyer's money in escrow forever. Make that refund reliable with the existing watchdog/outbox pattern of `order` (idempotency key per change id). Test: first attempt fails, retry refunds exactly once.
- Rolling deploy: in the report, walk through both mixes (new order + old payment, old order + new payment) for cancel, complete, return with BUYER fee, and state the result. Nothing may lose money in either mix; at worst the surcharge part stays unsettled until the second service is deployed and then gets settled by the next event or watchdog.

### B. Per-payment refund amounts come from `payment`, not guessed by `order`

P0-1, P1-4, P1-5, P1-6, P2-2 come from `order` reconstructing per-payment refunded amounts from the aggregate `orders.refunded_vnd` plus `payments.status`.

- Remove `inspectFullyRefundedPayments` and any logic that infers per-payment amounts from `payments.status` or splits `orders.refunded_vnd` across payments.
- Source of truth: `PaymentService.ListRefunds` (by `order_id`, which for surcharge refunds is `address-surcharge:<change_id>`): per payment, committed = sum of refunds not FAILED/REJECTED (pending counts). Remaining per leg = cap of that leg (P1: order total minus applied surcharges; P2..Pn: surcharge amount) minus committed on that payment for this order.
- A refund operation (cancel compensation, failed delivery, return refund, partial return) must be idempotent across retries and crashes: the same idempotency key must always be sent with the same amount. Choose one and justify it in the report: (1) freeze the leg plan on first planning (persist legs: payment_id, amount, key on the return / order row, new forward-only migration with the next number), retries replay it; or (2) recompute deterministically from `ListRefunds`, recognizing legs already created by this operation by their idempotency key, so a created leg is never re-sent with a different amount. Prefer (1) if (2) needs more than a few lines of reasoning.
- `RecordPaymentRefunded` / return matching: a refund must be attributed to the return and counted in `orders.refunded_vnd` exactly once, whatever the order of `payment.refunded` events across legs; `MatchReturnRefundEvent` must recognize surcharge leg keys (fix P1-6 and make `docs/contracts.md:864` match the code).
- A return moves to REFUNDED only when **every** leg of that return is settled (not when an aggregate looks large enough). `ComputeEffectiveReturnRefunded` must use the legs, not only `rr.RefundID` (P1-5). The final COMPLETED vs RETURNED decision must be right for the scenarios in P1-4 and P1-5.
- P2-2: a failed surcharge leg in step 2 must be retried by the watchdog even after the P1 leg's `payment.refunded(pending)` recorded `RefundID`.

### C. F11 must hold across legs (P2-1)

The large-refund two-person approval applies to the total refunded by one return operation, and a surcharge leg must never bypass it: if the operation's total is at or above the threshold, every leg requires approval (or the whole operation waits for one approval); a surcharge-only operation at or above the threshold requires approval. Implement where the threshold is known (`payment`) or pass what `payment` needs; explain the choice. Test both review scenarios.

### D. Lock order

Every changed path keeps `payments -> payment_shop_allocations -> ledger_accounts`, multi-row locks `ORDER BY id`. If a payments lock is still needed in the order-completed path, take it before `backfill_allocation_order_code_tx`. Test: completed-order settle with `order_code` NULL on the allocation.

### E. Fix the two PG test bugs manager's test-db found

- `services/order/internal/store/t27_ledger_c_pg_test.go:68`: fixture inserts a second open address change for the same order, violating `idx_order_address_changes_one_open_per_order`. Use valid states.
- `services/payment/tests/pg_t27_ledger_c_integration.rs:592`: asserts `FailedPrecondition` but the code (correctly) returns `RefundExceedsPaid { remaining_vnd: 5000, requested_vnd: 6000 }`. Assert the real variant.

## Required tests (each red before your fix where it is a bug, green after)

Unit and/or PG tests for: MARKETPLACE order (P1 covers O1 + O2) with a surcharge on O1, return and cancel; manual partial refund on P2 then cancel; two surcharges P2 + P3 with P1 already fully refunded and a partial return (P1-4); crash after `CreateRefund` of a surcharge leg before `RefundID` is saved (P1-6); F11 total across legs and surcharge-only large refund (P2-1); legacy surcharge (allocation `order_id = address-surcharge:*`) plus BUYER return fee (P1-2); aborted-but-paid surcharge is refunded reliably and never settled into `shipping_fee_payable` (P1-1); completed order with `order_code` NULL allocation (P1-3); async VietQR settlement in both orders (P1 first, P2 first). Assert balances (escrow_liability 0, refunds total = P1 + P2 exactly, return status, order status), not only absence of errors. Mocks of `GetPayment`/`ListRefunds` must behave like the real payment (pending refunds count as committed; `payments.status` flips at commit, not at settle).

## Checks before reporting

`services/order`: `sqlc generate` (if queries change), gofmt, `go vet`, `golangci-lint run`, `go test -race -count=1 ./...`. `services/payment`: `cargo fmt --all -- --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`, `cargo test --no-run`. `make proto` + `buf lint` if proto changes. Do not run docker, `make test-db`, `make e2e`; do not commit. Manager runs test-db and an independent re-review.

## Report

`/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t27b-round2-report.md`, Vietnamese: for each review finding P0-1 .. P2-2 and each item A-E, what you changed (`file:line`) and which test proves it (red before, green after), the rolling-deploy walk-through, the IDEM-01 decision with evidence, migrations added, and anything left undone. Model: `gemini-4-neon-xhigh` for everything; no built-in `pro`/`flash` subagents.
