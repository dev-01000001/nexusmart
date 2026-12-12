# Báo cáo Swarm C — Phiên 2 `tro-ly-ai`

Worktree: `/Users/Apple/Document/nexusmart-tro-ly-ai` (nhánh `feat/r2-tro-ly-ai`).
Không commit, không chạy stack Docker / `make up|seed|e2e|e2e-web|test-db`, không hoàn nguyên `web/tsconfig.json`, không thêm component vào `web/src/components/ui/`.

---

## 1. Việc đã làm theo từng mục của brief (`c-site-admin-web.md`)

### Mục 1 — Widget `web/src/features/assistant/SiteAssistantWidget.tsx` & BFF trợ lý

- **Hồ sơ công khai (`GET /api/assistant/profile?shop_id=`):**
  - Tạo BFF công khai `web/src/app/api/assistant/profile/route.ts` (`Cache-Control: no-store`, kiểm `shop_id` an toàn qua `isSafeAssistantShopId`, gọi `GET /api/v1/assistant/shops/{shop_id}/profile` ẩn danh, whitelist đúng 4 trường `enabled`, `display_name`, `greeting`, `starter_prompts` — không bao giờ rò rỉ kiến thức, chủ đề chuyển người, hạn mức hay cờ quản trị).
  - Tạo module thuần không phụ thuộc React/Next/`assistantTypes`: `web/src/features/assistant/publicProfile.ts` (chuẩn hóa hồ sơ, cache promise theo `shopId` để `SiteSupportDock` và `SiteAssistantWidget` dùng chung 1 lần fetch, rơi về mặc định khi lỗi để không chặn widget).
  - Tiêu đề widget dùng `display_name` (rỗng thì `"Trợ lý AI"`), luôn gắn nhãn `"AI"` cố định cạnh tiêu đề.
  - Trạng thái rỗng: có `greeting` thì hiện lời chào; không có thì giữ `"Hỏi nhanh tại {brandName}"`. Trang chủ có `starter_prompts` thì dùng chúng làm câu gợi ý (`resolveStarterPromptsForPage`), còn trang sản phẩm, giỏ hàng, thanh toán, đơn hàng và các trang khác giữ câu theo ngữ cảnh trong `pageContext.ts` (giữ nguyên `"Kiểm tra đơn gần nhất"`).
  - Toàn bộ chữ do người bán nhập (`display_name`, `greeting`, `starter_prompts`) hiển thị dạng chữ thường JSX thuần — không qua `assistantMarkdown.ts`, không `dangerouslySetInnerHTML`, không tự nhận link.
- **Dòng báo cố định dưới ô nhập:** thêm dòng chữ nhỏ (`text-xs text-muted-foreground`): `"Cửa hàng có thể xem lại cuộc trò chuyện này để cải thiện câu trả lời."`.
- **3 mã lỗi mới (`ASSISTANT_DISABLED`, `SHOP_BUDGET_EXCEEDED`, `CONVERSATION_LIMIT`):**
  - Ánh xạ chính xác từng câu hiển thị theo `contract.md` §4 trong `sanitizeAssistantError`, `resolveAssistantRateLimitCode` (`assistantTypes.ts`) và `mapAssistantUpstreamError` (`_rateLimit.ts`, gồm cả 403 `ASSISTANT_DISABLED` và 429 `SHOP_BUDGET_EXCEEDED` / `CONVERSATION_LIMIT`).
  - Trong `SiteAssistantWidget.tsx`: lưu `errorCode` cho cả lỗi HTTP và SSE `event: error`, hiển thị nút `"Nhắn tin cho cửa hàng"` khi dock truyền prop `onOpenShopChat` (và riêng `CONVERSATION_LIMIT` kèm nút `"Cuộc trò chuyện mới"` / `"Đăng nhập"` khi chưa đăng nhập).
- **Thuật ngữ phiên 5:** đổi toàn bộ chữ hiển thị khách thấy từ `"nhân viên hỗ trợ"` sang `"nhân viên cửa hàng"` trong `pageContext.ts`, `assistantTypes.ts`, `SiteAssistantWidget.tsx`, `SiteSupportDock.tsx` (giữ matcher nhận diện đầu vào cũ trong `resolveAssistantRateLimitCode`).
- **Prop `mode?: "site" | "preview"` (mặc định `"site"`), xuất qua `web/src/features/assistant/index.ts`:**
  - Làm trước tiên để Swarm B dùng ngay `<SiteAssistantWidget mode="preview" shopId={...} brandName={...} />`.
  - Ở `mode="preview"`: hiển thị nội tuyến trong khung chứa (`min-h-120` = 480 px, `rounded-xl`, `shadow-card`, không nổi, không nút đóng, không nút `"Gặp nhân viên"`, không tự cướp focus khi mount), nhãn `"Chạy thử"` cạnh tiêu đề + nút `"Làm mới"` để tạo hội thoại thử mới, gửi `preview: true` trong body chat (`buyerChatRequest.ts`), bỏ qua `enabled = false` và bỏ cache profile để đọc cấu hình mới nhất, không gọi API feedback/handoff/refreshCart, không dùng chung storage lịch sử với widget thật.
