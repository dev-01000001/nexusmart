# Báo cáo Swarm B — Trang "Trợ lý AI" cho người bán (`/seller/assistant`)

Nhánh: `feat/r2-tro-ly-ai` · Worktree: `/Users/Apple/Document/nexusmart-tro-ly-ai`

## 1. Việc đã làm theo từng mục của brief (`b-seller-web.md`)

### §1. Khung trang và điều hướng
- Tạo trang mới `web/src/app/(seller)/seller/assistant/page.tsx` tiêu đề `"Trợ lý AI"`, đọc `searchParams.tab` (`settings` mặc định | `conversations` | `reports`) theo mẫu `app/(seller)/seller/site/page.tsx`, nạp `shopId` từ `requireSellerPage()` và `shopName` từ `loadSellerShop()`.
- Tạo khung điều phối 3 tab `web/src/features/seller/assistant/SellerAssistantClient.tsx` với một `PageHeader` duy nhất (`h1` "Trợ lý AI"), đồng bộ URL query `?tab=settings|conversations|reports`, và chặn rời trang/chuyển tab khi có thay đổi chưa lưu bằng `AlertDialog` (không dùng `window.confirm`).
- Chuyển `web/src/app/(seller)/seller/ai-reports/page.tsx` sang `permanentRedirect("/seller/assistant?tab=reports")`.
- Di chuyển `SellerAiReportClient.tsx` sang `web/src/features/seller/assistant/AssistantReportsPanel.tsx`, bỏ `PageHeader` riêng, và xóa `web/src/app/(seller)/seller/ai-reports/SellerAiReportClient.tsx`.
- Cập nhật `web/src/features/seller/shell/sellerNav.ts` (chỉ mục "Báo cáo AI" ở menu và bảng tìm nhanh): đổi sang `href: "/seller/assistant"`, `label: "Trợ lý AI"`, giữ icon `Sparkles`, bổ sung từ khóa `"tro ly ai"`, `"cau hoi thuong gap"`, `"chatbot"`, `"bao cao ai"`. Mục menu sáng tự động ở mọi tab của `/seller/assistant` theo `navMatch.ts` (`match: "prefix"`).
- Cập nhật `web/src/app/(seller)/seller/profile/SellerProfileClient.tsx` (chỉ khối "Gợi ý trả lời AI"): xóa toàn bộ state, effect, handler và import `sellerSuggestReplyHelpers` không còn dùng; thay bằng dòng `"Gợi ý trả lời AI, câu hỏi thường gặp và cách trợ lý trả lời khách nằm ở trang Trợ lý AI."` kèm nút liên kết `"Mở Trợ lý AI"` trỏ tới `/seller/assistant`. Giữ nguyên phần trả lời tự động của `chat`.

