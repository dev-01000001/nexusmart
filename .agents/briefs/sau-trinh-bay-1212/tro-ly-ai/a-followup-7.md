# A-7: seller preview ("Hỏi thử") blocked on the root host (train 3)

Branch: `feat/r2-tro-ly-ai-t3` (already merged with release/r2-t3). Do not commit.

## Bug (train 2 browser walk, audit stack 3ec51fce)
`/seller/assistant?tab=settings` renders `SiteAssistantWidget mode="preview"` on the ROOT host. The widget calls
`POST /api/assistant/chat` (body `preview: true`) and `GET /api/assistant/profile?shop_id=...`. `web/src/middleware.ts`
(~line 313, `if (isBuyerApiPath(pathname)) return notFoundResponse();`) returns plain-text 404 for every `/api/assistant/*`
on the root host, before the route runs. Seller sees "Trợ lý AI hiện không thể trả lời…".
The chat route already supports root-host preview (`web/src/app/api/assistant/chat/route.ts:26-45`: `preview === true` →
`assertSellerSession()`, shop from session, body.shop_id ignored; else `requireRequestSite(req)` → 404 on root host).

## Fix
1. `web/src/middleware.ts`, root-host branch, BEFORE the `isBuyerApiPath` 404: let through EXACTLY two requests:
   `POST /api/assistant/chat` and `GET /api/assistant/profile` (exact pathname equality, exact method; HEAD/OPTIONS/other
   methods, trailing-slash variants, `/api/assistant/chat/x`, `/api/assistant/chatx`, `/api/assistant/handoff`,
   `/api/assistant/feedback` and anything else under `/api/assistant` keep the 404). Pass them on the same way other root
   API paths are passed (`NextResponse.next({ request: { headers } })`). One short comment: seller preview; the route enforces
   seller session (preview) or site (non-preview). Do NOT change `web/src/lib/site/host.ts` (owned by session 1).
   Site-host behaviour must not change.
2. Preview must never call buyer commerce APIs from the root host. In `web/src/features/assistant/SiteAssistantWidget.tsx`,
   when `isPreview`:
   - confirming a pending cart action (handler that calls `addToCart`, ~line 740-786) must not call `addToCart`; set the
     action to an error/info state with message "Chạy thử không thêm sản phẩm vào giỏ hàng."
   - applying a voucher (`handleApplyVoucher`, ~line 656, calls `/api/vouchers/validate`) must not call the API; set state
     with message "Chạy thử không áp dụng mã giảm giá." (reuse an existing state/status shape; no new UI component).
   Seller-facing text: no "bạn".
3. Unit tests:
   - `web/src/middleware.test.mjs` (follow its existing harness): root host `POST /api/assistant/chat` and
     `GET /api/assistant/profile?shop_id=x` are NOT 404 from middleware (passed through); root host `GET /api/assistant/chat`,
     `POST /api/assistant/profile`, `POST /api/assistant/handoff`, `POST /api/assistant/feedback`, `GET /api/assistant/khac`,
     `POST /api/assistant/chat/` and `POST /api/assistant/chatx` → 404; a site host request to `/api/assistant/chat` behaves
     exactly as before.
   - widget/helper test for the preview guards in step 2 if the logic is in a pure helper; otherwise keep the guard a
     one-line `if (isPreview)` and skip.
4. `tests/e2e-web/06_search_chat_assistant.test.mjs` near line 466 (root-host block): keep existing assertions. Add:
   - root host, anonymous, `POST /api/assistant/chat` with `{ preview: true, messages: [{ role: "user", content: "xin chào" }] }`
     → status 401 or 403 (assert explicitly not 404 and not 200), no internal error leak;
   - root host, buyer session (use the suite's existing buyer login helper), same body → 401 or 403;
   - root host `GET /api/assistant/profile?shop_id=<site A shop id>` → 200 JSON and the body has none of `knowledge`,
     `handoff_topics`, `limits`, `daily_cost_limit_vnd`.
   Do not run e2e-web.

## Edit only
`web/src/middleware.ts`, `web/src/middleware.test.mjs`, `web/src/features/assistant/SiteAssistantWidget.tsx` (and its
existing test file if you touch a helper), `tests/e2e-web/06_search_chat_assistant.test.mjs`.

## Green before reporting (from `web/`)
`npm run lint`, `npm run format:check`, `npx tsc --noEmit`, `npm run test:unit`, `npm run check:data`,
`node --check ../tests/e2e-web/06_search_chat_assistant.test.mjs`. Report diff summary and counts.
