---
name: post-review-round-2026-12-12
description: "After the 12/12 advisor presentation the owner wants a research-first fix round (UI/UX, copy, AI agent config, storefront editor), Shopify as main reference"
metadata:
  node_type: memory
  type: project
  originSessionId: 0e874d79-49e5-417d-b03a-f62a3256b60a
  modified: 2026-12-13T18:03:16.284Z
---

After presenting progress to the thesis advisor on 2026-12-12, the owner judged that the UI/UX is not up to standard, the copy is weak, the seller AI-agent configuration is shallow (only `suggest_reply_enabled`), and the per-shop storefront editor (`/seller/site`) is hard to use. They asked that each part be its own session that first researches how other platforms do it (Shopify first, since NexusMart is modeled on it; then Shopee, Haravan/Sapo) before any implementation.

Prompts and shared rules: `.agents/briefs/sau-trinh-bay-1212/{PROMPTS,COMMON}.md` (pushed to main, last 2670ec54). Reusable agy research agent: `.agents/agents/ux-researcher.md`.

The thesis advisor's own feedback (12/12): package the product early, walk every flow, no bugs, services cooperating, correct architecture, security standard. So session 6 is release hardening (flows, architecture, security, packaging, admin flows) and every session fixes bugs before UX improvements. Owner approved (12/12) a logged-in Shopify trial store and their Shopee seller account in Chrome: the Shopify trial may be clicked around without saving or publishing; Shopee is view-only.

**Why:** the owner is unhappy with how things look after the presentation and wants decisions grounded in how Shopify/Shopee work, not guesses.

**How to apply:** in these sessions, stop after the research and gap table and wait for the owner's approval before agy codes. Login-only screens (Shopify admin/theme editor, Shopee Seller Centre) only via the owner's own logged-in Chrome when they say so; never invent what they look like. Related: [[real-browser-testing]], [[ui-unify-2026-12-12]], [[agy-orchestration-autonomy]].

Logins (owner 12/12 "tự đăng nhập cho tôi"): sessions log in to NexusMart on their own without asking. Audit stack uses the dev seed accounts. Prod is view-only, and its credentials stay outside the repo: `~/nexusmart-prod/demo-accounts/admin.json` (added 12/12, 0600), `demo-buyer.json` and `demo-accounts/demo-accounts.json`. Never copy them into repo files, commits, logs or agy briefs.