### §2. Tab Cài đặt (`AssistantSettingsTab.tsx`)
Đủ 6 khối theo đúng thứ tự:
1. **Hiện Trợ lý AI trên website:** công tắc `enabled` lưu ngay qua `PUT /api/seller/assistant/profile` (gửi toàn bộ hồ sơ đã lưu, chỉ đổi `enabled`), kèm đúng dòng phụ về nút Hỗ trợ và Thiết kế website (2 click từ menu).
2. **Cách trợ lý chào khách:** tên trợ lý (≤ 30), lời chào (≤ 300), giọng điệu 2 lựa chọn (`"Trang trọng"` / `"Thân thiện"` mỗi mức kèm câu ví dụ chuẩn giọng văn), câu hỏi gợi ý (0..4, mỗi câu ≤ 50, nút thêm/xóa), bộ đếm ký tự dưới mỗi ô.
3. **Câu hỏi thường gặp:** tối đa 30 mục (hiển thị `x/30`), mỗi mục gồm nhóm (`Giao hàng` / `Đổi trả` / `Bảng size` / `Khác`), câu hỏi (≤ 150), câu trả lời (≤ 1.000), công tắc dùng/không dùng, nút xóa; nút `"Thêm câu hỏi"` mở mục mới ngay trong danh sách và focus con trỏ vào ô câu hỏi; hiển thị cảnh báo khóa `"Quản trị sàn đã tạm tắt nội dung riêng của trợ lý ở cửa hàng này."` khi `knowledge_disabled_by_admin = true`.
4. **Khi nào chuyển cho nhân viên cửa hàng:** dòng cố định `"Khách yêu cầu gặp nhân viên thì luôn được chuyển."`, 4 ô chọn chủ đề có sẵn (`returns_refunds`, `complaints`, `bulk_orders`, `urgent_delivery`), tối đa 5 chủ đề tự đặt (≤ 60), và mục **Giờ làm việc** (`/api/seller/assistant/work-hours`) gồm chế độ `"Cả ngày"` (00:00–24:00) / `"Theo khung giờ"` (`00:00`..`23:00`, múi giờ `Asia/Ho_Chi_Minh`) và công tắc `"Gửi tin ngoài giờ"` kèm ô tin (≤ 300, bắt buộc khi bật).
5. **Gợi ý trả lời khi bạn nhắn tin với khách:** công tắc `suggest_reply_enabled` lưu ngay qua `/api/seller/assistant/settings` kèm tỷ lệ chọn dùng 30 ngày (`sellerSuggestReplyHelpers`) và liên kết `"Mở Tin nhắn"` (`/seller/chat`).
6. **Hỏi thử:** đặt bên phải ở 1440 px (`xl:grid-cols-[minmax(0,1fr)_380px]`) và bên dưới ở 390 px, nhúng `<SiteAssistantWidget mode="preview" shopId={shopId} brandName={brandName} />` từ `@/features/assistant` (chỉ dùng đúng prop đã chốt), kèm dòng phụ và thông báo `"Lưu để hỏi thử với cài đặt mới."` khi đang có thay đổi chưa lưu.
- **Lưu:** thanh lưu dính dưới đáy khi có thay đổi (`"Lưu thay đổi"` và `"Hủy"`, chừa đệm đáy `pb-24 md:pb-20` và `bottom-16 md:bottom-4` để không che ô nhập hay thanh điều hướng di động). Kiểm trước ở client, gọi `PUT /api/seller/assistant/profile` trước rồi `PUT /api/seller/assistant/work-hours` nếu phần giờ đổi; lỗi `400` dạng `"<trường>: <lý do>"` tách ở `": "` đầu tiên, tô đỏ, hiện lý do dưới ô và cuộn/focus đúng ô (kể cả `knowledge[3].answer`).

### §3. Tab Hội thoại (`AssistantConversationsTab.tsx`)
- 4 ô số `MetricStrip` từ `stats`: Số hội thoại, Tỉ lệ chuyển cho nhân viên cửa hàng, Tỉ lệ khách hài lòng (👍), Số câu bị chặn; bộ chọn 7 / 30 / 90 ngày.
- 4 nút lọc: Tất cả · Đã chuyển nhân viên · Khách chưa hài lòng · Bị chặn.
- Danh sách hội thoại phân trang 20: nhãn khách, câu hỏi đầu, số tin, thời gian, nhãn trạng thái phiếu / 👎 / Bị chặn; trạng thái rỗng `"Chưa có hội thoại nào trong khoảng này."`.
- Xem chi tiết (≤ 2 click): panel bên phải ở desktop (`≥ 1024 px`), `Sheet` ở mobile (`390 px`), hiển thị tin khách và tin trợ lý kèm đánh giá `👍`/`👎`, khối phiếu hỗ trợ với mã phiếu, trạng thái tiếng Việt (`open`/`connected` → "Chờ cửa hàng trả lời", `queued_offline` → "Chờ ngoài giờ", `in_progress` → "Đang xử lý", `resolved` → "Đã xong", `closed` → "Đã đóng"), 2 nút `"Đang xử lý"` và `"Đã xong"` gọi `PATCH /api/seller/assistant/tickets/[id]`, và liên kết `"Mở Tin nhắn"` tới `/seller/chat`.

