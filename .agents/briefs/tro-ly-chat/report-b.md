# Báo cáo Swarm B — UI/UX và logic widget Trợ lý AI (`web/`)

## 1. File đã sửa / thêm mới

Chỉ chỉnh sửa trong phạm vi mục H5 của `.agents/briefs/tro-ly-chat/contract.md`:

- `web/src/features/assistant/pageContext.ts` *(mới)*: hàm thuần `deriveAssistantPageContext` (ánh xạ pathname site theo H1), `sanitizeAssistantPageContext` (chuẩn hóa enum lạ → `other`, bỏ `product_slug` khi không hợp lệ hoặc `kind !== "product"`), `getStarterPromptsForPage` (mục 9) và `getHandoffReasonForPage` (mục 3). Tách riêng không phụ thuộc module nặng để `SiteSupportDock` giữ nguyên ngân sách First Load JS.
- `web/src/features/assistant/buyerChatRequest.ts`: `parseAssistantChatRequest` và `buildBuyerAssistantChatPayload` kiểm và chuyển tiếp trường `page` theo H1; thêm `prepareAssistantRetryTurn` (thử lại không lặp tin nhắn người dùng, mục 4) và `isNearTranscriptBottom` (ngưỡng 80 px, mục 11).
- `web/src/app/api/assistant/chat/route.ts`: chuyển tiếp `parsed.page` lên `POST /api/v1/assistant/chat` khi có.
- `web/src/features/assistant/assistantTypes.ts`: thêm `AssistantVoucherCard` (tương thích trực tiếp `GwVoucher` / `formatVoucherHeadline`), trích `list_vouchers` trong `extractToolCardData` (tối đa 4 thẻ, giữ thứ tự server, bỏ qua khi `ok=false`), thêm `formatAssistantVoucherCondition`, `formatAssistantVoucherEligibility`, `getToolActivityLabel("list_vouchers")` → `"Đang kiểm tra mã giảm giá của cửa hàng..."`; bỏ code chết `SiteAssistantProductContext` / `productContext`, đổi sang `page?: AssistantPageContext`.
- `web/src/features/assistant/assistantMarkdown.ts`: hỗ trợ tiêu đề `#`–`######` (`<p>` `text-sm font-semibold`), đường kẻ `---`/`***`/`___` (`<hr>`), trích khối `>` (`<blockquote>` viền trái `border-l-2 pl-3 text-muted-foreground`), danh sách đánh số (`<ol>`), bảng GFM (`overflow-x-auto` + `<table>` `text-xs`, nhận `|---|`, tiêu đề đậm), giữ nguyên lọc link an toàn và bỏ UUID; thêm `extractAssistantMarkdownLinkHrefs` và `filterDisplayCitations` (mục 8d).
- `web/src/features/assistant/index.ts`: cập nhật export (bỏ `SiteAssistantProductContext`, thêm `pageContext`, `AssistantVoucherCard`, helper voucher & citation).
- `web/src/features/site/SiteSupportDock.tsx`: tính `assistantPage` từ `useSitePathname()` qua `deriveAssistantPageContext` và truyền cho `SiteAssistantWidget`; trên mobile `< 640 px` neo sheet trợ lý toàn chiều ngang từ `top-16` tới `bottom-0`, ẩn nút mở dock (`max-sm:hidden`) khi khung trợ lý mở, khôi phục focus sau khi đóng bằng nút X; trên desktop giữ giới hạn chiều cao theo viewport.
- `web/src/features/assistant/SiteAssistantWidget.tsx`:
  - Gửi `page` trong mỗi yêu cầu chat và dùng `getHandoffReasonForPage` cho lý do chuyển nhân viên; bỏ dải "Đang xem" và `productContext`.
  - Render thẻ mã giảm giá từ `list_vouchers` (mã mono đậm, `formatVoucherHeadline` import thẳng từ `@/features/commerce/cartEnrich`, điều kiện `Đơn từ X · HSD dd/mm`, trạng thái `Mua thêm X để dùng` / `ineligible_reason`, áp mã qua `POST /api/vouchers/validate` + `setSelectedVoucher`, trạng thái `Đã áp dụng, giảm X` + link `Xem giỏ hàng` ngoài `/cart`/`/checkout`, trạng thái `Đang áp dụng` + `Bỏ chọn` theo `selectedVoucherId`, chưa đăng nhập hiện link `Đăng nhập để áp dụng mã`).
  - Hộp lỗi bỏ link gặp nhân viên, thay bằng nút `Thử lại` gọi lại câu hỏi trước đó không tạo tin nhắn người dùng trùng lặp.
  - Giữ đúng một nút `Gặp nhân viên` ở header; bỏ hàng footer `Gợi ý theo dữ liệu cửa hàng | Gặp nhân viên` và `Đang trả lời...`.
  - Composer dùng `field-sizing-content max-h-32`, placeholder ngắn `Nhập câu hỏi...`, không khóa khi đang trả lời (chỉ chặn gửi), nút gửi đổi thành nút dừng `Square` (`aria-label="Dừng trả lời"`).
  - Mobile `< 640 px` sheet `rounded-t-xl`, desktop `w-96 h-140 max-h-full rounded-xl` (không dùng `rounded-none`, `text-[..]`, `rounded-[..]`).
  - Bong bóng trợ lý `bg-muted` không viền, thẻ bên trong `bg-card border rounded-xl`; 3 chấm `motion-safe:animate-pulse` + `sr-only` `"Trợ lý đang trả lời"`; nút đánh giá chỉ icon `ThumbsUp`/`ThumbsDown` (`aria-label` `"Câu trả lời hữu ích"` / `"Câu trả lời chưa đúng"`, vùng chạm 40 px trên mobile, gửi xong hiện `"Cảm ơn phản hồi của bạn."`); nguồn một dòng `"Nguồn:"` nối bằng `" · "` có link an toàn, bỏ trùng và bỏ nguồn đã có link cùng `href` trong nội dung.
  - Gợi ý mở đầu theo `page.kind` khi chưa có tin nhắn; tự cuộn chỉ bám đáy khi cách đáy ≤ 80 px và luôn cuộn đáy khi gửi câu mới.
