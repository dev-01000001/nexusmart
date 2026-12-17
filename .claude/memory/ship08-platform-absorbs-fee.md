---
name: ship08-platform-absorbs-fee
description: "Owner decision 2026-12-11: buyer-borne return shipping fee on a return closed without refund is booked to the platform, not a buyer receivable"
metadata:
  node_type: memory
  type: project
  originSessionId: 4472ab5a-4ee2-4ac0-b98a-329821c1708b
  modified: 2026-12-11T11:55:54.437Z
---

UC-SHIP08 policy confirmed by the owner on 2026-12-11: when the return fee bearer is BUYER but the request closes without a refund (admin rejects the complaint, or an exchange is approved), there is no refund to deduct the fee from, so the fee is booked to the PLATFORM. The stored bearer stays BUYER (commit 0f8d777b).

**Why:** the alternative (buyer receivable) needs an ADR, schema change and a collection flow; the owner kept the simple policy.

**How to apply:** do not flag this as a gap in UC rechecks; do not add buyer debt for this case unless the owner reverses it. Related: [[prod-down-pending-decision]].