### §4. Tab Báo cáo AI (`AssistantReportsPanel.tsx`)
- Giữ 4 câu gợi ý nhanh, bộ chọn kỳ 7 / 30 / 90 ngày, lịch sử phiên và `renderAssistantMarkdown` an toàn (không `dangerouslySetInnerHTML`).
- Bổ sung hiển thị theo `intent`:
  - `low_stock`: bảng Sản phẩm (có liên kết `/seller/products/[id]`), Phân loại, Còn bán được.
  - `compare`: bảng 2 cột Kỳ này / Kỳ trước kèm Chênh lệch (định dạng nguyên VND bằng `formatVnd` / `formatSignedVnd`, `tabular-nums`).
  - `other_shop`: chỉ hiển thị câu trả lời, ẩn KPI và mọi bảng số.

### §5. Route BFF (`web/src/app/api/seller/assistant/**`)
- `GET/PUT /api/seller/assistant/profile` (`profile/route.ts`): kiểm phiên seller, kiểm đầu vào (độ dài rune, số lượng, `tone` chỉ nhận `"formal"`/`"friendly"`, bỏ trường chỉ đọc), giữ nguyên thông báo lỗi 400 dạng `"<trường>: <lý do>"` đã lọc an toàn theo allowlist đường dẫn trường.
- `GET /api/seller/assistant/conversations` (`conversations/route.ts`): kiểm `filter`, `days` (1..90), `page`, `page_size` (1..50).
- `GET /api/seller/assistant/conversations/[id]` (`conversations/[id]/route.ts`): kiểm `assertValidId`, ánh xạ 403/404 an toàn.
- `PATCH /api/seller/assistant/tickets/[id]` (`tickets/[id]/route.ts`): chỉ nhận `status` là `"in_progress"` hoặc `"resolved"`.
- `GET/PUT /api/seller/assistant/work-hours` (`work-hours/route.ts`): import `SELLER_AUTO_REPLY_GATEWAY_PATH` từ `@/features/chat/chatTypes` và `extractRawAutoReplyConfig` từ `@/features/seller/sellerChatHelpers` (không sửa `auto-reply/route.ts`); kiểm giờ `0..23`, `timezone` cố định `"Asia/Ho_Chi_Minh"`, `offline_message` 0..300 rune bắt buộc khi bật; đọc cấu hình hiện có trước khi `PUT` để giữ nguyên `enabled`, `greeting_message`, `cooldown_minutes`, `keyword_rules`, `quick_replies` (và hủy lưu nếu bước đọc gặp lỗi 5xx để tránh ghi đè mất dữ liệu).
- `POST /api/seller/assistant/report` (`report/route.ts`): bổ sung parse `intent`, `low_stock`, `current_metrics`, `previous_metrics`, `previous_period_label` qua `normalizeSellerAssistantReport`.

## 2. Danh sách file và route thuộc Swarm B đã tạo / sửa / xóa

### Tạo mới
- `web/src/app/(seller)/seller/assistant/page.tsx` (route `/seller/assistant`)
- `web/src/features/seller/assistant/assistantHelpers.ts`
- `web/src/features/seller/assistant/assistantReportHelpers.ts`
- `web/src/features/seller/assistant/SellerAssistantClient.tsx`
- `web/src/features/seller/assistant/AssistantSettingsTab.tsx`
- `web/src/features/seller/assistant/AssistantConversationsTab.tsx`
- `web/src/features/seller/assistant/AssistantReportsPanel.tsx`
- `web/src/features/seller/assistant/assistantHelpers.test.mjs`
- `web/src/app/api/seller/assistant/profile/route.ts` (`/api/seller/assistant/profile`)
- `web/src/app/api/seller/assistant/conversations/route.ts` (`/api/seller/assistant/conversations`)
- `web/src/app/api/seller/assistant/conversations/[id]/route.ts` (`/api/seller/assistant/conversations/[id]`)
- `web/src/app/api/seller/assistant/tickets/[id]/route.ts` (`/api/seller/assistant/tickets/[id]`)
- `web/src/app/api/seller/assistant/work-hours/route.ts` (`/api/seller/assistant/work-hours`)
- `web/src/app/api/seller/assistant/seller-assistant-routes.test.mjs`

