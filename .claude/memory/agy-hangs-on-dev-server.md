---
name: agy-hangs-on-dev-server
description: "An agy run that starts `next dev` (or any server) in the background never finishes (\"Root agent idle; waiting for 1 background task\"); kill the server on its assigned port"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 9d0ef384-a899-4a04-b29f-906dc00378c5
  modified: 2026-12-14T19:19:34.265Z
---

If an agy task starts a long-running server in the background, such as `next dev` on its assigned port, agy waits for that task forever. Its log ends with "Root agent idle; waiting for 1 background task(s)" and the wrapper never exits.

**Why:** on 15/12, F3 (hydration #418 diagnosis) hung this way. It finished and wrote its report only after the manager killed the `next-server` on port 3411.

**How to apply:**
- When a brief lets agy run a dev server, assign it a dedicated port and say so in the brief. Also tell agy to stop the server before reporting.
- If the run goes idle, kill only the process on that assigned port (`lsof -ti :<port>`). Never kill 3111 or 4777.

Related: [[agy-orchestration-autonomy]], [[agy-pg-tests-skip-silently]].
