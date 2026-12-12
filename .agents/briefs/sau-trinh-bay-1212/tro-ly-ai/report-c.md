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

---

## Sửa tiếp 1 (bảo mật v-09, v-10 và glossary §9)

Thực hiện theo `contract.md` §9–§10 và `c-followup-1.md`. Chỉ sửa file thuộc Swarm C, không commit, không hoàn nguyên `web/tsconfig.json`.

### 1. Việc đã làm

1. **v-09 — Bỏ tự xác nhận thêm vào giỏ bằng chữ & bỏ trường `confirmed`:**
   - `web/src/features/assistant/buyerChatRequest.ts`: xóa hoàn toàn `foldForConfirmation`, `NEGATIVE_CONFIRM_RE`, `AFFIRM_LEAD_PATTERN`, `CART_ACTION_PATTERN`, `AFFIRMATIVE_CONFIRM_RE`, `hasPendingCartConfirmation`, `isAffirmativeCartConfirmation`, `confirmedByText`; bỏ trường `confirmed` khỏi `ParsedAssistantChatRequest`, `ParseAssistantChatRequestResult`, `parseAssistantChatRequest`, `BuyerAssistantChatPayload` và `buildBuyerAssistantChatPayload`. Nếu client gửi trường `confirmed` cũ thì bỏ qua êm, không trả lỗi.
   - `web/src/app/api/assistant/chat/route.ts`: bỏ trường `confirmed` khỏi payload chuyển tiếp lên gateway (và bỏ `INVALID_CONFIRMED`).
   - `web/src/features/assistant/SiteAssistantWidget.tsx`: bỏ tham số `confirmed` ở `sendMessage`/`runAssistantTurn` và biến `isConfirmedTurn`; giữ nguyên nút `"Thêm vào giỏ hàng"` trên thẻ là cách xác nhận duy nhất.
2. **v-10 — Nút chuyển nhân viên từ đề nghị của trợ lý (`handoff_offer`):**
   - `web/src/features/assistant/buyerChatRequest.ts`: bỏ `extractHandoffToolResult` (luồng đọc `ticket_code`/`status` cũ từ `tool_result`); thêm `isHandoffOfferToolResult` (chỉ trả `true` khi `name === "handoff_to_agent"`, `ok === true`, `data.handoff_offer === true`), `formatHandoffCompletedMessage`, `resolveHandoffOfferButtonState` và `executeBuyerHandoffOnce` (khóa gọi `/api/assistant/handoff` tối đa 1 lần kể cả khi bấm nhanh nhiều lần).
   - `web/src/features/assistant/assistantTypes.ts`: thêm `handoffOffer?: boolean` vào `AssistantMessage`.
   - `web/src/features/assistant/SiteAssistantWidget.tsx`: khi tin trợ lý có `handoffOffer`, hiển thị dưới tin nút `"Chuyển cho nhân viên cửa hàng"` gọi đúng `handleHandoff` (dùng chung luồng nút `"Gặp nhân viên"`):
     - chưa đăng nhập: hiện gợi ý đăng nhập như nút `"Gặp nhân viên"`;
     - sau khi chuyển xong: khóa cả nút đề nghị lẫn nút đầu widget và hiện đúng câu `"Đã chuyển cho nhân viên cửa hàng (phiếu #HT-…). Cửa hàng sẽ trả lời bạn trong mục Tin nhắn."`;
     - ở `mode="preview"`: nút vẫn hiện nhưng bị khóa, kèm chú thích `"Chỉ hoạt động trên website cửa hàng."`.
