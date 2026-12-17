---
name: assistant-model-choice-2026-12-12
description: Live eval of the storefront AI assistant (12/12) and the pending prod model/env decision; Anthropic API quirks found
metadata:
  node_type: memory
  type: project
  originSessionId: 1839f7d9-e47e-4238-a5a5-961a109415b7
  modified: 2026-12-12T07:10:41.361Z
---

Branch `fix/assistant-chat-ux` (HEAD 62680f75, merged into main as 337a6935) holds the agent optimisation (prompt caching, compact tool results, prompt_v4, gzip SSE fix). Gates green on 62680f75: lint, test-db, e2e, e2e-web 97/97; `make test` had one pre-existing flaky `TestUCAI11_OpenAIEmbedder_Timeout` (40 ms timeout under load).

Measured (prompt_v4, 26-case subset + 36 injection): Sonnet 5.5 effort low 24/26, $0.0029/case, total p50 2.7 s; Haiku 5.5 low 24/26, $0.0002/case, p50 1.9 s; Sonnet 4.6 18/26, $0.0052/case. Remaining 5.x fails EVAL-047 (grader negation false positive) and EVAL-076 (mock GetOrder error not 404) are eval bugs, not model bugs. Owner approved ~$8 for live evals; ~$7.9 spent.

Owner approved; deployed 12/12 14:20: prod = main = 337a6935 with LLM_MODEL=claude-sonnet-5-5, LLM_EFFORT=low, LLM_FALLBACK_MODEL=claude-haiku-5-5 (user token limit already 1M). Rollback: `~/nexusmart-prod-backups/env/env.bak-20261212T141916-pre-sonnet55` + DB snapshot `pre-deploy-337a6935`. Follow-ups (flash sale prices in search_products + chat cards, support dock bottom-left on desktop /cart, eval grader 047/076, prompt_v5) merged to main as fa38b968 and deployed 12/12 15:29 with owner approval; snapshot `pre-deploy-fa38b968`.

API facts measured: `temperature` returns 400 on claude-sonnet-5-5 and claude-haiku-5-5; Sonnet 5.5 buffers each round's text server-side when tools are defined (whole answer appears at once), Haiku 5.5 streams; Go's default `Accept-Encoding: gzip` made Anthropic SSE arrive in bursts (fixed with `identity`).

**Why:** model choice was measured, not guessed; see [[prod-down-pending-decision]] for prod rules.
**How to apply:** keep Sonnet 5.5 low unless new measurements say otherwise; reuse `.runs/tro-ly-chat/eval-subset.sh` for cheap re-checks.
