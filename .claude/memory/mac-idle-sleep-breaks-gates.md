---
name: mac-idle-sleep-breaks-gates
description: Mac idle-sleeps mid-gate; e2e then fails with Unauthenticated/expired OTP. Wrap long gates and agy runs in caffeinate
metadata:
  node_type: memory
  type: feedback
  originSessionId: 9d0ef384-a899-4a04-b29f-906dc00378c5
  modified: 2026-12-15T00:58:27.546Z
---

The Mac (main machine since 2026-12-10) goes into Idle Sleep about 2 minutes after the user is away, even on AC power. Long background jobs then stall. On 15/12 gate `rv1412-g6` hit this: test-db took 1h40m instead of about 9 minutes, and e2e and e2e-web failed with `invalid or expired access token` and `invalid or expired otp`. The cause was 15-minute JWTs and OTPs expiring while the machine slept. The code was fine. agy also failed with `connection reset by peer` in the same window.

**Why:** a gate that fails because the machine slept looks exactly like a code regression. You then waste a round chasing it, or worse, report a false red.

**How to apply:**
- Run every long gate as `caffeinate -dimsu bash .runs/dem-0812/snap-gate.sh ...`.
- Before long agy, swarm or review runs, start `nohup caffeinate -dimsu -t 7200 &`.
- If e2e fails across unrelated services with Unauthenticated errors, or a step takes far longer than usual, check `pmset -g log | grep -E 'Sleep|Wake'` for that window before debugging code.

Related: [[agy-pg-tests-skip-silently]], [[review-1412-round]].