3. **BFF handoff & chuẩn hóa thuật ngữ §9:**
   - `web/src/app/api/assistant/handoff/route.ts`: cắt `reason` an toàn tối đa 500 ký tự (theo rune), chuyển tiếp `ticket_code`, đổi câu lỗi `unavailable` dùng đúng thuật ngữ `"nhân viên cửa hàng"` và `"Tin nhắn"`.
   - Đổi `"tạm ngưng"` → `"tạm ngừng"` theo `contract.md` §9 trong `assistantTypes.ts` (`SHOP_BUDGET_EXCEEDED`: `"Trợ lý AI của cửa hàng tạm ngừng trong hôm nay. Bạn có thể nhắn tin cho cửa hàng."`), `AdminAssistantQualityPanel.tsx`, `assistant.test.mjs`, `chat/route.test.mjs`; đổi `"Nhắn tin với cửa hàng"` → `"Nhắn tin cho cửa hàng"` trong `SiteAssistantWidget.tsx`.

### 2. File đã sửa (Sửa tiếp 1)

- `web/src/features/assistant/buyerChatRequest.ts`
- `web/src/features/assistant/assistantTypes.ts`
- `web/src/features/assistant/SiteAssistantWidget.tsx`
- `web/src/features/assistant/assistant.test.mjs`
- `web/src/app/api/assistant/chat/route.ts`
- `web/src/app/api/assistant/chat/route.test.mjs`
- `web/src/app/api/assistant/handoff/route.ts`
- `web/src/app/api/assistant/handoff/route.test.mjs`
- `web/src/features/admin/AdminAssistantQualityPanel.tsx`

### 3. Unit test mới / cập nhật (Sửa tiếp 1)

- `web/src/app/api/assistant/chat/route.test.mjs`:
  - `POST /api/assistant/chat forwards conversation_id, enforces Host shop_id, and silently ignores legacy confirmed field (v-09)` — kiểm tra BFF không lỗi và không chuyển tiếp `confirmed` (kể cả boolean hay kiểu lạ).
  - `v-09: buildBuyerAssistantChatPayload & parseAssistantChatRequest never include confirmed even when user types affirmative text` — kiểm tra payload chat không bao giờ chứa `confirmed` ngay cả khi khách gõ `"Có"`, `"Đồng ý!"`, `"OK"`, `"Thêm vào giỏ"`.
- `web/src/features/assistant/assistant.test.mjs`:
  - `v-10: handoff_to_agent tool_result only surfaces handoff_offer button, triggers /api/assistant/handoff once, and stays locked in preview` — kiểm tra chỉ `data.handoff_offer === true` mới bật nút (bỏ qua payload `ticket_code`/`status` cũ), bấm nút (kể cả bấm đúp đồng thời và bấm lại sau khi hoàn tất) chỉ gọi `/api/assistant/handoff` đúng 1 lần, khóa nút kèm câu xác nhận đúng hợp đồng, chưa đăng nhập không gọi API, và ở `mode="preview"` nút bị khóa kèm chú thích `"Chỉ hoạt động trên website cửa hàng."`.
- `web/src/app/api/assistant/handoff/route.test.mjs`:
  - `v-10: POST /api/assistant/handoff caps reason at 500 chars, passes ticket_code, and uses glossary copy on 503`.

### 4. Output lệnh kiểm (Sửa tiếp 1)

```text
> nexusmart-web@0.1.0 lint
> eslint .

> nexusmart-web@0.1.0 format:check
> prettier --check "src/**/*.{ts,tsx,css}"
All matched files use Prettier code style!

> nexusmart-web@0.1.0 test:unit
ℹ tests 1254
ℹ suites 65
ℹ pass 1254
ℹ fail 0

> nexusmart-web@0.1.0 check:data
ALL 12 DATA INTEGRITY CHECKS PASSED.

> NEXT_DIST_DIR=.next-r2c lockf /tmp/nm-next-build.lock npm run build
 ✓ Compiled successfully in 3.4min
 ✓ Linting and checking validity of types
 ✓ Collecting page data
 ✓ Generating static pages (108/108)
 ✓ Collecting build traces
 ✓ Finalizing page optimization
├ ƒ /s/[host]                                            8.65 kB         273 kB
├ ƒ /s/[host]/products/[slug]                             6.2 kB         280 kB
├ ƒ /seller/assistant                                    61.5 kB         345 kB
```

