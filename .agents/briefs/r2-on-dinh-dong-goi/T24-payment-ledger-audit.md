# T24 — Audit payment business logic: ledger, escrow, payout, COD reconciliation (read-only)

Read `CHUNG.md` first. This is the remaining item in group E of `docs/research/on-dinh-dong-goi/kien-truc-bao-mat.md` §2.2: "Ledger, escrow, payout and COD reconciliation in payment have not been audited for business logic". **Read only, do not edit any file** except the report. Another agy is editing `services/payment/src/grpc.rs` (auth for CreatePayment/CancelPayment), so read the current code as it is and do not report on the auth part of those two RPCs.

## Scope

`services/payment/src/{ledger.rs,service.rs,workers.rs,domain.rs,grpc.rs,user_bank.rs}`, payment migrations (`services/payment/migrations/`), plus the order/shipping callers when needed to understand the flow (`services/order`, `services/shipping`: read only).

## Invariants to check (each one: holds / broken / unsure, with file:line)

1. **Double-entry:** every journal entry has total debits equal to total credits. Is this enforced by a DB constraint or only by code? Is there a path that writes one side only (early error, partial transaction)?
2. **Refunds:** total refunds ≤ amount paid, including two concurrent refunds (lock/`FOR UPDATE`/constraint?), and partial refunds plus a return-fee refund (the buyer-paid return fee is booked to the platform, owner decision 11/12).
3. **Escrow:** the hold for the seller is released exactly once per order, not before the conditions (delivered + window), and released escrow is reversed when a refund happens afterwards. Do a release and a refund race?
4. **Payout/withdrawal:** a seller cannot withdraw more than the available balance (including two concurrent requests). The payout destination account belongs to the right shop (`user_bank.rs`). Is the balance restored when a payout fails?
5. **COD reconciliation:** the collected amount compared with the order total, `AdjustCODShippingFee`, idempotency per shipment/event, a COD order cancelled after pickup.
6. **Fees/commission:** integer rounding (int64 VND), fees not negative, totals not overflowing.
7. **Idempotency:** retries of the same event/webhook/worker job do not record the ledger twice (beyond v-05 already known: `provider_tx_id` mismatch between webhook and polling; do not repeat it).

## Output

Report in Vietnamese at `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t24-payment-ledger-audit-report.md`:

- An invariants table: status, evidence file:line.
- For each "broken" or "unsure" item:
  - concrete scenario (actor, steps, wrong figure);
  - whether it can be confirmed with existing tests (unit / test-db `services/payment/tests/`) and how;
  - estimated severity;
  - smallest fix (describe only, do not write code).
- Clearly separate "proven by reading code" from "suspected, needs a running test".

Task ID: `t24-payment-ledger-audit`.