### Sửa đổi
- `web/src/app/(seller)/seller/ai-reports/page.tsx` (chuyển hướng vĩnh viễn sang `/seller/assistant?tab=reports`)
- `web/src/app/(seller)/seller/profile/SellerProfileClient.tsx` (chỉ khối "Gợi ý trả lời AI" và state/import đi kèm)
- `web/src/features/seller/shell/sellerNav.ts` (chỉ mục "Báo cáo AI" → "Trợ lý AI" ở menu và bảng tìm nhanh)
- `web/src/app/api/seller/assistant/report/route.ts` (bổ sung parse trường mới của báo cáo)

### Xóa
- `web/src/app/(seller)/seller/ai-reports/SellerAiReportClient.tsx` (đã chuyển thành `AssistantReportsPanel.tsx`)

*(Không thêm component vào `web/src/components/ui`, không sửa file của swarm A/C.)*

## 3. Unit test mới

- `web/src/features/seller/assistant/assistantHelpers.test.mjs` (11 test trong 7 suite):
  - `parseProfileFieldError & extractSafeProfileFieldError`: kiểm tách lỗi `"knowledge[3].answer: ..."` ở dấu `": "` đầu tiên, đường dẫn lồng nhau/có chỉ số, và chặn lộ thông điệp lỗi nội bộ (`rpc error`, `pq:`, ký tự điều khiển).
  - `validateProfileFormClient & validateWorkHoursClient`: kiểm giới hạn ký tự rune (30/300/50/60/150/1000), giới hạn số mục (4/5/30), khoảng giờ `0..23`, chế độ "Cả ngày" (`start === end`), và bắt buộc `offline_message` khi bật tin ngoài giờ.
  - `profile conversion between REST and form state`: kiểm round-trip giữa REST và state form, giữ `id` cũ / `""` cho mục mới, loại trường chỉ đọc, không đánh dấu dirty khi chỉ bật/tắt `enabled`, và kiểm `tone` chỉ nhận `"formal"`/`"friendly"`.
  - `mergeWorkHoursIntoAutoReplyConfig & validateWorkHoursInput`: kiểm gộp giờ làm việc giữ nguyên `greeting_message`, `keyword_rules`, `quick_replies`, `enabled`, `cooldown_minutes`.
  - `getHandoffTicketStatusLabel & getHandoffTicketStatusMeta`: kiểm ánh xạ đủ 6 trạng thái phiếu sang nhãn tiếng Việt và tông màu badge.
  - `normalizeSellerAssistantReport`: kiểm parse `intent`, `low_stock`, `current_metrics`, `previous_metrics`, `previous_period_label` và tính bất biến khi chuẩn hóa 2 lần.
  - `safety & UI hygiene checks`: kiểm không dùng `dangerouslySetInnerHTML`, không dùng `window.confirm`, và gắn `mode="preview"` cho `SiteAssistantWidget`.