- **Nhánh `preview` trong `web/src/app/api/assistant/chat/route.ts`:**
  - Khi `body.preview === true`: không tra cứu shop theo `Host`; gọi `assertSellerSession()` từ `web/src/features/seller/sellerServer.ts` (quy đổi lỗi `unauthenticated` 401 sang `forbidden` 403 để không có phiên người bán luôn trả 403); luôn lấy `shop_id` từ phiên người bán và bỏ qua `shop_id` client gửi; gửi kèm `preview: true` và JWT cookie của người bán qua `gwRaw`.
  - Nhánh thường (không có `preview: true`) giữ nguyên hành vi cũ.

### Mục 2 — `web/src/features/site/SiteSupportDock.tsx`

- Nâng việc tải hồ sơ công khai lên `SiteSupportDock` bằng `fetchPublicAssistantProfile(shopId)` (dùng chung cache với `SiteAssistantWidget`, không import `assistantTypes` để giữ nguyên ngân sách First Load JS trên site).
- Khi `profile.enabled = false`: ẩn lựa chọn Trợ lý AI; nếu chat cũng ẩn thì ẩn cả dock (`resolveEffectiveSupportChannels`). Giữ nguyên điều kiện từ `SiteShell` (`showAssistant` && `profile.enabled !== false`). Không sửa `SiteShell.tsx`.
- Nhãn trong dock (cả bảng chọn và nút mở đơn kênh) dùng `display_name` nếu có, mặc định `"Trợ lý AI"`.
- Truyền `onOpenShopChat` (khi `showChat` bật) và `publicProfile` xuống `SiteAssistantWidget`.

### Mục 3 — Quản trị

- **`web/src/features/admin/AdminPoliciesClient.tsx` (lỗi L5) & BFF `/api/admin/assistant/policies/**`:**
  - Hỗ trợ đầy đủ 3 nguồn theo trường `source`: `"Tài liệu gốc"` (`builtin`, chỉ đọc mặc định, nút `"Chỉnh sửa"` tạo bản ghi đè, cấm xóa ở cả UI và handler), `"Đã chỉnh"` (`builtin_overridden`, có nút `"Khôi phục bản gốc"` xóa bản ghi đè qua `AdminConfirmActionDialog` có sẵn rồi tải lại danh sách để hiện lại bản gốc), `"Tài liệu riêng"` (`custom`, có nút xóa qua `AdminConfirmActionDialog`).
  - Trạng thái rỗng `"Chưa có tài liệu chính sách nào"` chỉ hiện khi `docs.length === 0`.
  - Bọc bảng trong `overflow-x-auto` để cuộn ngang riêng ở 390 px, không tràn trang.
- **`web/src/features/admin/AdminAssistantQualityPanel.tsx` & BFF admin mới:**
  - Cập nhật `GET /api/admin/assistant/quality-stats` và `normalizeAssistantQualityStats` để trả và hiển thị khối **Phiên bản Trợ lý AI đang chạy** ở đầu panel (`prompt_version`, `model`, `effort`, `fallback_model`).
  - Tạo 2 BFF mới kiểm phiên + quyền như các route admin assistant hiện có:
    - `GET /api/admin/assistant/shop-usage` (`assertCapability("assistant_policies.read")`, kiểm `days` 1..30, `page`, `page_size`, chuẩn hóa mặc định an toàn).
    - `PATCH /api/admin/assistant/shops/[shopId]/controls` (`assertCapability("assistant_policies.write")`, kiểm `shopId`, kiểm `daily_cost_limit_vnd` là số nguyên VND `>= 0` và `knowledge_disabled` boolean).
  - Bổ sung khối **"Theo cửa hàng"** trong `AdminAssistantQualityPanel.tsx`:
    - Bảng cuộn ngang riêng (`overflow-x-auto`) đủ cột: cửa hàng, hội thoại, số lượt, chi phí trong kỳ (VND), chi phí hôm nay / hạn mức ngày (VND, ghi rõ mặc định / tùy chỉnh), tỷ lệ chưa hài lòng, bị chặn, câu hỏi thường gặp, trạng thái nội dung riêng, thao tác.
    - Chọn kỳ 7 / 30 ngày, phân trang (`AdminPaginationBar`).
    - Hộp thoại `"Sửa hạn mức"` (`Dialog`, nhập số nguyên VND `step={1}`, `0` = mặc định kèm hiển thị `default_daily_cost_limit_vnd`) và hộp thoại xác nhận `"Tắt nội dung riêng"` / `"Bật lại"` (`AdminConfirmActionDialog` nêu rõ hậu quả), ẩn nút sửa với vai trò chỉ đọc (`cskh`).
  - Không sửa `AdminSupportTicketsClient.tsx` và `web/src/app/(admin)/**`.