- `web/src/app/api/assistant/chat/route.test.mjs`: thêm unit test BFF kiểm và chuyển tiếp `page` (H1).
- `web/src/features/assistant/assistant.test.mjs`: thêm unit test cho H1, H2/H3 (`list_vouchers` dữ liệu giả), gợi ý/handoff theo trang, markdown (gồm đoạn văn thật trong contract + ReDoS), lọc nguồn trích dẫn, thử lại không lặp, ngưỡng tự cuộn 80 px và các bất biến UI/UX.
- `tests/e2e-web/06_search_chat_assistant.test.mjs`: bổ sung kiểm tra BFF `POST /api/assistant/chat` nhận `page` hợp lệ và hạ `page` lạ thành `other` (không có chuỗi/nút UI nào bị vỡ).

## 2. Test mới

Trong `web/src/app/api/assistant/chat/route.test.mjs`:
- `POST /api/assistant/chat validates and forwards H1 page context, downgrades unknown kind to other, and strips invalid product_slug`
- `buildBuyerAssistantChatPayload attaches sanitized H1 page context and omits when absent`

Trong `web/src/features/assistant/assistant.test.mjs`:
- `H1: deriveAssistantPageContext maps all storefront paths accurately and sanitizeAssistantPageContext enforces enum & slug rules`
- `Brief items 3 & 9: starter prompts and handoff reasons vary cleanly by page.kind`
- `H2/H3: extractToolCardData parses list_vouchers (max 4, server order), works with formatVoucherHeadline, and formats condition & eligibility`
- `Brief item 10: renderAssistantMarkdown supports headings, horizontal rules, blockquotes, ordered lists, GFM tables, and real contract excerpts`
- `Brief item 8d: filterDisplayCitations sanitizes links, deduplicates, and drops citations already linked in body`
- `Brief items 4 & 11: prepareAssistantRetryTurn avoids duplicate user messages and isNearTranscriptBottom enforces 80px threshold`
- `Brief items 1-11: SiteAssistantWidget & SiteSupportDock static UI/UX and logic invariants`

