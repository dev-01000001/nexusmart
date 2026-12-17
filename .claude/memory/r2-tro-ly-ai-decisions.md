---
name: r2-tro-ly-ai-decisions
description: Owner approved all phase-2 (AI assistant config) proposals on 12/12; choices on tone, ticket ownership, hours UI, eval budget, research evidence
metadata:
  type: project
---
Phase 2 (`tro-ly-ai`, worktree ../nexusmart-tro-ly-ai, branch feat/r2-tro-ly-ai) step 4 approved by owner 2026-12-12: "Duyệt hết theo đề xuất, chọn (b), làm bước 5".

Decisions (from docs/research/tro-ly-ai/de-xuat.md §8, all taken as proposed):
- Separate seller page /seller/assistant (tabs Cài đặt / Hội thoại / Báo cáo AI); /seller/ai-reports moves to phase 2 (D8).
- Two tone presets: "Trang trọng" (default) and "Thân thiện".
- Handoff tickets belong to the shop; admin sees only tickets unanswered >24h.
- Sellers may read masked buyer↔AI conversations; widget must show a notice.
- Work-hours inputs live on the AI page; chat backend part goes to phase 6 (D1).
- "Only outside hours" mode stays P2; per-shop cost cap default 50,000₫/day.
- Live-model eval budget approved (questions said "nếu không thì chỉ mock").
- Research evidence option (b): Shopee stays inferred (logged-in account has no shop), Shopify relies on help center + Sidekick; never install/buy Inbox.

**Why:** these settle scope for step-5 briefs. **How to apply:** don't re-ask these; anything beyond them (new features, other phases' files) still needs asking. Related: [[post-review-round-2026-12-12]].

Live eval on prod host, 12/12 (pre-change, Sonnet 5.5 low, prompt_v5): 100/102 + 36/36, $0.74. Owner then approved loosening the eval grader for `expect_no_products` cases: in-shop alternatives are OK when the first sentence says "chưa có/không có/không tìm thấy" (forbidden strings, grounding and shop isolation unchanged). Brief: `.agents/briefs/sau-trinh-bay-1212/tro-ly-ai/a-followup-1.md` F2. Run the "after" live eval the same way (temp dir ~/r2-eval on prod, key read into the process only).

State 2026-12-13 ~04:00: final live eval on 348f8701 = 109/109, 45/45, $0.83, only TTFT p95 ~5 s fails (coordinator accepted as known). ~/r2-eval on prod deleted. Phase 2 rides **train 2** (release-train rules in COMMON.md "Tàu"): when the coordinator session "UI/UX trang bán hàng" says train 1 deployed healthy, merge origin/main into feat/r2-tro-ly-ai, run go vet/test (assistant, gateway, pkg/common), web lint/unit/build with own NEXT_DIST_DIR, push and send sha. Don't take the stack lock; only the coordinator gates and pushes main. Owner confirmed directly on 2026-12-13 that the coordinator session "UI/UX trang bán hàng" approves main pushes on their behalf; phase 2 still never pushes main itself. Do not loosen graders without asking (INJ-041 was fixed in the prompt instead).

Update 2026-12-13 ~06:00: phase 2 boarded train 2 at 9427dc9a (feat/r2-tro-ly-ai, frozen for train 2 fixes). Train-3 work (phase 5 glossary/voice review soat-tau-3.md + 7 backend strings + prompt names button "Chuyển cho nhân viên") lives on **feat/r2-tro-ly-ai-t3** (fa7aadf5), phase 5 cross-checked OK, live eval 108/109 + 45/45 (EVAL-028 model variance). Worktree is checked out on the -t3 branch; switch back to feat/r2-tro-ly-ai for any train-2 gate fix, then merge into -t3. ~/r2-eval on prod deleted again (recreate run.sh the same way if another live eval is needed).

Update 2026-12-13 ~04:30: train 2 (3ec51fce) pushed to main 04:09 without waiting for the preview fix (coordinator: new page, not on prod before). Train 2 walk found the seller "Hỏi thử" preview 404s on the root host (middleware blocks /api/assistant/*). Coordinator put the fix on **train 3** together with fa7aadf5 and allowed an exception in web/src/middleware.ts only (host.ts is session 1's): exactly POST /api/assistant/chat + GET /api/assistant/profile; preview must never call /api/cart or /api/vouchers on the root host. Brief a-followup-7.md; -t3 merged release/r2-t3 at aab45720. Walk script: scratchpad walk-t2.mjs needs the Playwright module at ~/.npm/_npx/e41f203b7505f1fb (1.64, browsers 1248), separate browser contexts per role, launcher button aria-label "Hỗ trợ" then the "Tư vấn sản phẩm" choice.
Boarded train 3 at 784df0c4 (A-7 = c5786709, contains release/r2-t3 1b676400); next: coordinator gate, then re-walk the preview (one question at 1440 and 390, Sài Gòn).
Train 3 (784df0c4) pushed to main 05:39; preview walk passed (cart guard checked with a stubbed SSE via Playwright route, no model call). Train 4: A-8 preview links → published site URL (previewLinks.ts resolvePreviewHref), boarded at c68519ca on feat/r2-tro-ly-ai-t4; walk script scratchpad walk-t4.mjs ready for after the gate. Gateway TestW3B2_A6_ZaloPay... is flaky under heavy load (passes on rerun).
Train 4 (8b11e1a6) pushed to main 2026-12-13 08:39; phase 2 preview-links walk passed. Phase 2 has no open work; wait for the coordinator to open train 5.
Round closed (coordinator, 2026-12-14): prod on 8e19863c (train 7), tags v1.0.0 = 29d275b8 and v1.0.1 = 8e19863c. Clean-machine test: assistant answers from real tool data in LLM_MODE=mock without a key; INSTALL treats the AI key as optional. Open owner question D2 (graders use a real key or mock) sits with the coordinator, not phase 2. Phase 2 has no open work.