---

## 2. File đã tạo / sửa (chỉ trong phạm vi sở hữu Swarm C)

| File | Trạng thái | Ghi chú |
|---|---|---|
| `web/src/features/assistant/publicProfile.ts` | Mới | Chuẩn hóa hồ sơ công khai, kiểm `shop_id`, cache 1 lần fetch, phân giải kênh dock |
| `web/src/features/assistant/assistantTypes.ts` | Sửa | Prop `mode`, `onOpenShopChat`, `errorCode`, 3 mã lỗi mới, thuật ngữ `nhân viên cửa hàng` |
| `web/src/features/assistant/pageContext.ts` | Sửa | `resolveStarterPromptsForPage`, đổi `nhân viên hỗ trợ` → `nhân viên cửa hàng` |
| `web/src/features/assistant/buyerChatRequest.ts` | Sửa | Thêm trường `preview` trong `parseAssistantChatRequest` và `buildBuyerAssistantChatPayload` |
| `web/src/features/assistant/SiteAssistantWidget.tsx` | Sửa | Prop `mode="preview"`, hồ sơ công khai, nhãn `AI`/`Chạy thử`, dòng báo dưới ô nhập, 3 mã lỗi mới + nút nhắn tin |
| `web/src/features/assistant/index.ts` | Sửa | Export `SiteAssistantWidgetComponentProps`, `AssistantWidgetMode`, các helper mới |
| `web/src/features/assistant/assistant.test.mjs` | Sửa | Cập nhật test đọc `AssistantReportsPanel.tsx` (sau khi B chuyển `/seller/ai-reports`) + 3 bộ test mới cho Swarm C |
| `web/src/features/site/SiteSupportDock.tsx` | Sửa | Fetch chung hồ sơ công khai, ẩn/hiện trợ lý theo `enabled`, nhãn `display_name`, truyền `onOpenShopChat` |
| `web/src/app/api/assistant/profile/route.ts` | Mới | BFF `GET /api/assistant/profile?shop_id=` công khai, `no-store`, whitelist 4 trường |
| `web/src/app/api/assistant/profile/route.test.mjs` | Mới | Unit test BFF `/api/assistant/profile` |
| `web/src/app/api/assistant/_rateLimit.ts` | Sửa | Chuẩn hóa 403 `ASSISTANT_DISABLED` và 429 mới |
| `web/src/app/api/assistant/chat/route.ts` | Sửa | Nhánh `preview: true` bắt buộc phiên người bán (403), khóa `shop_id` theo phiên |
| `web/src/app/api/assistant/chat/route.test.mjs` | Sửa | Unit test nhánh `preview: true` + 3 mã lỗi mới |
| `web/src/app/api/admin/assistant/policies/route.ts` | Sửa | Giữ & chuẩn hóa `source` của tài liệu chính sách |
| `web/src/app/api/admin/assistant/policies/[slug]/route.ts` | Sửa | Map lỗi `BUILTIN_POLICY_READONLY` |
| `web/src/app/api/admin/assistant/quality-stats/route.ts` | Sửa | Chuyển tiếp 4 trường phiên bản chạy (`prompt_version`, `model`, `effort`, `fallback_model`) |
| `web/src/app/api/admin/assistant/shop-usage/route.ts` | Mới | BFF `GET /api/admin/assistant/shop-usage` |
| `web/src/app/api/admin/assistant/shops/[shopId]/controls/route.ts` | Mới | BFF `PATCH /api/admin/assistant/shops/[shopId]/controls` |
| `web/src/app/api/admin/assistant/assistant-routes.test.mjs` | Sửa | Unit test `source`, runtime `quality-stats`, `shop-usage`, `shops/[shopId]/controls` |
| `web/src/features/admin/adminAssistantHelpers.ts` | Sửa | `getPolicySourceMeta`, `normalizeAdminShopUsageResponse`, validator query/controls, trường runtime |
| `web/src/features/admin/adminAssistantHelpers.test.mjs` | Sửa | Unit test `source` chính sách, `shop-usage`, kiểm soát hạn mức |
| `web/src/features/admin/AdminPoliciesClient.tsx` | Sửa | L5: hiện tài liệu gốc/đã chỉnh/riêng, ghi đè bản gốc, khôi phục bản gốc qua dialog, cấm xóa gốc |
| `web/src/features/admin/AdminAssistantQualityPanel.tsx` | Sửa | Khối phiên bản đang chạy + khối "Theo cửa hàng" + hộp thoại hạn mức & tắt/bật nội dung riêng |