Trong `tests/e2e-web/06_search_chat_assistant.test.mjs`:
- Bổ sung bước `2b` trong test `c)`: kiểm tra `POST /api/assistant/chat` với `page` hợp lệ (`product` + `product_slug`) và `page` lạ (`unknown_kind_xyz`, slug sai) đều trả `200 text/event-stream` kèm `event: token`, `event: done` và không rò rỉ lỗi/token.

## 3. Kết quả từng lệnh kiểm tra

- `node --check tests/e2e-web/06_search_chat_assistant.test.mjs`: pass (exit 0).
- `cd web && npm run lint`: pass (exit 0, 0 errors/warnings).
- `cd web && npm run format:check`: pass (exit 0, `All matched files use Prettier code style!`).
- `cd web && npm run test:unit`: pass (`tests 1196`, `suites 55`, `pass 1196`, `fail 0`, `duration_ms 9690.6`).
- `cd web && npm run check:data`: pass (`ALL 12 DATA INTEGRITY CHECKS PASSED.`).
- `cd web && NEXT_DIST_DIR=.next-trolychat lockf /tmp/nm-next-build.lock npm run build`: pass (`Compiled successfully in 23.4s`, `Linting and checking validity of types`, `Generating static pages (108/108)`). Đã hoàn nguyên `web/tsconfig.json`, `web/next-env.d.ts` và xóa thư mục tạm `web/.next-trolychat`.
- Kiểm tra token trong mã nguồn `web/src/features/assistant/*.{ts,tsx}` và `web/src/features/site/SiteSupportDock.tsx`: `text-[..]` = 0, `rounded-[..]` / `rounded-none` = 0, `(leading|tracking|font)-[..]` = 0, hex trong `.tsx` = 0, `var(--home|site|stage-*)` = 0, `(max-w|w|h|gap|p|m)-[..]` = 0.

## 4. First Load JS (từ output build)

- `/s/[host]`: **273 kB** (ngân sách ≤ 296 kB — đạt)
- `/s/[host]/products/[slug]`: **279 kB** (ngân sách ≤ 296 kB — đạt)
- Shared by all: **103 kB**

## 5. Phần chưa làm & lưu ý ngoài phạm vi

- **Chưa chạy kiểm thử trình duyệt / E2E trên stack thật** (`make up|seed|e2e|e2e-web|test-db`) theo đúng phân quyền H5 (manager chạy sau khi gộp swarm A + B và rebuild container). Tool `list_vouchers` đã kiểm bằng unit test với dữ liệu giả đúng shape H2.
- **Lưu ý về `hideOnTransactionalPage` trong `web/src/features/site/SiteSupportDock.tsx`**: Hiện giữ nguyên hành vi cũ (`if (hideOnTransactionalPage && mode === "closed") return null;` tại `/cart` và `/checkout`), nghĩa là dock chỉ hiển thị trên `/cart` và `/checkout` nếu khách đã mở sẵn trước khi điều hướng tới hai trang đó. Nếu manager muốn khách mở mới Trợ lý AI ngay từ trang `/cart` (để dùng gợi ý mở đầu `"Mã giảm giá đang có"` khi chưa mở dock trước đó), cần quyết định bỏ hoặc thu hẹp điều kiện `hideOnTransactionalPage` kèm kiểm tra không che nút thanh toán dính đáy trên mobile 390 px.
- **Ngoài phạm vi H5**: Không có file nào ngoài phạm vi bị sửa; kiểm tra grep các chuỗi UI đã bỏ (`Gợi ý theo dữ liệu cửa hàng`, `Đang trả lời...`, `Gặp nhân viên cửa hàng`, `Đã gửi phản hồi.`, `Đang soạn trả lời...`) không thấy test nào khác trong `tests/` hoặc `web/src/` phụ thuộc vào các chuỗi này.

---

## 6. Sửa theo Review vòng 1 (trên nền commit `d2354e40`, chưa commit)

### Thay đổi đã làm

