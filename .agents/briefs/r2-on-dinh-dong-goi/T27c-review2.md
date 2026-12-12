# T27c: independent re-review of T27 round 2 (money flow), read-only

Read `CHUNG.md` first. **Do not edit any file in the repo.** Write only `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t27c-review2-report.md`.

## Inputs

- Round 2 brief: `.agents/briefs/r2-on-dinh-dong-goi/T27b-round2.md` (design decisions A-E).
- First review (10 findings P0-1 .. P2-2): `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t27r-review-report.md`.
- Coder's round 2 report: `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t27b-round2-report.md`.
- The change: uncommitted `git diff` plus untracked files in `/Users/Apple/Document/nexusmart-on-dinh-dong-goi` against `HEAD` (`6e1ec823`, which equals the code of `5989ec86`). Use `git status`, `git diff`, and read the new files.

## Questions

1. For each of the 10 first-review findings: is it really fixed? Re-run the scenario from the first review against the new code by reading it, and name the test that covers it. Do not trust the coder's table; check the test asserts the outcome (balances, statuses, exact refund totals), not only no error.
2. New defects introduced by round 2, especially:
   - frozen refund legs (`return_requests.refund_legs_json`, `orders.compensation_refund_legs_json`, migration `0028`): can a frozen plan become wrong (manual refund, approval rejected, refund FAILED at the provider, new surcharge applied after freezing)? Is the plan ever re-planned with the same idempotency key and a different amount? Can `refund_done` flip true while a leg is unsettled, or never flip?
   - legs status transitions on `payment.refunded` / `refund_settled` / `refund_rejected` / `refund_failed` events in any order, duplicated, or for a refund that is not part of the plan;
   - F11 `operation_total_vnd`: can a non-service caller or a crafted request use it to raise or lower the approval amount? Does holding legs 1..N until leg 0 is approved ever leave legs uncreated forever (approval of leg 0 arrives before order saved state, approval event lost, approved then leg 0 FAILED)?
   - `ListRefunds` opened to `order-service` (`services/payment/src/auth.rs` allowlist, `grpc.rs`): object-level checks, pagination, and whether `order` treats a transient error correctly (fail-closed, retried) without wedging;
   - aborted-paid surcharge refund retry (`surcharge_refund_done`, claim query): exactly-once, interaction with a late payment webhook, with order cancel, with the main order's own refund legs;
   - `surcharge_refs` only APPLIED/COMPLETED and paid; what happens when a surcharge is applied between freezing a plan and sending `order.completed`;
   - `Refund.affects_escrow` new field: who sets it, is it right for late-payment refunds and for normal refunds.
3. The coder dropped the IDEM-01 key change, arguing no reachable `(order_id, shop_id)` collision exists at `5989ec86` (unique partial indexes in payment migration 0023, supersede cancels allocations, late webhooks refund with `affects_escrow = FALSE`). Verify or refute with code references.
4. Rolling deploy table in the coder's report section 4: verify each cell by reading code (old = `5989ec86`, use `git show 5989ec86:<path>`). Any cell that loses money or double-pays is P0.
5. Lock order `payments -> payment_shop_allocations -> ledger_accounts` (multi-row `ORDER BY id`) on every changed payment path, and ledger balance (debits = credits) for every changed builder.
6. Migration `0028`: forward-only, idempotent (`IF NOT EXISTS`), safe on a prod DB with existing rows (defaults), numbering correct for `order`.
7. `docs/contracts.md` matches the code for every changed RPC, field and event.

Do not report formatting, naming, comments, or anything outside the money flow.

## Report

Vietnamese. Verdict first (ĐẠT / CHƯA ĐẠT). Then findings, most severe first: P0/P1/P2, `file:line`, concrete scenario with amounts and event order, effect, confidence (confirmed by reading code / plausible). Then the 10-finding checklist with verdict and covering test. Then items with nothing found and what you checked. Model: `gemini-4-neon-xhigh` for everything; no built-in `pro`/`flash` subagents.