- `web/src/app/api/seller/assistant/seller-assistant-routes.test.mjs` (7 test trong 3 suite):
  - `GET & PUT /api/seller/assistant/profile`: kiểm 401/403/CSRF, từ chối `tone` lạ, xóa trường chỉ đọc, truyền nguyên lỗi 400 dạng `"knowledge[3].answer: ..."` từ gateway nhưng che lỗi nội bộ.
  - `GET & PUT /api/seller/assistant/work-hours`: kiểm `PUT` giữ nguyên `greeting_message`, `keyword_rules`, `quick_replies`, `enabled`, `cooldown_minutes` sau khi cập nhật giờ làm việc; kiểm dừng lại ở 503 không gọi `PUT` nếu bước đọc trước bị lỗi (tránh ghi đè mất cấu hình).
  - `Conversations, Conversation Detail, Ticket PATCH, and Report`: kiểm tham số truy vấn hội thoại, lấy chi tiết hội thoại, `PATCH` phiếu chỉ cho `"in_progress"`/`"resolved"`, và `POST /report` trả các trường mới.

## 4. Kết quả lệnh kiểm (`contract.md` §7 phần B)

### `npm run lint && npm run format:check && npm run test:unit && npm run check:data`
```text
> nexusmart-web@0.1.0 lint
> eslint .

> nexusmart-web@0.1.0 format:check
> prettier --check "src/**/*.{ts,tsx,css}"
...
All matched files use Prettier code style!

> nexusmart-web@0.1.0 test:unit
> node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test "src/**/*.test.mjs" "scripts/**/*.test.mjs"
...
ℹ tests 1253
ℹ suites 65
ℹ pass 1253
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0

> nexusmart-web@0.1.0 check:data
> node scripts/check-data.mjs
...
ALL 12 DATA INTEGRITY CHECKS PASSED.
```

### `NEXT_DIST_DIR=.next-r2b lockf /tmp/nm-next-build.lock npm run build`
```text
   ▲ Next.js 15.5.29

   Creating an optimized production build ...
 ✓ Compiled successfully in 24.4s
 ✓ Linting and checking validity of types
 ✓ Collecting page data
 ✓ Generating static pages (108/108)
 ✓ Collecting build traces
 ✓ Finalizing page optimization

├ ƒ /s/[host]                                            8.65 kB         273 kB
├ ƒ /s/[host]/products/[slug]                             6.2 kB         280 kB
├ ƒ /seller/ai-reports                                     739 B         104 kB
├ ƒ /seller/assistant                                    61.8 kB         346 kB
├ ƒ /seller/profile                                      20.7 kB         294 kB
```

### Kiểm tuân thủ hợp đồng UI (`ui-unify/contract.md`) trên các file TSX mới của Swarm B
- `text-[..]`: `0`
- `rounded-[..]|rounded-none`: `0`
- `(leading|tracking|font)-[..]`: `0`
- Mã màu hex trong TSX: `0`
- `var(--home|site|stage)-*`: `0`
- `w/h/max-w/gap/p/m-[..]`: `0`
- `grid-cols-[..]` giữ lại (theo ngoại lệ cho phép của `ui-unify/contract.md`):
  - `AssistantSettingsTab.tsx`: `xl:grid-cols-[minmax(0,1fr)_380px]` (bố cục form + Hỏi thử)
  - `AssistantConversationsTab.tsx`: `lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]` (danh sách + panel chi tiết)
  - `AssistantReportsPanel.tsx`: `lg:grid-cols-[minmax(0,1fr)_300px]` (báo cáo + lịch sử phiên)

## 5. Lưu ý bàn giao cho manager

- Không hoàn nguyên `web/tsconfig.json` và `web/next-env.d.ts` theo đúng chỉ dẫn ở `contract.md` §7 (manager hoàn nguyên một lần sau khi cả B và C xong).
- Không tự sửa test E2E/UI-flow ngoài phạm vi. Ghi nhận 2 file đang trỏ đường dẫn cũ (hiện vẫn được chuyển hướng 308 bởi `/seller/ai-reports` sang `/seller/assistant?tab=reports`):
  - `tests/ui-flows/routes/seller.txt:17` (`/seller/ai-reports`) — manager có thể bổ sung `/seller/assistant` khi chạy kiểm trực quan.
  - `tests/e2e-web/07_returns_seller_admin.test.mjs:318` (`/seller/ai-reports`) — nếu test kiểm tra `status === 200` không theo redirect thì cần cập nhật sang `/seller/assistant` hoặc kiểm tra 308 redirect.