1. **Giữ nguyên mã 429 theo allowlist + `Retry-After`**:
   - Thêm `ALLOWED_ASSISTANT_429_CODES` (`BUDGET_EXCEEDED`, `QUOTA_EXCEEDED`, `USER_QUOTA_EXCEEDED`, `TOKEN_QUOTA_EXCEEDED`, `DAILY_QUOTA_EXCEEDED`, `ABUSE_LOCKED`, `HANDOFF_IN_PROGRESS`, `RATE_LIMITED`) và `resolveAssistantRateLimitCode` trong `web/src/features/assistant/assistantTypes.ts` (kèm nâng cấp `RESOURCE_EXHAUSTED` từ gRPC hoặc `RATE_LIMITED` mang detail hạn mức ngày sang mã cụ thể tương ứng; mã lạ ngoài danh sách hạ về `RATE_LIMITED`).
   - Cập nhật `sanitizeAssistantError` trả thông báo tiếng Việt riêng biệt, chính xác cho từng mã (`BUDGET_EXCEEDED` → giới hạn ngân sách, `QUOTA_EXCEEDED`/`USER_QUOTA_EXCEEDED`/`TOKEN_QUOTA_EXCEEDED`/`DAILY_QUOTA_EXCEEDED` → hạn mức trong ngày, `ABUSE_LOCKED` → tạm khóa do vi phạm chính sách, `HANDOFF_IN_PROGRESS` → yêu cầu kết nối đang xử lý, `RATE_LIMITED` → gửi câu hỏi hơi nhanh).
   - Thêm helper dùng chung `web/src/app/api/assistant/_rateLimit.ts` (`mapAssistantUpstreamError`) và nối vào cả 3 route BFF `web/src/app/api/assistant/chat/route.ts`, `web/src/app/api/assistant/handoff/route.ts`, `web/src/app/api/assistant/feedback/route.ts` (giữ `code` cho phép, thông báo riêng, kèm header `Retry-After`).
2. **Thẻ mã giảm giá hiển thị đủ năm**: `formatAssistantVoucherCondition` dùng `formatDateVi` → `"Đơn từ X · HSD dd/mm/yyyy"` (ví dụ `HSD 02/12/2027`).
3. **Bỏ nhánh map token chết ở `formatAssistantVoucherEligibility`**: chỉ giữ `"Mua thêm X để dùng"` khi `shortfall_vnd > 0`, còn lại hiển thị nguyên chuỗi tiếng Việt `ineligible_reason` từ server.
4. **Lọc thẻ sản phẩm theo nội dung trả lời**: thêm hàm thuần `filterDisplayProductCards(products, content, streaming)` trong `web/src/features/assistant/assistantTypes.ts` và gắn vào `SiteAssistantWidget.tsx` — ẩn thẻ sản phẩm trong lúc đang stream để tránh nhảy layout; sau khi stream xong, nếu nội dung nhắc tên (so khớp không dấu, không phân biệt hoa thường, theo ranh giới từ) ít nhất 1 thẻ thì chỉ hiển thị các thẻ được nhắc theo thứ tự gốc, ngược lại hiển thị tất cả như cũ.
5. **Mobile `< 640 px` toàn màn hình & chặn cuộn nền**: đổi sheet trợ lý trong `SiteSupportDock.tsx` và `SiteAssistantWidget.tsx` từ `max-sm:top-16` sang `max-sm:inset-0` (phủ trọn dải thông báo + header site), bỏ `rounded-t-xl` trên mobile để kín mép (desktop giữ `sm:rounded-xl sm:border`, không dùng `rounded-none`), thêm `overscroll-contain` cho khung trợ lý và vùng cuộn tin nhắn.

### Test mới vòng 1