---

## 3. Unit test mới

| Tệp test | Tên test | Mục đích / Lỗi kiểm chứng |
|---|---|---|
| `web/src/app/api/assistant/profile/route.test.mjs` | `GET /api/assistant/profile validates shop_id, sets no-store, and whitelists only 4 public fields` | Chặn `shop_id` rỗng/traversal (400), gắn `Cache-Control: no-store`, cắt bỏ `knowledge`/`handoff_custom_topics`/`daily_cost_limit_vnd`/`knowledge_disabled_by_admin` |
| `web/src/app/api/assistant/chat/route.test.mjs` | `POST /api/assistant/chat preview mode uses verified seller session shop_id (ignores spoofed body shop_id) and returns 403 without seller session` | Tái hiện lỗi chạy thử trên host gốc: không phiên hoặc vai trò `buyer` trả 403, phiên người bán gửi kèm `shop_id` giả vẫn dùng `shop_id` phiên + không gọi `/sites/by-host` |
| `web/src/app/api/assistant/chat/route.test.mjs` | `buildBuyerAssistantChatPayload sets preview only when mode is preview and POST /api/assistant/chat maps ASSISTANT_DISABLED, SHOP_BUDGET_EXCEEDED, and CONVERSATION_LIMIT` | Body chat chỉ có `preview: true` khi `mode="preview"`; BFF trả đúng mã & câu tiếng Việt cho 3 mã lỗi mới |
| `web/src/features/assistant/assistant.test.mjs` | `R2 Swarm C: resolveStarterPromptsForPage uses shop starter_prompts only on home page and preserves contextual prompts elsewhere` | Trang chủ dùng `starter_prompts` cửa hàng (rỗng thì mặc định), các trang sản phẩm/giỏ/đơn giữ câu theo ngữ cảnh |
| `web/src/features/assistant/assistant.test.mjs` | `R2 Swarm C: maps ASSISTANT_DISABLED, SHOP_BUDGET_EXCEEDED, and CONVERSATION_LIMIT to exact contract copy and chat fallback flag` | Ánh xạ đúng 3 mã lỗi mới sang câu hiển thị và cờ bật nút nhắn tin cửa hàng |
| `web/src/features/assistant/assistant.test.mjs` | `R2 Swarm C: preview mode payload, public profile deduplication, dock channel gating, and plain-text / terminology invariants` | Cache 1 lần fetch, fallback khi lỗi mạng, ẩn trợ lý / ẩn cả dock khi `enabled = false`, bất biến chữ thường & thuật ngữ `nhân viên cửa hàng` |
| `web/src/features/admin/adminAssistantHelpers.test.mjs` | `R2 Swarm C: getPolicySourceMeta maps builtin, builtin_overridden, and custom labels and delete rules` | Gộp nhãn `Tài liệu gốc` / `Đã chỉnh` / `Tài liệu riêng` và khóa xóa `builtin` |
| `web/src/features/admin/adminAssistantHelpers.test.mjs` | `R2 Swarm C: normalizeAdminShopUsageResponse parses full payloads and applies safe defaults when fields are missing` | Parse `shop-usage` đủ trường, thiếu trường, số âm, chuỗi int64; kiểm validator `days` và `daily_cost_limit_vnd` số nguyên VND |
| `web/src/app/api/admin/assistant/assistant-routes.test.mjs` | `R2 Swarm C: GET /api/admin/assistant/policies preserves source and quality-stats forwards runtime fields` | Kiểm truyền đúng `source` và 4 trường `prompt_version`/`model`/`effort`/`fallback_model` |
| `web/src/app/api/admin/assistant/assistant-routes.test.mjs` | `R2 Swarm C: GET /api/admin/assistant/shop-usage enforces RBAC, validates query, and normalizes missing fields` | Chặn `accountant` (403), cho phép `cskh` (`assistant_policies.read`), kiểm `days` <= 30, mặc định 50.000₫/ngày |
| `web/src/app/api/admin/assistant/assistant-routes.test.mjs` | `R2 Swarm C: PATCH /api/admin/assistant/shops/[shopId]/controls enforces write capability, validates integer VND, and proxies PATCH` | Chặn `cskh` (403), chặn số thực VND / `shopId` xấu (400), chuyển tiếp PATCH với `0` (mặc định) và `knowledge_disabled` |

