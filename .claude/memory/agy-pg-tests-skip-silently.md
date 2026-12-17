---
name: agy-pg-tests-skip-silently
description: "agy reports new Postgres tests as \"ok\" when they actually skipped (no TEST_*_DB_URL); verify on real PG and grep \"skipping\" before accepting"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 22676a60-12f4-49a1-9084-41a4bc25c524
  modified: 2026-12-14T19:19:30.531Z
---

PG integration tests in NexusMart (Rust payment, Go order/store) return early with a `skipping ...: TEST_*_DB_URL not set` line when no DB URL is set, and the harness still prints `ok`. agy runs without Docker, so its reports routinely list new PG tests as passing when they never ran.

**Why:** 13/12, T31 `pg_t31_seller_balance_withdrawable_vnd_nets_fee_receivable` was reported "ok" by agy, then failed on the first real Postgres run (wrong read-only assertion). The coordinator session made it a rule: always grep "skipping" in the log before calling a PG test ok.

**How to apply:**
- Never accept an agy "ok" for a PG test at face value.
- Before accepting, run it on a real Postgres: full `make test-db`, or a throwaway `postgres:16-alpine` container with `TEST_PAYMENT_DB_URL` / `TEST_ORDER_DB_URL` and `cargo test --no-fail-fast`.
- Grep the log for `skipping`; the count must be 0.
- In briefs for PG tests, require agy itself to run them on a throwaway container and paste the real output.

- For fix loops, start one throwaway Postgres yourself on a fixed host port, create the service DBs, and paste the `TEST_*_DB_URL` values into the agy prompt. On 15/12 (review-1412, port 60279) agy could then reproduce the red test and iterate on its own. Remove the container afterwards.

Related: [[agy-orchestration-autonomy]], [[agy-hangs-on-dev-server]].