- `web/src/app/api/assistant/chat/route.test.mjs`: `POST /api/assistant/chat preserves allowlisted 429 codes + Retry-After and normalizes unknown 429 codes to RATE_LIMITED`
- `web/src/app/api/assistant/handoff/route.test.mjs`: `POST /api/assistant/handoff preserves allowlisted 429 codes + Retry-After and maps gRPC RESOURCE_EXHAUSTED details`
- `web/src/app/api/assistant/feedback/route.test.mjs`: `POST /api/assistant/feedback preserves allowlisted 429 codes + Retry-After and normalizes unknown 429 codes`
- `web/src/features/assistant/assistant.test.mjs`:
  - `Review round 1 #1: resolveAssistantRateLimitCode & sanitizeAssistantError distinguish BUDGET_EXCEEDED, QUOTA_EXCEEDED, ABUSE_LOCKED, HANDOFF_IN_PROGRESS, and RATE_LIMITED`
  - `Review round 1 #4: filterDisplayProductCards hides cards while streaming, filters to mentioned cards accent-insensitively, and falls back to all when none mentioned`
  - Cập nhật test `H2/H3` (kiểm `HSD 02/12/2027` + `ineligible_reason` nguyên bản) và test bất biến tĩnh (`max-sm:inset-0`, `overscroll-contain`, `filterDisplayProductCards`).

### Kết quả kiểm tra vòng 1

- `cd web && npm run lint`: pass (exit 0)
- `cd web && npm run format:check`: pass (exit 0, `All matched files use Prettier code style!`)
- `cd web && npm run test:unit`: pass (`tests 1201`, `suites 55`, `pass 1201`, `fail 0`, `duration_ms 9751.9`)
- `cd web && npm run check:data`: pass (`ALL 12 DATA INTEGRITY CHECKS PASSED.`)
- `cd web && NEXT_DIST_DIR=.next-trolychat lockf /tmp/nm-next-build.lock npm run build`: pass (`Compiled successfully in 19.7s`, `Generating static pages (108/108)`). Đã hoàn nguyên `web/tsconfig.json`, `web/next-env.d.ts` và xóa `web/.next-trolychat`.
- **First Load JS vòng 1**:
  - `/s/[host]`: **273 kB** (≤ 296 kB — đạt)
  - `/s/[host]/products/[slug]`: **279 kB** (≤ 296 kB — đạt)
  - Shared by all: **103 kB**
- Token check (`web/src/features/assistant/*.{ts,tsx}`, `web/src/features/site/SiteSupportDock.tsx`): tất cả 6 chỉ số đều = **0**.

---

## 7. Sửa theo Vòng 2 (trên nền commit `7611368e`, chưa commit)

### Thay đổi đã làm

1. **Hiện nút mở hỗ trợ ở `/cart`, chỉ ẩn khi đóng ở `/checkout`**:
   - Thêm 2 hàm thuần `shouldShowSupportLauncher(pathname, mode)` và `isAboveMobileStickyBar(pathname)` trong `web/src/features/assistant/pageContext.ts` (giữ zero-dependency để không tăng First Load JS).
   - Cập nhật `web/src/features/site/SiteSupportDock.tsx` dùng `shouldShowSupportLauncher(pathname, mode)`:
     - Khi dock đang mở (`mode !== "closed"`): vẫn hiển thị khi điều hướng sang `/cart` hoặc `/checkout`.
     - Khi dock đóng (`mode === "closed"`): chỉ ẩn trên `/checkout` (kể cả `/checkout/`, query string, tiền tố `/s/[host]`); trên `/cart` hiển thị nút hỗ trợ bình thường để khách hỏi và áp mã giảm giá ngay từ giỏ hàng.
2. **Kiểm tra & nâng nút hỗ trợ khỏi thanh CTA cố định trên `/cart`**:
   - Thanh CTA cố định ở `CartClient.tsx` (`data-mobile-buybar`, `lg:hidden`) cao 69 px (`border-t` + `py-3` + 2 dòng tổng tiền).
   - Trên `< 768 px` (390 px): `data-above-sticky="true"` kích hoạt rule unlayered trong `web/src/styles/ui.css` (`bottom: calc(5.5rem + env(safe-area-inset-bottom, 0px))` = 88 px + safe-area, cao hơn thanh CTA 19 px, không che nút Thanh toán và tổng tiền), kết hợp class `bottom-22`.
   - Trên `768 px–1023 px` (`md` tới `< lg`): bổ sung `isCartPage && "md:bottom-22 lg:bottom-5"` vì thanh CTA giỏ hàng vẫn hiển thị tới `< lg`, tránh chồng nút ở khổ tablet 768 px; từ `lg` trở lên giữ `lg:bottom-5`.