Session 4 (website-cua-hang) reached step 4 on 2026-12-12 22:10 ICT. Worktree `../nexusmart-website-cua-hang`, branch `feat/r2-website-cua-hang` (c0fc0403), research in `docs/research/website-cua-hang/`. Waiting on owner. The P0 bug is a fake "Flash Sale" badge from static `isFlashSale` (root in `lib/server/sites.ts` and `lib/catalog-map.ts`, neither on session 4's file list), predicted to show on prod after the 12.12 window ends. The buyer@ seed account is shared and gets written by several sessions at once, so walk flows with a fresh buyer.

**Session 1, latest (2026-12-13 ~03:00 ICT):**
- **Train 1 part is done and accepted** by the coordinator (13/12 ~02:40 ICT).
  - Branch merge 7a22255f is in `release/r2-t1` f1b7e1f8. The train gate was all green: testdb PASS(11), e2e 0 FAIL, e2e-web 97/97, lint/test 0.
  - Browser walk on da-nang passed: U9 page shortcut, publish, rollback and page delete. This also proves B1/L-14 works.
  - Do not push to the train branch. Results go into nghiem-thu.md on the train-2 branch (list in `.runs/trinh-sua-website/tau2-viec.md`).
- **Train 1 is on prod** (02:51, healthy).
- **Train 2 candidate:** branch `feat/r2-trinh-sua-website-t2` (from `release/r2-t2` c5ccc1a2), commit 8458047a. It holds session 5's copy without "bạn" and `withPoliciesLink` for the mobile drawer.
  - Web checks all 0, unit 1477.
  - When called: merge the latest `origin/release/r2-t2`, rerun the checks, report the sha.
  - Joins after session 3.
- **Train 2 joined (13/12 ~04:00 ICT):**
  - Merge 35f0dbba is in `release/r2-t2`, and the audit stack ran 3ec51fce.
  - Browser walk on da-nang passed: the mobile drawer keeps "Chính sách" with a custom menu (H2), and the editor copy has no "bạn". Then rolled back to v1.
  - Results are in `tau2-viec.md` §4 (not committed) and were reported to the coordinator.
  - Both branches are frozen. The next session-1 work (writing the results into nghiem-thu.md, G2) goes on a new branch.
- **Train 4 candidate (13/12 ~05:10 ICT):** branch `feat/r2-trinh-sua-website-t3`, a2326a39 (pushed). It missed train 3, so the coordinator moved it to train 4. It holds:
  - the nghiem-thu.md §9 train-2 results;
  - G2: home text blocks are selectable from the Info preview, via `previewSelectableSections` in previewSectionSelect.ts;
  - the ".." fix in the suspension-reason alert, reusing session 3's `endsWithSentencePunctuation`.
- **When train 4 opens:**
  - merge origin/main (or release/r2-t4);
  - run the web checks and a build;
  - browser-check G2 on da-nang at 1440/390, and count duplicate ids in the iframe;
  - report the sha.
  - While a gate runs: no stack lock and no build.
- **Reported to the coordinator for train 4 (13/12 ~06:00):** b9796b7f, after merging release/r2-t4 784df0c4.
  - Web checks green: unit 1505, build 0.
  - G2 browser check passed at 1440/390 with 0 duplicate ids. da-nang data unchanged.
  - The branch is now frozen.
  - The coordinator merged it into release/r2-t4 as a9ef3b3f.
- **Second train-4 branch, done (13/12 ~07:30):** `feat/r2-trinh-sua-website-t4` at 904ae292 was fast-forwarded into release/r2-t4.
  - It holds the G2 results in nghiem-thu.md §10.
  - It also makes the editor preview hide "Flash Sale" like the live site: `loadShopHasFlashSale` feeds `previewDataset.hasFlashSale`, which reaches all 5 SitePreviewContent call sites.
  - Light web checks green (unit 1521). No separate build was run: the coordinator builds it in the train-4 gate.
  - No session-1 work is pending. Only the post-release items remain: U3 and full B3 (de-xuat.md §7).
  - Train 4 (8b11e1a6) passed session 1's integrated browser check. It was pushed to main at 08:39 on 13/12 and is deploying. Results are in tau2-viec.md §6, not yet in nghiem-thu.md.
- Since step 5, the branch adds:
  - a B2 ui-flows scenario;
  - U9 (quick-add a content page to the menu, plus an `add_page` deep link);
  - after deleting a block, the selection moves to the next block, or the previous one if it was last;
  - plain-language messages in `templateValidator.ts`.
- Unit tests 1286/1286. Build 0.
- **When called:**
  - merge `origin/release/r2-t1`;
  - rerun lint, unit and build (own `NEXT_DIST_DIR`, revert `tsconfig.json`);
  - push, then report the sha.
- **After the train gate:** publish on bach-dang to check that the storefront menu shows the new item. This checks both U9 and B1. The coordinator allowed publishing on the audit stack at that point.
- **Train 2 list:** `.runs/trinh-sua-website/tau2-viec.md` in the main tree. It holds session 5's "bạn"-free strings and G2. Do this on a separate branch.

Session 1 (trinh-sua-website) step 5, as of 2026-12-13 around 01:40 ICT:
- **Done on `feat/r2-trinh-sua-website`** (latest 1ff8de3e, pushed):
  - "bước một": B2–B6, U1, U2, U4–U8, U10, U12;
  - W1–W3 from session 4;
  - v-31 from session 6;
  - U5-T1, found during acceptance.
- **Report:** `docs/research/trinh-sua-website/nghiem-thu.md`.
- **Local gate:** `make lint`/`make test` 0, web 1282 unit pass. Browser 390/1440 passed.
- **Still open:** snap-gate. Yielded the stack to session 6. A push sha needs testdb=0, which needs session 6's chat fix on main first. Then merge main and gate once.
- **Coordination:** owner-approval duties now go via the "UI/UX trang bán hàng" coordinator session (COMMON.md "Điều phối", main 2df2ec31). Session 1 still asks the owner in chat before pushing main.
- **Owner answer, 13/12 21:10:** "Cho lên prod cùng tàu r2-t1, làm tiếp tàu 2".
  - This approves after the fact what the coordinator had already done.
  - At that time prod ran 8b11e1a6 (train 4, deployed 08:52), which holds all of session 1's work.
- **Session 1 loose end after the round closed (14/12):** the integrated train-4 check (preview Flash Sale hide/show plus G2 on 8b11e1a6) is recorded only in `.runs/trinh-sua-website/tau2-viec.md` §6, not in `docs/research/trinh-sua-website/nghiem-thu.md`. It is docs only and needs a new branch if wanted.
- **Gotcha:** golangci-lint fails "parallel golangci-lint is running" when another session lints. Use `GOLANGCI_LINT_CACHE=<own dir>`.

Session 1 had reached step 4 on 2026-12-12 around 22:40 ICT.
- Worktree `../nexusmart-trinh-sua-website`, branch `feat/r2-trinh-sua-website` (7567d530), research in `docs/research/trinh-sua-website/`.
- P0 B1: publish, rollback and page delete do not reach the live storefront through the Next fetch cache. Handed to session 6 as L-14.
- The only live reproduction is the long-running `nexusmart-audit-web-1` process, and any web rebuild erases it.
- The Shopee account in Chrome is not a registered seller (Seller Centre redirects to onboarding), so Shopee screens are unseen.

Session 5 (cau-chu) is done for train r2-t1 (coordinator accepted its browser walk on train sha f1b7e1f8, 2026-12-13 ~02:40 ICT).
- Worktree `../nexusmart-cau-chu`, branch `feat/r2-cau-chu` (86489add, frozen: no more commits). Results are in `docs/research/cau-chu/de-xuat.md` §10.
- Train 1 (f1b7e1f8) deployed to prod 2026-12-13 02:51 ICT, healthy.
- Train 2: `feat/r2-cau-chu-t2` 1e394abd (drop `isGuardrailText` fallback in error-map, rg-proved safe) is in `release/r2-t2`. After the train-2 gate, run `acc5.mjs` (L14 on /seller/products/new, 390+1440) with an e2e seller from that gate run.
- Train 2 (3ec51fce) deployed 2026-12-13 04:22 healthy; L14 walk passed. Train 3 (784df0c4, includes session 2's copy fixes 7bf8fcc2 + backend fa7aadf5, both checked) pushed to main 05:39.
- Session 1's 13 seller-site "bạn" fixes are on main (8458047a), checked. Six more seller-onboarding "bạn" strings (orderMeta.ts getShopStatusInfo, SellerShopOnboarding.tsx) handed to session 3 for train 4; session 5 has no train-4 branch.
- Train 3 deployed 05:53. Train 4 (8b11e1a6: session 3's onboarding 879d4491 + finance/INSUFFICIENT_BALANCE copy 3c69fe33, session 3 edited error-map.ts:552 with session 5's consent) pushed to main 08:39; browser re-read passed. Train-5 items sent to session 3: SellerFinanceClient.tsx :740 and :1511 still say "bạn", :608 hint shows "Có thể tạo lệnh rút" at 0₫.
- Session 1 owns the seller-site "bạn" copy fixes (13 strings, replacement list sent by session 5) for train 2; check its sha against that list.
- Session 4 holds 5 BFF error-masking items that start after this merge (de-xuat §7).

Session 4 step 5 (P1 bugs), as of 2026-12-12 around 23:40 ICT:
- **Fixed:** L2, L3, L4, L5 and L13 on branch `feat/r2-website-cua-hang` (wip 3ee1f384, pushed). Browser before/after passed at 390 and 1440 px.
- **Acceptance notes:** `docs/research/website-cua-hang/nghiem-thu-p1.md`.
- **Still to do:** ponytail trims by swarms A/B/C, then the full snap-gate. The audit lock was held by cau-chu.
- **L14:** waits for session 6's flash API `c335a656` to reach main.
- **How the audit test data was made:**
  - DELIVERED orders via REST, then seller confirm and ship, then a signed GHN "delivered" webhook. The secret comes from `docker exec printenv`, never written down.
  - Short flash windows via admin create, then seller register, then admin approve.
- **Gotcha:** test orders reserve stock, and the cart then clamps quantities. Cancel test orders after each run.
- **Gate update, 2026-12-13 00:32 ICT:**
  - On code commit 9bbaecc3 (docs head 027281c9): lint 0, unit go/rust 0, test-py 0 in the worktree, up/e2e/e2e-web 0.
  - test-db is 2 only because of the chat greeting failure already on main (L-01), fixed by session 6's eadaf8f6. test-db.sh stops at the first failing service.
  - **Waiting on:** owner approval to merge, which pushes main and deploys prod.
  - **Next round, after session 6's branch reaches main:** L14 and L-19 error codes.
- **Owner decision, 2026-12-13:** merge `feat/r2-website-cua-hang` into main after session 6's branch, then gate main again.
  - Plan: wait for `origin/feat/r2-on-dinh-dong-goi` to land on main, then merge on top, run the full snap-gate on the merge commit, and push main only if it is green.
  - Session 6 has been asked to report the main sha.

Delegation (owner 13/12 ~01:00: "Kiểm soát cả 6 phiên cho tôi nhé, tôi để bạn tự do làm ko cần hỏi lại"): the coordinator session ("UI/UX trang bán hàng") approves for the owner. Protocol is in COMMON.md section "Điều phối" (main 2df2ec31). Sessions ask the coordinator about scope changes, file conflicts, prod .env or data, irreversible steps and main pushes. A main push (which deploys prod) needs four things: a fast-forward sha, a full gate rc on that exact sha, a 390/1440 browser walk, and one deploy at a time with each deploy watched until healthy. The shared audit stack lock (gates take about 1–1.5 h) is the bottleneck.

**Release train (decided by the coordinator, 2026-12-13 01:50 ICT; COMMON.md "Tàu", main 93538567):**
- Session 6 deploys alone first, with candidate 3753a56f plus a merge of the docs-only 93538567.
- Sessions 1–5 ride train ref `release/r2-t1` (started at 3753a56f), merging in the order 5 → 4 → 3 → 1 → 2. Each session merges the train head into its own branch, resolves its own conflicts through agy, and reports its sha. The coordinator fast-forwards the ref.
- Cutoff is when session 6 releases the lock. Only the coordinator takes the lock after that, and runs one full gate (snap-gate plus lint/test/web) on the train head.
- The train pushes to main only after session 6's deploy is healthy.
- Session 2's migration 000006 is safe under auto-rollback.
- Outcome (2026-12-13): session 6 deployed 2717434b (02:12); train 1 f1b7e1f8 (sessions 5, 4, 3, 1) deployed 02:51 after owner said "merge hết vào main và push rồi tự deploy luôn". Train 2 `release/r2-t2` holds sessions 2 (assistant, migration 000006), 6 (T23/T25/T26, order migration 0027) and 4; then 3 → 1 → 5. Train 2 3ec51fce deployed 04:22 (migrations assistant 000006 + order 0027 applied cleanly). Train 3 `release/r2-t3` 784df0c4 (sessions 3, 4 exchangeOptions, 2 preview fix via middleware exception) gating from 05:07. Train 4 candidates: T27 (L-29 refund, round 3), payout `withdrawable_vnd`, session 4 top-500 product lookup fix (wrong product image on big shops, on prod now), session 1 G2.
- Gotcha: Playwright MCP browser is often held by another session; for headless checks use `~/.npm/_npx/e41f203b7505f1fb/node_modules/playwright` (1.64, matches installed chromium-1248). The assistant migrator ignores unknown applied versions, auto-deploy never restores the DB, and the migration is additive.

**Session 4, P2 status (2026-12-13 ~01:30 ICT).**
- Branch `feat/r2-website-cua-hang-p2`: code `11279c1a`, docs `7e53a7b8`. Covers L6–L10 and L12. Browser checks at 390 and 1440 px passed on the build just before E's last tweak. The final `11279c1a` still needs a regression walk. Unit tests 1265/1265, tsc 0, build 0. Report: `docs/research/website-cua-hang/nghiem-thu-p2.md`.
- L12 is done with a client-side top progress bar (`SiteNavigationPending` mounted in `template.tsx`), not `loading.tsx`. Streaming would turn page-level `notFound()` and `redirect()` into 200 responses, and e2e-web asserts 404 on four site routes.
- L7 removes the duplicate shipment timeline only. `order_timeline_events` already records every carrier event.
- Pending:
  - rebuild and regression walk after E's last tweak (blocked while session 6 rebuilds the stack);
  - full gate with testdb=0 on the merge commit;
  - the `w2a-web.test.mjs` test-7 conflict with `feat/r2-kenh-nguoi-ban` (resolution sent to session 3).

**Session 4 on train r2-t1 (2026-12-13 ~02:40 ICT).** Boarded sha `082f9c61` (P2 + merge of `release/r2-t1`); coordinator gated train head `f1b7e1f8` green. Session 4's browser slot on `f1b7e1f8` PASSED at 390/1440 (P1 regression + L6–L10, L12); report sent to the coordinator, shots `.runs/website-cua-hang/shots/{p2,s5}-t1-*`. Coordinator pushed train 1 to main 02:37 13/12, relaying that the owner told it "merge everything and deploy" (not said to this session directly). Train 2 order: s2 → s6 → s4 (`feat/r2-website-cua-hang-t2` boarded @ `c5ccc1a2` = merge of `release/r2-t2` 5989ec86 into `992ba605`; web checks green, unit 1474/1474; no more pushes until called) → s3 → s1 → s5; coordinator calls each session; surcharge-alert browser walk after the train-2 gate. Follow-up: drop the unused `initialShipmentEvents` prop.

**Train 2 shipped (main 04:09 13/12, 3ec51fce)** with session 4's surcharge-alert fix, browser PASS at 390/1440. **Train 3** (release/r2-t3 from 3ec51fce, order s2 → s3 → s4): session 4 fixes exchange options on big shops (Kho Đại Lý, ~18.9k products): `orders/[id]/page.tsx` built them from `bundle.products`, so the bought product was missing. Fix = fetch order products by id live (`gw /api/v1/products/{id}`, per-call catch so the order page never 404s), builder on gateway SKUs. Brief `website-cua-hang/H-doi-hang.md`, branch `feat/r2-website-cua-hang-t3`. Walk data: shop `410a1426`, seller `seller-catalog@nexusmart.local`, product `76512021` (2 SKUs, deep in catalog); `mkdelivered.mjs` takes SHOP/SKU/SELLER_EMAIL/ADDR/STOP_CONFIRMED env.
Train-3 fix committed `d6b0949d` on `feat/r2-website-cua-hang-t3` (pushed, checks green, unit 1494/1494; builder tests fail ×3 on old code). Waiting for the coordinator's slot: merge `origin/release/r2-t3`, then walk with `scripts/t3walk.mjs` (build `web/.next-t3` kept for :43901). Sibling partial-catalog bugs (500-product caps in sites.ts/siteContext/catalog.ts, order line/cart labels) reported to the coordinator, not fixed.
Train 3 boarded (release/r2-t3 = 1b676400, coordinator merged); exchange walk PASS on Kho Đại Lý + Bạch Đằng (orders e69ac297, 510d69af left DELIVERED on audit). **Train 4** (opens after train 3 deploys): partial-catalog fix on `feat/r2-website-cua-hang-t4` from 1b676400, brief `I-ngoai-500.md`; coordinator approved scope: order lines (image/slug) via new shared `lib/catalog.ts` sku lookup (`/api/v1/products?shop_id&sku_ids`, batch 100), 5 BFF `app/api/orders/**` routes (buyer BFF = session 4's), flash items beyond top 500 into `buildFlashSlots` only. Cart/checkout left as cosmetic (cart items carry image_url; `/products/<uuid>` resolves).
Train-4 fix committed `7b9733a4` on `feat/r2-website-cua-hang-t4` (pushed; unit 1504/1504; 4 behavior tests fail on old sources); build `web/.next-t4` kept for the walk once train 3 deploys and the coordinator opens train 4.
Train 3 pushed to main 05:39 13/12 (784df0c4). Train 4: session 4 boarded `6360a0ec` (merge of release/r2-t4 784df0c4; unit 1505/1505); browser walk PASS on Kho Đại Lý + Bạch Đằng 390/1440 (before/after evidence `shots/t4-truoc-kdl-*`); flash bd8aa735 ended, cart line removed. Open follow-ups reported to coordinator: home `page.tsx:55`, `shopSearch.ts:511`, `sites.ts:934` rebuild flash slots from the capped product list; sku_matrix shows "500 sản phẩm" on big shops.
- Coordinator 13/12 06:20: train 3 784df0c4 deployed 05:53 rc=0, prod smoke OK. Train 4 `release/r2-t4` = a9ef3b3f (s4 6360a0ec + s1 b9796b7f, clean merge). T27 pre-flight on d1681c11 (s6 L-17+T30+T27): tags odg-t27-pf-db (testdb) and odg-t27-pf (up/e2e/e2eweb). Session 3 approved to add `unread_notifications_count` to gateway seller shell (ownership exception). Asked s6 whether post-0028 ScanPendingAddressChanges re-refunds old ABORTED+surcharge_paid rows (surcharge_refund_done defaults FALSE). Smoke scripts: run with `perl -e 'alarm 110; exec @ARGV' node smoke3.mjs > out`, never pipe to tail (hangs).
Train-4 add-on `feat/r2-website-cua-hang-t4b` @ c662a35e (merged release/r2-t4 904ae292; unit 1525/1525): home flash slots via shared `buildShopFlashSlots` + 15 s per-shop in-process TTL cache (no cache on failed batch). Note: `gw` only fetch-caches when revalidate is false or >= 3600, so site `revalidate: 30` is effectively no-store. Pending for train 5: sku_matrix "500 sản phẩm" count (use shop total if gateway gives it, else drop the number).
- Coordinator 13/12 08:35: train 4 closed at 8b11e1a6 (s4 6360a0ec+c662a35e flash cache, s1 b9796b7f+904ae292, s2 c68519ca, s6 2c0c57a4 L-17/T30/T31 withdrawable_vnd, s3 86e03c98+3c69fe33 bell badge/"Có thể rút"/copy). Gate all green (lint/test 0, testdb 11/0, e2e 480/0, e2eweb 97, web unit 1532); walks opened in parallel. T27 pre-flight d1681c11 all green (testdb 11, e2e 480, e2eweb 97); T27 rides its own train right after train 4 is healthy (s6 merges main, then full gate). Lesson: a killed snap-gate leaves an orphan `docker-buildx bake` — kill -9 it before restarting; use a distinct tag when two snap-gate runs overlap (same tag shares snapshot dir).
- Coordinator 13/12 11:45: train 4 8b11e1a6 pushed 08:39, deployed 08:52 rc=0; prod smoke OK (assistant dock opens; a "clicked" result under high local load was slowness, retest with load wait + 20s → opened). T27 train gate `tau-t27` on f02095ce (= main 8b11e1a6 + T27 7e4ead88 + tests da0f0989 + docs) started 11:40. release/r2-t5 opened at 8b11e1a6: s4 K sku_matrix total (SiteRenderer productTotal prop exception), s3 three finance copy items (:740, :1511, :608 conditional). Prod disk 97% (17G free).
- Coordinator 13/12 20:10: T27 gate on f02095ce green (lint/test 122 ok, web 1532, up=0 with 0028, e2e 480/0, e2eweb 97) but s6 browser walk found buyer refund listing misses address-surcharge legs (ListRefunds filters order_id exactly; surcharge refunds use order_id `address-surcharge:<change_id>`; buyer sees 1 leg 338k of 346k, no bank-account entry for the 8k leg). Decision (a): hold T27, s6 fixes at the root (ListRefunds by order returns its surcharge legs, object-level authz kept, buyer UI shows all legs + bank account, admin settles per leg, new e2e), then full re-gate + deploy once. Gate infra issues: network flakes (go proxy/cargo/docker hub resets) failed `up` 3x; Mac swap full (Docker VM 19.5 GB) made lint take 3h20m; use gate-serial.sh (up retry 3x, steps one at a time).
- 13/12 21:40: session 4 train 5 = `feat/r2-website-cua-hang-t5` @ 8147d536 (from main 8b11e1a6; briefs K fea00339, L b067da54). K: catalog hero badge uses gateway `total` (`productTotal` through ShopSiteRenderData → page → SiteRenderer prop exception → renderHeroSection → MultiSkuDirectory, pure `catalogCountLabel`); unit 1536/1536, build 0; browser walk pending a slot after release/r2-t5 head is merged in. L (drop unused buyer `initialShipmentEvents`) held as `.runs/website-cua-hang/L-bo-prop-thua.patch` until T27j (refund legs, also edits OrderDetailClientView.tsx + orders.server.ts) lands on main; then merge origin/main and redo L, keeping all T27j refund code. First K agy run died after ~7 h on DNS loss (Mac slept); rerun fine.
- Coordinator: K boarded, release/r2-t5 = 608ea6de (s3 a20dba0f + K). Train 5 merges main after T27 lands, then gate; L redone on new main and boarded if in time; K browser walk (KDL "19.878 sản phẩm", Bạch Đằng) opens after train-5 gate is green.
- 13/12 ~21:55: T27 on main 7742bf7c (21:38). Session 4 merged it into t5 (44d558c7, clean) and applied the L patch cleanly → 09f5b16e (pushed; unit 1540/1540, build 0). Waiting for train-5 gate + browser slot (KDL "19.878 sản phẩm", Bạch Đằng, order detail with shipment + multi-leg refunds).
- Coordinator 13/12 22:00: T27 train 7742bf7c (T27 + T27j surcharge refund legs fix + e2e 59 test fix) pushed 21:38, deployed 21:55 rc=0 (order 0028 applied, prod smoke OK); s6 running release-notes read-only checks. Train 5 release/r2-t5 = 5101f345 (s3 finance copy a20dba0f, s4 K product-total badge 8147d536, main T27, s4 L prop cleanup 09f5b16e) — web-only vs main, web-scoped gate green (up, e2eweb 97, unit 1541); walks opened for s4 and s3. Prod disk ~10G free: cause is the owner's Windows VM image ~/.cache/ms-win10/storage/data.img (64G, growing) on the prod box; not touched — owner to move/stop it. deploy.sh aborts+restores below 8G free.
- Train-5 gate 5101f345 green (e2eweb 97/97, unit 1541). Session 4 walk on :43000 ALL PASS 390/1440 (`scripts/t5walk.mjs`, shots `t5-*`): KDL badge "19.878 sản phẩm"; Bạch Đằng (atelier hero, no badge) no regression; orders e69ac297/510d69af show carrier + tracking + 5-event journey. Multi-leg refund skipped (no access to s6 buyer data).
- 13/12 22:15 train 5 (5101f345: s3 finance hint, s4 catalog count + order detail cleanup) deployed rc=0, smoke OK. release/r2-t6 opened at 5101f345. Train 6 = s6 T33 (make demo/INSTALL), T34 (RELEASE_NOTES, TEST_REPORT, SECURITY_REPORT), T35 (L-33 fixes REF-03, REF-04b, COD-02; needs full gate incl. e2e 59 + testdb) + s3 docs 9f52e441. After train 6 deploys: coordinator tags v1.0.0 on that main sha; then clean-machine Docker slot for s6 (stop audit stack, not down -v). Defaults given to s6: grader self-builds (no GHCR push), nobody edits bao-cao-do-an/ (owner edits slides). Open owner questions: deadline + required deliverables, grader machine (Docker/RAM/network), AI key real vs none. L-10 closed (prod per-client rate limit OK).
- Train 5 5101f345 on prod 22:15:37 rc=0; release/r2-t6 opened at 5101f345. Timeline-order note verified as a real backend bug: order store bridges CONFIRMED/PREPARING→SHIPPING→DELIVERED|RETURNED in one tx (`postgres.go:2793/2855`), `order_timeline_events.created_at DEFAULT NOW()` = tx start → identical µs timestamps, list tie-broken by random UUID id. Proposed fix: `InsertTimelineEvent` uses `clock_timestamp()` + sqlc generate + PG test (needs make test-db in gate). Owned by session 6; asked coordinator to route to s6 or grant session 4 an exception.
- Coordinator chose option (1): session 6 fixes the timeline tie as T36 on train 6 (clock_timestamp() in InsertTimelineEvent, PG test x20; s6's T35 already owns orders.sql/orders.sql.go). Session 4 makes no web change; after the train-6 gate, walk a NEW bridged order on audit (mkdelivered.mjs: shipment then delivered webhook without picked_up) and confirm SHIPPING shows below DELIVERED (old rows keep tied timestamps).
- Train 6 (session 4): `feat/r2-website-cua-hang-t6` @ f825f524 from release/r2-t6 161d2269 (brief M f074afb9): day-aware flash window label — `formatSlotWindowLabel` moved verbatim from FlashSaleClient into `features/commerce/flashSaleHelpers.ts`, SiteRenderer home flash block uses it (1 import + 1 line, coordinator exception; same-day text now "21:00 đến 22:00"). Unit 1542/1542, build 0. Pending: walk after train-6 gate (cross-day label + T36 timeline on a new bridged order).
- 13/12 23:25: train-6 walk on audit f3ffa54d PASS: M label (cross-day "đến 00:23, 15/12" home + /flash-sale; same-day "23:21 đến 23:39") and T36 (new bridged order 1713703a: DB SHIPPING .899974 < DELIVERED .901189; buyer newest-first, seller "Lịch sử đơn hàng" oldest-first both right; admin has no order-detail UI, API order right). Test flashes be0b802f/3826523b/c3203fb2 ended. NEW GAP (P2): site home flash block drops items whose product is outside the 500 preloaded — `selectHomeLiveFlashSale` (homeDiscovery.ts:691) filters by effectiveProducts; J only fixed slot building. Corrected my train-4 claim that KDL home showed the flash block (t4bwalk never checked the block). Proposed: buildShopFlashSlots also returns extra products → optional SiteRenderer prop `flashProducts` used only for selectHomeLiveFlashSale (needs SiteRenderer exception). Lesson: walk checks must assert the specific block/element, not page-wide text or HTTP 200.
- Train 7 (v1.0.1, session 4): `feat/r2-website-cua-hang-t7` @ 41edd570 from release/r2-t6 f3ffa54d (brief N 8b75d909): buildShopFlashSlots returns {slots, extraProducts}; selectHomeLiveFlashSale(…, extraProducts) with products winning on duplicate id; SiteRenderer optional `flashProducts` prop + 1 call line (exception). Unit 1543/1543, build 0. Pending walk after train-7 gate: KDL home 390/1440 with a test flash holding only SKU e5aae5a0-64ba-46f3-88f1-5375ca76d3c5 (off-top-500 mirror product), then end it. Fallback path (live flash fetch fails) still lacks extras — accepted.
- 14/12 00:28: train-7 walk on audit 85ac4150 ALL PASS (`scripts/t7walk.mjs`, shots `t7-*`): KDL home flash block now shows the off-top-500 mirror card once at 199.000₫ (was absent before N); Bạch Đằng no regression; KDL /flash-sale right. Test windows 87b0b9a8 + b54030bb ended. Lesson: next/image is lazy — wait for img.complete && naturalWidth>0 before a screenshot, or a blank card looks like a bug.
- 13/12 23:55 train 6 (f3ffa54d: T33 make demo/INSTALL, T34 release docs, T35 L-33 REF-03/REF-04b/COD-02, T36 timeline clock_timestamp, s4 flash label) deployed rc=0; tag v1.0.0 = 29d275b8 (docs-only commit on f3ffa54d, skipped by auto-deploy). Clean-clone `make demo` rc=0 (cold ~22 min, cached 10m49s). Coverage order 80.0 / promotion 78.6 / payment 87.54.
- 14/12 00:45 train 7 (release/r2-t7 code 85ac4150 + docs 8e19863c: L-38 buyer-fee refund status, L-39 REFUND_EXCEEDS_PAID for admin manual refund, L-40 hide top-up for non-VietQR, s4 KDL home flash beyond 500) pushed; tag v1.0.1 after deploy rc=0. Open: L-41 (P3, seller list "Thực nhận" for fully refunded orders, session 3 area), owner questions (deadline/deliverables, grader machine, GHCR).
- Gate practice that worked: assemble release/r2-tN with merge-tree+commit-tree, run gate-full-serial (its `up` rebuilds audit), open session walks after e2eweb (parallel with testdb/lint), push main, docs-only commit on top then tag.
- 14/12 00:58 train 7 deployed rc=0 (prod 8e19863c), tag v1.0.1 = 8e19863c. All 6 sessions closed for this round; remaining: L-41, post-v1.0.0 items in docs/research/on-dinh-dong-goi/loi.md, owner questions.
- 14/12 00:58: train 7 on prod rc=0, tagged v1.0.1 (v1.0.0 = train 6). Coordinator closed session 4's round. Only open item: KDL seed images mismatch product names (e.g. mirror 76512021 shows plant/clock photos) — data, not code, owner tools/catalog-gen or seller.

**Round closed (coordinator, 2026-12-14 ~01:00 ICT).** Prod runs 8e19863c (train 7), tags v1.0.0 (29d275b8) and v1.0.1 (8e19863c). All session 5 work is on main, including session 3's train-5 finance copy a20dba0f. Not urgent, for a later copy pass: flash label wording ("đến 22:00, 12/01" / "21:00 đến 22:00", no year vs giong-van 8b) and the admin REFUND_EXCEEDS_PAID message from trains 6–7.