- Chưa có mục nào chưa làm được trong phạm vi Swarm B; không có đề xuất lệch hợp đồng.

## Sửa tiếp 1

### Việc đã làm
1. **`tests/e2e-web/07_returns_seller_admin.test.mjs` (dòng 316–350):**
   - Đổi `/seller/ai-reports` thành `/seller/assistant` trong tiêu đề `it("b) Seller real pages ...")` và mảng `sellerPages`.
   - Thêm kiểm `2b`: người bán đã đăng nhập `GET /seller/ai-reports` trên `ROOT_HOST` (`sellerRoot.page("/seller/ai-reports")`, không tự theo redirect) trả `308` với `location` là `/seller/assistant?tab=reports` và giữ nguyên `ROOT_HOST`.
   - Kiểm cú pháp: `node --check tests/e2e-web/07_returns_seller_admin.test.mjs` → **PASS** (exit 0).
2. **`tests/ui-flows/routes/seller.txt` (dòng 17):**
   - Đổi `/seller/ai-reports` thành `/seller/assistant`.
3. **`web/src/lib/legacyPaths.ts` (dòng 62) và `web/src/lib/legacyPaths.test.mjs` (dòng 86) — báo lại, giữ nguyên không đổi cơ chế:**
   - Cơ chế hiện tại của `legacyPaths.ts` chỉ hỗ trợ đích `rule.to` là pathname thuần (không có `?query`). Khi đặt `to: "/seller/assistant?tab=reports"`, đường dẫn không có query gốc (`/seller/bao-cao-ai`) ra đúng `/seller/assistant?tab=reports`, nhưng mọi trường hợp có query gốc hoặc subpath đều hỏng:
     - `buildLegacyRedirectUrl` (`web/src/lib/legacyPaths.ts:166`): ghép chuỗi `${mapped}${opts.search || ""}` trực tiếp, nên `/seller/bao-cao-ai?foo=1` tạo thành `/seller/assistant?tab=reports?foo=1` (hai dấu `?`, làm `searchParams.get("tab")` thành `"reports?foo=1"` → rơi về tab `settings` thay vì `reports` và mất tham số `foo`).
     - `normalizeLegacyRelativeUrl` (`web/src/lib/legacyPaths.ts:199,232`): ghép `${mappedPath}${nextSearch}${nextHash}` trực tiếp, gặp cùng lỗi hai dấu `?` (`/seller/assistant?tab=reports?foo=1`).
     - `applyRules` (`web/src/lib/legacyPaths.ts:127-130`): ghép `${rule.to}${rest}` cho subpath, nên `/seller/bao-cao-ai/sub` thành `/seller/assistant?tab=reports/sub`.
   - Theo chỉ dẫn *"Nếu legacyPaths không giữ được query string ở đích thì báo lại, không tự đổi cơ chế"*, giữ nguyên `web/src/lib/legacyPaths.ts` dòng 62 (`to: "/seller/ai-reports"`) và `web/src/lib/legacyPaths.test.mjs` dòng 86 để không tạo lỗi URL hỏng; đường cũ `/seller/bao-cao-ai` vẫn đi hợp lệ qua 2 bước 308 (`/seller/ai-reports` → `/seller/assistant?tab=reports`).

### Kết quả lệnh kiểm (`web/`)
- `npm run lint`: **PASS** (0 lỗi)
- `npm run format:check`: **PASS** (`All matched files use Prettier code style!`)
- `npm run test:unit`: **PASS** (`tests 1253`, `pass 1253`, `fail 0`)
- Không chạy `npm run build`, không hoàn nguyên `web/tsconfig.json`.