---

## 4. Kiểm tra token `ui-unify` (trong toàn bộ file của Swarm C)

- `text-[..]`: **0**
- `rounded-[..]` (trừ `rounded-[inherit]`) / `rounded-none`: **0**
- `(leading|tracking|font)-[..]`: **0**
- `#hex` trong `.tsx`: **0**
- `var(--home|site|stage-)` trong `.tsx`: **0**
- `(max-w|w|h|gap|p*|m*)-[..]`: **0**

---

## 5. Kết quả lệnh kiểm (phần cuối output)

### `cd web && npm run lint && npm run format:check && npm run check:data`
```text
> nexusmart-web@0.1.0 lint
> eslint .

> nexusmart-web@0.1.0 format:check
> prettier --check "src/**/*.{ts,tsx,css}"
All matched files use Prettier code style!

> nexusmart-web@0.1.0 check:data
> node scripts/check-data.mjs
PASS  VND integer formatting
PASS  Vietnam timezone (Asia/Ho_Chi_Minh) date/time formatting
PASS  34 Vietnamese provinces and 2-level ward structure
PASS  18 products, apparel categories, 4 shops, exact image contract, integer VND
PASS  Shop voucher presentation data and validation
PASS  Flash sale slots and prices reconcile
PASS  Orders cover all 6 statuses and totals reconcile
PASS  Product metadata, gallery paths, and shop profiles
PASS  Vietnamese search synonyms and typo suggestions
PASS  Editorial models, banners, category tiles, and workshop media exist
PASS  sanitizeNextPath blocks open-redirect vectors and preserves internal paths
PASS  tools/seed/data contract (categories, banned keywords, images, shops, activity)

ALL 12 DATA INTEGRITY CHECKS PASSED.
```

### `cd web && npm run test:unit`
```text
ℹ tests 1253
ℹ suites 65
ℹ pass 1253
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 13410.447
```

### `cd web && NEXT_DIST_DIR=.next-r2c lockf /tmp/nm-next-build.lock npm run build`
```text
   ▲ Next.js 15.5.29

   Creating an optimized production build ...
 ✓ Compiled successfully in 20.9s
 ✓ Linting and checking validity of types
 ✓ Collecting page data
 ✓ Generating static pages (108/108)
 ✓ Collecting build traces
 ✓ Finalizing page optimization

├ ƒ /admin/policies                                      10.9 kB         249 kB
├ ƒ /admin/support                                       15.6 kB         269 kB
├ ƒ /api/admin/assistant/shop-usage                        739 B         104 kB
├ ƒ /api/admin/assistant/shops/[shopId]/controls           739 B         104 kB
├ ƒ /s/[host]                                            8.65 kB         273 kB
├ ƒ /s/[host]/products/[slug]                             6.2 kB         280 kB
├ ƒ /seller/assistant                                    61.9 kB         346 kB
+ First Load JS shared by all                             103 kB
```
- Ngân sách First Load JS site cửa hàng: `/s/[host]` = **273 kB** (≤ 296 kB), `/s/[host]/products/[slug]` = **280 kB** (≤ 296 kB).

---

## 6. Chưa làm / ghi chú bàn giao

- **Không có mục nào trong phạm vi Swarm C bị bỏ sót.**
- `web/tsconfig.json` đã được Next.js tự thêm `.next-r2c/types/**/*.ts` khi chạy build với `NEXT_DIST_DIR=.next-r2c`; giữ nguyên không tự hoàn nguyên theo đúng `contract.md` §7 để manager hoàn nguyên một lần trước khi commit.
- Trong `web/src/features/assistant/assistant.test.mjs`, test `SiteAssistantWidget & SellerAiReportClient share renderAssistantMarkdown safely without dangerouslySetInnerHTML` ban đầu đọc file cũ `web/src/app/(seller)/seller/ai-reports/SellerAiReportClient.tsx` đã được Swarm B thay bằng `web/src/features/seller/assistant/AssistantReportsPanel.tsx`; đã cập nhật đường dẫn trong file test của Swarm C để kiểm tra đúng component báo cáo mới.
- Kiểm thử E2E trên stack thật (`make up|seed|e2e|e2e-web`) và chụp kiểm trực quan 3 khổ 390/768/1440 do manager chạy sau khi ghép cả 3 swarm.