### 5. Chưa làm / ghi chú (Sửa tiếp 1)

- Không có mục nào trong `c-followup-1.md` bị bỏ sót. `web/tsconfig.json` giữ nguyên không tự hoàn nguyên theo hướng dẫn.


---

## Sửa tiếp 2

### 1. Thay đổi đã làm

- `web/src/features/assistant/buyerChatRequest.ts`:
  - Xoá hàm `isFailedAddToCartToolResult` (không còn nơi dùng sau khi bỏ nhánh xác nhận phía server).
  - Xoá tham số `wasConfirmedTurn` và toàn bộ nhánh xử lý `wasConfirmedTurn === true` trong `reconcilePendingCartActionsAfterToolResult` (khi `!opts.cartAdded` trả về `messages` nguyên trạng; giữ nguyên nhánh `opts.cartAdded === true` cập nhật thẻ pending phù hợp sang `"added"`, điều chỉnh `quantity`/`clamped_to_stock` và hết hạn các thẻ pending cũ hơn).
  - Xoá tham số `wasConfirmedTurn` và cờ `suppressDuplicateCards` trong `resolveCartCardsAfterToolResult` (giữ nguyên đúng hành vi khi `wasConfirmedTurn = false`: làm hết hạn thẻ pending cũ khi có thẻ pending mới, đối chiếu khi `cartAdded = true`, luôn trả về `extractedProducts` và `extractedPendingCartActions`).
- `web/src/features/assistant/SiteAssistantWidget.tsx`:
  - Bỏ truyền `wasConfirmedTurn: false` tại chỗ gọi `resolveCartCardsAfterToolResult`.
- `web/src/features/assistant/assistant.test.mjs`:
  - Bỏ tham số `wasConfirmedTurn` và xoá các assertion chỉ kiểm tra nhánh `wasConfirmedTurn: true` (chuyển thẻ pending sang `"error"` khi `add_to_cart` lỗi ở lượt xác nhận và chặn thẻ trùng `suppressDuplicateCards`), giữ nguyên các test cho nhánh `cartAdded: false`, `cartAdded: true`, `formatCartFailureReason` và hết hạn thẻ pending cũ khi có thẻ pending mới.
- Kiểm tra không còn tham chiếu `wasConfirmedTurn` hay `isFailedAddToCartToolResult` trong `web/src/`.

### 2. File đã sửa (Sửa tiếp 2)

- `web/src/features/assistant/buyerChatRequest.ts`
- `web/src/features/assistant/SiteAssistantWidget.tsx`
- `web/src/features/assistant/assistant.test.mjs`

### 3. Output lệnh kiểm (Sửa tiếp 2)

```text
> nexusmart-web@0.1.0 lint
> eslint .

> nexusmart-web@0.1.0 format:check
> prettier --check "src/**/*.{ts,tsx,css}"
All matched files use Prettier code style!

> nexusmart-web@0.1.0 test:unit
ℹ tests 1254
ℹ suites 65
ℹ pass 1254
ℹ fail 0
ℹ duration_ms 16084.28275
```

### 4. Ghi chú (Sửa tiếp 2)

- Không chạy build lại, không commit, không hoàn nguyên `web/tsconfig.json`.


---

## Sửa tiếp 3

### 1. Thay đổi đã làm