### Test mới vòng 2

- `web/src/features/assistant/assistant.test.mjs`: `Review round 2: shouldShowSupportLauncher hides dock only when closed on /checkout, shows on /cart above sticky CTA bar, and stays visible when already open`

### Kết quả kiểm tra vòng 2

- `cd web && npm run lint`: pass (exit 0)
- `cd web && npm run format:check`: pass (exit 0, `All matched files use Prettier code style!`)
- `cd web && npm run test:unit`: pass (`tests 1202`, `suites 55`, `pass 1202`, `fail 0`, `duration_ms 11488.2`)
- `cd web && npm run check:data`: pass (`ALL 12 DATA INTEGRITY CHECKS PASSED.`)
- `cd web && NEXT_DIST_DIR=.next-trolychat-b2 lockf /tmp/nm-next-build.lock npm run build`: pass (`Compiled successfully in 20.3s`, `Generating static pages (108/108)`). Đã hoàn nguyên `web/tsconfig.json`, `web/next-env.d.ts` và xóa `web/.next-trolychat-b2`.
- **First Load JS vòng 2**:
  - `/s/[host]`: **273 kB** (≤ 296 kB — đạt)
  - `/s/[host]/products/[slug]`: **279 kB** (≤ 296 kB — đạt)
  - Shared by all: **103 kB**

---

## 8. Sửa theo Vòng 3 (trên nền commit `65cef925`, chưa commit)

### Thay đổi đã làm

- `web/src/features/assistant/assistantTypes.ts`: mở rộng `filterDisplayProductCards(products, markdownContent, streaming, page)` nhận thêm `page?: AssistantPageContext | null`. Khi kết thúc stream và không có thẻ nào được nêu nguyên tên trong nội dung trả lời, nếu đang ở trang chi tiết sản phẩm (`page.kind === "product"` có `product_slug`) và danh sách thẻ có thẻ trùng `slug` (hoặc `/products/<slug>`), chỉ giữ thẻ sản phẩm đang xem; các nhánh khác giữ nguyên (có thẻ được nêu tên → chỉ giữ các thẻ được nêu tên; không ở PDP hoặc không có thẻ khớp slug → giữ toàn bộ).
- `web/src/features/assistant/SiteAssistantWidget.tsx`: truyền `resolvedPage` vào `filterDisplayProductCards(msg.products, msg.content, Boolean(msg.streaming), resolvedPage)`.
- `web/src/features/assistant/assistant.test.mjs`: thêm test `Review round 3: filterDisplayProductCards narrows unmentioned PDP replies to current product_slug while preserving mentioned-name and non-PDP branches` phủ đủ 3 nhánh (PDP không nêu tên → giữ thẻ trùng `product_slug`; PDP nêu tên sản phẩm khác → giữ thẻ được nêu tên; không ở PDP / slug không có trong kết quả → giữ tất cả) kèm kiểm wiring trong `SiteAssistantWidget.tsx`.

### Kết quả kiểm tra vòng 3

- `cd web && npm run lint`: pass (exit 0)
- `cd web && npm run format:check`: pass (exit 0, `All matched files use Prettier code style!`)
- `cd web && npm run test:unit`: pass (`tests 1203`, `suites 55`, `pass 1203`, `fail 0`, `duration_ms 11167.4`)
- `cd web && npm run check:data`: pass (`ALL 12 DATA INTEGRITY CHECKS PASSED.`)
- `cd web && NEXT_DIST_DIR=.next-trolychat-b3 lockf /tmp/nm-next-build.lock npm run build`: pass (`Compiled successfully in 24.5s`, `Generating static pages (108/108)`). Đã hoàn nguyên `web/tsconfig.json`, `web/next-env.d.ts` và xóa `web/.next-trolychat-b3`.
- **First Load JS vòng 3**:
  - `/s/[host]`: **273 kB** (≤ 296 kB — đạt)
  - `/s/[host]/products/[slug]`: **279 kB** (≤ 296 kB — đạt)
  - Shared by all: **103 kB**