- `web/src/features/assistant/assistant.test.mjs`:
  - Thêm hai helper đo độ phức tạp tăng trưởng:
    - `measureMinCpuMs(fn, runs = 5, safetyLimitMs = 5_000)`: đo `min` của 5 lần chạy bằng `process.cpuUsage()` (`user + system`, tính theo ms) thay vì wall-clock `performance.now()` để tránh OS scheduler preemption khi máy tải nặng làm méo tỉ số (thực nghiệm dưới tải nặng cho thấy wall-clock `min` của 5 lượt trên `repeated bold token` vẫn có thể bị vọt tới `11.3x–19.0x`, trong khi `process.cpuUsage()` ổn định quanh `4.05x`). Có dừng sớm nếu `best >= safetyLimitMs`.
    - `measureScalingRatio(buildInput, fn, { baseN = 5_000, maxN = 20_000, minBaseMs = 2, runs = 5, safetyLimitMs = 5_000 })`: warm-up 3 lượt nhỏ trước khi đo, dựng sẵn `inputN` và `input4N` ngoài vùng đo, tự nhân đôi `n` khi `t(n) < 2 ms` (tới `maxN`) và tính `ratio = t(4n) / Math.max(t(n), 1)`.
  - Đổi tên và sửa test ReDoS thành `"renderAssistantMarkdown scales linearly (t(4n)/t(n) < 10) on adversarial ReDoS inputs"`:
    - Bỏ ngưỡng tuyệt đối `500 ms`; giữ lưới an toàn rộng `5_000 ms` (`5 s`) cho `t(n)` và `t(4n)`.
    - Với toàn bộ 10 ca đối kháng × `streaming ∈ {true, false}`, kiểm `ratio < 10` (mọi ca tuyến tính đều có `4n >= 20_000` ký tự; 9 ca nhanh đo được `t(20_000) = 0.05–0.43 ms`, `t(80_000) = 0.13–1.66 ms`, `ratio = 0.13–1.66`; ca nặng nhất `repeated bold token` đo được `ratio = 0.83–4.05`).
  - Giữ lại test tự kiểm gọn `"measureScalingRatio catches quadratic O(n^2) growth (ratio > 10)"` chạy hàm bậc hai `quadraticWork` (vòng lặp lồng trên chuỗi) qua đúng `measureScalingRatio` để chứng minh helper vẫn bắt được tăng trưởng $O(n^2)$.
  - Format `src/features/assistant/assistant.test.mjs` bằng Prettier để `npx prettier --check` xanh hoàn toàn.

### 2. Số đo chứng minh helper bắt được bậc hai

Chạy hàm `quadraticWork` (vòng lặp lồng tính XOR ký tự trên chuỗi) qua đúng `measureScalingRatio((size) => "a".repeat(size), quadraticWork, { baseN: 500, maxN: 8_000 })`:

- Lần đo 1: `n = 2000` (tự tăng từ 500 → 1000 → 2000 vì `t(n) < 2 ms`), `t(2000) = 3.311 ms`, `t(8000) = 56.017 ms`, `ratio = 16.92` (`> 10`).
- Lần đo 2: `n = 2000`, `t(2000) = 3.784 ms`, `t(8000) = 67.868 ms`, `ratio = 17.94` (`> 10`).

### 3. File đã sửa (Sửa tiếp 3)

- `web/src/features/assistant/assistant.test.mjs`

### 4. Output lệnh kiểm (Sửa tiếp 3)

Chỉ chạy test của riêng file này (3 lần liên tiếp đều xanh), cùng `eslint` và `prettier --check`:

```text
$ cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/assistant/assistant.test.mjs
✔ measureScalingRatio catches quadratic O(n^2) growth (ratio > 10) (1378.875459ms)
✔ renderAssistantMarkdown scales linearly (t(4n)/t(n) < 10) on adversarial ReDoS inputs (1484.936625ms)
...
ℹ tests 42
ℹ suites 0
ℹ pass 42
ℹ fail 0
ℹ duration_ms 3829.324958
(Chạy lặp thêm 2 lần: 42/42 pass 3483ms và 42/42 pass 3813ms)

$ cd web && npx eslint src/features/assistant/assistant.test.mjs
(exit code 0, không lỗi / cảnh báo)

$ cd web && npx prettier --check src/features/assistant/assistant.test.mjs
Checking formatting...
All matched files use Prettier code style!
```

### 5. Ghi chú (Sửa tiếp 3)

- Không chạy toàn bộ `npm run test:unit`, không build, không commit.
