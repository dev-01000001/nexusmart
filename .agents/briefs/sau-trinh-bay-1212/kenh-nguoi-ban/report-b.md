# Báo cáo Swarm B — Phiên 3 (Kênh Người Bán), bước 5

Phạm vi: khung `AppShell`, Tổng quan, menu Kênh Người Bán, tìm nhanh ⌘K, Tin nhắn, Đánh giá & Thông báo.

## 1. Việc đã làm theo từng mục của brief

### Mục 1 — L1: số liệu Tổng quan lấy từ `status_counts`
- `web/src/app/(seller)/seller/page.tsx`: đổi `loadSellerOrders(100)` thành `loadSellerOrders(100, 1, true)` và truyền `initialOrderStatusCounts` + `ordersTotal` xuống `SellerOverviewClient`.
- Tách hàm thuần `resolveSellerOverviewOrderCounts`, `applyOverviewOrderStatusTransition`, `resolveOverviewOrdersCta` vào `web/src/features/seller/shell/sellerOverviewCounts.ts`:
  - Mọi số "Đơn mới cần xử lý" (`CONFIRMED`), "Đang chuẩn bị" (`PREPARING`), nút CTA chính trên `PageHeader` và số "Tất cả (n)" ở bảng đơn gần nhất đều lấy từ `status_counts` (fallback sang mảng đơn chỉ khi `status_counts` trống/thiếu).
  - Nút chính ở `PageHeader` Tổng quan đổi thành liên kết **"Xem {n} đơn cần xử lý"** → `/seller/orders?status=CONFIRMED` (khi `confirmed === 0` thì **"Xem đơn hàng"** → `/seller/orders`), không còn nhãn "Chuẩn bị hàng (n)" (L2).
  - Bảng "Đơn hàng mới" (6 đơn ưu tiên) vẫn lấy từ 100 đơn đã tải; thao tác nhanh trên bảng cập nhật lạc quan cả `orders` lẫn `orderStatusCounts` trước khi `router.refresh()` hoàn tất.

### Mục 2 — C1: đưa "Hôm nay cần làm gì?" lên đầu Tổng quan
- Đổi thứ tự trong `web/src/features/seller/SellerOverviewClient.tsx`:
  1. `PageHeader`
  2. "Hôm nay cần làm gì?" (gồm đủ 5 ô liên kết: Đơn mới cần xử lý → `/seller/orders?status=CONFIRMED`, Đang chuẩn bị → `/seller/orders?status=PREPARING`, Yêu cầu trả hàng/hoàn tiền → `/seller/returns`, Sắp hết hàng → `/seller/products?filter=LOW_OOS` — xem mục 5 về chỗ lệch hợp đồng, Tin nhắn chưa đọc → `/seller/chat` lấy từ `useSellerContext().unreadChatCount`). Lưới `grid-cols-2 md:grid-cols-3 lg:grid-cols-5` (ô thứ 5 `col-span-2 md:col-span-1` ở 390 px) giúp tiêu đề và cả 5 số đếm nằm gọn trong 844 px đầu.
  3. `SetupGuide`: chỉ hiển thị khi shop `ACTIVE` và chưa hoàn thành đủ các bước bắt buộc (`!setupProgress(setupSteps).complete`). Khi đã hoàn thành ít nhất 1 bước (`done >= 1`) và người dùng chưa lưu lựa chọn vào `localStorage`, component `SetupGuideDefaultCollapse` đặt sẵn `nm.seller.setupGuide.v1 = "collapsed"` trước effect của `SetupGuide` để mặc định thu gọn mà không sửa `components/app/SetupGuide.tsx` (ngoài phạm vi B).
  4. `SellerSiteStatus`
  5. Bộ lọc kỳ báo cáo, biểu đồ KPI, đơn hàng mới, SKU sắp hết hàng.

### Mục 3 — L5: sửa header ở 390 px trong `AppShell`
- `web/src/components/app/AppShell.tsx`:
  - Ẩn huy hiệu `areaLabel` (`"Người bán"` / `"Quản trị"`) ở `< sm` (`hidden ... sm:inline-flex`), giữ `<span className="sr-only sm:hidden">NexusMart {areaLabel}</span>` cho trình đọc màn hình.
  - Đổi khối giữa (ô tìm ⌘K) sang `hidden flex-1 justify-center px-1 md:flex` để không chiếm khoảng đệm trống dưới `md`.
  - Khối trái dùng `shrink-0`, khối phải dùng `min-w-0` và nút tài khoản `min-w-0 max-w-40 sm:max-w-60`: ở 390 px, tổng chiều rộng trái + phải (kể cả nút tìm và chuông thông báo) có dư khoảng trống, không còn chồng lấn trên cả `/seller` lẫn `/admin`. Ở 1440 px, bố cục giữ nguyên.

### Mục 4 — L8: rà nguồn số liệu badge Tin nhắn
- Đã kiểm tra xuyên suốt BFF, gateway và `services/chat`:
  - `proto/nexusmart/chat/v1/chat.proto:111-115` (`ListConversationsResponse`) chỉ có `total` và `total_unread`; `ListConversationsRequest` chỉ có `unreplied_only`, không có bộ lọc `unread_only`.
  - `services/chat/internal/store/pg_store.go:209-216` tính `total_unread = COALESCE(SUM(sub.unread_count), 0)` (tổng số **tin nhắn** chưa đọc, không phải số **hội thoại** chưa đọc).
  - `services/gateway/internal/router/handlers_seller_shell.go:214-225` trả `unread_chat_count = resp.GetTotalUnread()`; `handlers_chat.go:887-913` (`GET /api/v1/seller/chat/conversations`) cũng chỉ trả `total_unread`.
- Không tự tải toàn bộ hội thoại để đếm lại ở frontend (đúng yêu cầu brief).
- Đã thống nhất nguồn hiển thị `liveUnreadChatCount` trên menu, `SellerMobileNav` và thẻ "Tin nhắn chưa đọc" ở Tổng quan (qua `SellerContext`), đồng thời cho `mapSellerShellResponse` (`sellerShellData.ts`) ưu tiên trường `unread_conversations_count` ngay khi backend bổ sung (fallback về `unread_chat_count`). Việc thêm trường backend chuyển phiên 6 (xem mục 5).

### Mục 5 — Menu mới (Q1)
- `web/src/features/seller/shell/sellerNav.ts` + `web/src/features/seller/shell/sellerCommandHelpers.ts`:
  - **Vận hành:** Tổng quan · Đơn hàng (mục con: `Trả hàng/Hoàn tiền` `/seller/returns` mang `badge`) · Sản phẩm (mục con: `Thêm sản phẩm`, `Bộ sưu tập`) · Khuyến mãi · Tài chính (chuyển từ nhóm Cửa hàng lên).
  - **Khách hàng:** `Khách hàng` (đổi từ "Danh sách khách hàng") · Tin nhắn · `Đánh giá` (đổi từ "Thông báo & đánh giá", `href: "/seller/engagement?tab=reviews"`, `matchHref: "/seller/engagement"`).
  - **Cửa hàng:** Thiết kế website (đổi mục con `SEO trang chủ` → `Tối ưu tìm kiếm trang chủ`) · Xem website · **Báo cáo AI** (giữ nguyên vị trí, nhãn, href, từ khóa cả ở menu và ⌘K cho phiên 2) · `Cài đặt` (đổi từ "Hồ sơ cửa hàng", `/seller/profile`).
- `web/src/components/app/navMatch.ts` + `AppShell.tsx`:
  - Thêm `matchHref?: string` tuỳ chọn để mục `Đánh giá` sáng với mọi `?tab` của `/seller/engagement`.
  - Thêm `badge?: number` tuỳ chọn cho mục con và `resolveNavItemDisplayBadge`: khi mục cha `Đơn hàng` đóng, cộng badge `Trả hàng/Hoàn tiền` vào badge mục cha; khi mở, tách riêng badge ở mục cha và mục con. Admin không truyền prop mới nên giữ nguyên 100%.
- `buildSellerCommandItems`: cập nhật nhãn/nhóm theo menu mới, bổ sung mục `Thông báo` (`/seller/engagement?tab=notifications`), giữ từ khóa cũ (`danh sach khach hang`, `thong bao & danh gia`, `ho so cua hang`, `seo trang chu`, `them san pham moi`), giữ nguyên `Báo cáo AI`.
- `SellerShell.tsx`: đổi mục trong menu tài khoản từ `"Hồ sơ cửa hàng"` thành `"Cài đặt cửa hàng"` (khớp tiêu đề trang Cài đặt của swarm D). `SellerMobileNav.tsx` không sửa, tự cập nhật theo `navGroups`.

### Mục 6 — C6: ⌘K tìm mã đơn và sản phẩm
- `web/src/components/app/AppShell.tsx`: thêm prop tuỳ chọn `searchActions?: (query: string) => AppCommandItem[]` (admin không truyền). Khi gõ `>= 2` ký tự (sau `trim`), hiển thị nhóm `"Tìm trong dữ liệu"` ở cuối danh sách với `forceMount` và `value={`${item.label}“${commandQuery}”`}` để `cmdk` không lọc mất, đồng thời giữ ưu tiên thấp hơn các mục menu khớp trực tiếp và chọn sẵn mục đầu tiên khi gõ mã đơn để nhấn Enter đi thẳng sang `/seller/orders?q=...`. Reset ô tìm khi đóng hộp thoại.
- `web/src/features/seller/shell/sellerCommandHelpers.ts`: thêm `buildSellerSearchCommandItems(query)` trả 2 mục:
  - `"Tìm đơn hàng “{query}”"` → `/seller/orders?q=${encodeURIComponent(query)}`
  - `"Tìm sản phẩm “{query}”"` → `/seller/products?q=${encodeURIComponent(query)}`
- `web/src/features/seller/SellerShell.tsx`: truyền `searchActions={hasOperationalShop ? buildSellerSearchCommandItems : undefined}` vào `AppShell`.

### Mục 7 — C10: Đánh giá và Thông báo
- `web/src/app/(seller)/seller/engagement/reviewTabHelpers.ts`, `page.tsx`, `SellerInteractionClient.tsx`:
  - Đọc `?tab=reviews|notifications` (hỗ trợ cả `thong-bao`, mặc định `reviews`), đồng bộ khi query đổi qua liên kết chuông/menu mà không unmount, và cập nhật URL khi đổi tab bằng `router.replace`.
  - Tiêu đề `h1` (`PageHeader`) và `<title>` (`generateMetadata`) đổi động thành `"Đánh giá"` hoặc `"Thông báo"`.
- `web/src/components/app/AppShell.tsx`: thêm prop tuỳ chọn `headerActions?: React.ReactNode`, hiển thị ở header cạnh nút tìm trên cả 390 px và 1440 px (admin không truyền).
- `web/src/features/seller/SellerShell.tsx`: truyền nút chuông `<Link href="/seller/engagement?tab=notifications" aria-label="Thông báo">` khi `hasOperationalShop`. Không thêm API mới để đếm thông báo chưa đọc vì `GET /api/v1/seller/shell` chưa trả số này.

### Mục 8 — P2b: nút "Tóm tắt AI" ở trang Đánh giá
- `web/src/app/(seller)/seller/engagement/SellerInteractionClient.tsx`:
  - Bọc hiển thị nút bằng `canShowAiReviewSummaryButton(product)` (`review_count >= 1`).
  - Đổi nút sang kiểu nút phụ `variant="outline"` (bỏ `variant="default"`). Không sửa phần gọi API AI.

### Mục 9 — Chữ & thuật ngữ
- `SellerOverviewClient.tsx:493`: `"Yêu cầu trả hàng"` → `"Yêu cầu trả hàng/hoàn tiền"`.
- `SellerInteractionClient.tsx:601`: `"yêu cầu trả hàng"` → `"yêu cầu trả hàng/hoàn tiền"`.
- `SellerChatClient.tsx:1446`: `"Thời gian phản hồi TB:"` → `"Thời gian phản hồi trung bình:"`.
- `SellerChatClient.tsx:1911`: `"HSD:"` → `"Hạn sử dụng:"`.
- `sellerNav.ts` / `sellerCommandHelpers.ts`: `"SEO trang chủ"` → `"Tối ưu tìm kiếm trang chủ"`.
- Rà soát thêm theo `giong-van.md` §1b (không xưng "bạn"/"của bạn" với người bán):
  - `SellerShell.tsx:244`: `"bạn vẫn có thể xử lý..."` → `"cửa hàng vẫn có thể xử lý..."`.
  - `SellerSessionSync.tsx:120`: `"Cửa hàng của bạn đã được duyệt..."` → `"Cửa hàng đã được duyệt..."`.
  - `SellerChatClient.tsx:2410`: `"...tới cửa hàng của bạn."` → `"...tới cửa hàng."`.
  - `sellerShopState.ts:107` (+ `sellerShopState.test.mjs:162`): `"Cửa hàng của bạn"` → `"Cửa hàng"`.

## 2. File đã sửa và tạo mới

File đã sửa (đều thuộc phạm vi Swarm B theo `contract.md` §2):
- `web/src/components/app/AppShell.tsx`
- `web/src/components/app/navMatch.ts`
- `web/src/components/app/navMatch.test.mjs`
- `web/src/features/seller/shell/sellerNav.ts`
- `web/src/features/seller/shell/SellerSessionSync.tsx`
- `web/src/features/seller/shell/sellerShopState.ts`
- `web/src/features/seller/shell/sellerShopState.test.mjs`
- `web/src/features/seller/SellerShell.tsx`
- `web/src/features/seller/sellerShellData.ts`
- `web/src/features/seller/sellerShellData.test.mjs`
- `web/src/features/seller/SellerOverviewClient.tsx`
- `web/src/app/(seller)/seller/page.tsx`
- `web/src/app/(seller)/seller/engagement/page.tsx`
- `web/src/app/(seller)/seller/engagement/SellerInteractionClient.tsx`
- `web/src/app/(seller)/seller/engagement/reviewTabHelpers.ts`
- `web/src/app/(seller)/seller/engagement/reviewTabHelpers.test.mjs`
- `web/src/app/(seller)/seller/chat/SellerChatClient.tsx`

File mới (nằm trong `web/src/features/seller/shell/**`):
- `web/src/features/seller/shell/sellerOverviewCounts.ts`
- `web/src/features/seller/shell/sellerOverviewCounts.test.mjs`
- `web/src/features/seller/shell/sellerCommandHelpers.ts`
- `web/src/features/seller/shell/sellerCommandHelpers.test.mjs`

*(Lưu ý: `web/tsconfig.json` có thay đổi tự động khi chạy `NEXT_DIST_DIR=.next-knb-b npm run build`; giữ nguyên theo `contract.md` §4 để manager hoàn nguyên một lần.)*

## 3. Test mới và test bổ sung

- `web/src/features/seller/shell/sellerOverviewCounts.test.mjs` (6 test mới):
  - `L1: resolveSellerOverviewOrderCounts prefers status_counts even when larger than loaded orders array` — tái hiện lỗi L1 trên Bạch Đằng (100 đơn tải về chỉ có 19 đơn `CONFIRMED`/`PREPARING`, trong khi `status_counts` có 76 đơn và khớp `resolveSellerPendingOrdersCount`).
  - `L1: resolveSellerOverviewOrderCounts falls back to loaded orders when status_counts is missing or empty`.
  - `L1: applyOverviewOrderStatusTransition updates counts cleanly on quick actions`.
  - `L1/L2: resolveOverviewOrdersCta renders navigation CTA without batch-confirm wording` — đảm bảo nút là `"Xem {n} đơn cần xử lý"` tới `/seller/orders?status=CONFIRMED`, không dùng `"Chuẩn bị hàng"`.
  - `C1: SetupGuide visibility and default-collapsed decision rules`.
  - `L1 & C1: SellerOverviewPage requests status_counts and SellerOverviewClient places today queue first`.
- `web/src/features/seller/shell/sellerCommandHelpers.test.mjs` (4 test mới):
  - `C6: buildSellerSearchCommandItems requires >= 2 non-whitespace chars and builds order/product links`.
  - `C6: buildSellerSearchCommandItems encodes special characters, spaces, and Vietnamese text safely` — tái hiện ca chuỗi có ký tự đặc biệt (`(S/M) & 50%? #1+2=3`).
  - `Q1 menu & command items: labels updated, old keywords preserved, and Báo cáo AI untouched`.
  - `sellerNav & AppShell wiring: Q1 sidebar structure, L5 mobile badge, C6 & C10 optional props`.
- `web/src/components/app/navMatch.test.mjs` (2 test mới):
  - `resolveActiveNav supports matchHref so query-default items stay active for any tab` — tái hiện ca `/seller/engagement?tab=notifications` vẫn giữ mục menu `Đánh giá` sáng và `/seller/returns` sáng mục con dưới `Đơn hàng`.
  - `resolveNavItemDisplayBadge folds child badges when parent is collapsed and splits when expanded`.
- `web/src/features/seller/sellerShellData.test.mjs` (1 test mới):
  - `L8: mapSellerShellResponse prefers unread_conversations_count when backend provides it and falls back to unread_chat_count`.
- `web/src/app/(seller)/seller/engagement/reviewTabHelpers.test.mjs` (1 test mới):
  - `C10 & P2b: tab param, dynamic page title, secondary AI summary button, and copy fixes`.

## 4. Output lệnh kiểm

### Kiểm tra riêng toàn bộ file Swarm B (đều xanh 100%)
```text
$ cd web && npx eslint src/components/app/AppShell.tsx src/components/app/navMatch.ts src/components/app/navMatch.test.mjs src/features/seller/shell/ src/features/seller/SellerShell.tsx src/features/seller/sellerShellData.ts src/features/seller/sellerShellData.test.mjs src/features/seller/SellerOverviewClient.tsx "src/app/(seller)/seller/page.tsx" "src/app/(seller)/seller/engagement/" "src/app/(seller)/seller/chat/" src/features/seller/sellerChatHelpers.ts src/features/seller/sellerChatReadReceipts.ts
ESLINT_SWARM_B_OK

$ cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/components/app/navMatch.test.mjs src/features/seller/sellerShellData.test.mjs src/features/seller/shell/sellerShopState.test.mjs src/features/seller/shell/sellerOverviewCounts.test.mjs src/features/seller/shell/sellerCommandHelpers.test.mjs src/features/seller/sellerChatReadReceipts.test.mjs "src/app/(seller)/seller/engagement/reviewTabHelpers.test.mjs"
ℹ tests 35
ℹ suites 0
ℹ pass 35
ℹ fail 0
ℹ duration_ms 196.777417
```

### Các lệnh kiểm toàn cây `web/` theo `contract.md` §4
```text
$ cd web && npm run lint
/Users/Apple/Document/nexusmart-kenh-nguoi-ban/web/src/features/seller/sellerOrdersUi.test.mjs
  4:10  warning  'readFileSync' is defined but never used   @typescript-eslint/no-unused-vars
  5:10  warning  'dirname' is defined but never used        @typescript-eslint/no-unused-vars
  5:19  warning  'resolve' is defined but never used        @typescript-eslint/no-unused-vars
  7:10  warning  'fileURLToPath' is defined but never used  @typescript-eslint/no-unused-vars

✖ 4 problems (0 errors, 4 warnings)
(Exit 0 — 4 warning thuộc file của swarm A, 0 lỗi/warning ở file swarm B)

$ cd web && npm run format:check
All matched files use Prettier code style!
(Exit 0)

$ cd web && npm run check:data
ALL 12 DATA INTEGRITY CHECKS PASSED.
(Exit 0)

$ cd web && npm run test:unit
ℹ tests 1270
ℹ pass 1264
ℹ fail 6
✖ failing tests:
- scripts/w2-customers.test.mjs:249 (assert /Lọc theo tag/ — đổi chữ của swarm D)
- scripts/w2a-web.test.mjs:681 (assert Ctrl+P trong SellerOrdersClient.tsx — swarm A)
- scripts/w3a-web.test.mjs:880 (ProductFormView commission_rate_bps — swarm C)
- scripts/w3b3-web-a8.test.mjs:565 (assert "In nhãn gộp PDF" trong SellerOrdersClient.tsx — swarm A)
- src/features/seller/sellerDedupe.test.mjs:584 (SellerProductsPage searchParams undefined — swarm C)
- src/features/seller/sellerTronBoHelpers.test.mjs:249 (assert "Tồn kho (stock)" — swarm C)
(0 test fail do file swarm B)

$ cd web && NEXT_DIST_DIR=.next-knb-b lockf /tmp/nm-next-build.lock npm run build
 ✓ Compiled successfully in 24.0s
Failed to compile.
./src/features/seller/sellerServer.ts:463:76
Type error: Property 'reason' does not exist on type 'PromiseSettledResult<GwFlashSale[]>'.
  Property 'reason' does not exist on type 'PromiseFulfilledResult<GwFlashSale[]>'.

$ cd web && npx tsc --noEmit -p .
src/features/seller/sellerServer.ts:463:76 - error TS2339: Property 'reason' does not exist on type 'PromiseSettledResult<GwFlashSale[]>'.
Found 1 error in src/features/seller/sellerServer.ts:463
(0 lỗi TypeScript ở toàn bộ file của swarm B; lỗi duy nhất thuộc file `sellerServer.ts` của swarm D)
```

### Kiểm tra hợp đồng `ui-unify` trên toàn bộ file Swarm B
- `text-[..]`: `0`
- `rounded-[..]` (ngoài `rounded-[inherit]`) / `rounded-none`: `0`
- `(leading|tracking|font)-[..]`: `0`
- mã màu hex trong `.tsx`: `0`
- `var(--home|site|stage-`: `0`

## 5. Việc chưa làm, chỗ lệch hợp đồng và file ngoài phạm vi cần lưu ý

1. **L8 (chưa thống nhất được ở backend — chuyển phiên 6):**
   - `proto/nexusmart/chat/v1/chat.proto:111-115` (`ListConversationsResponse`), `services/chat/internal/store/pg_store.go:209-216`, `services/gateway/internal/router/handlers_seller_shell.go:214-225` và `handlers_chat.go:887-913` hiện chỉ trả `total_unread` (tổng số **tin nhắn** chưa đọc), chưa trả số **hội thoại** chưa đọc (`unread_conversations_count`).
   - Đúng theo brief, frontend không tải toàn bộ hội thoại để tự đếm; `sellerShellData.ts` đã sẵn sàng nhận `unread_conversations_count` khi backend bổ sung, và tạm giữ `unread_chat_count` + `readCount: clearedCount` (trong `SellerChatClient.tsx:332`) để số badge đồng bộ khi đọc hội thoại. Khi phiên 6 bổ sung `unread_conversations_count`, cần cập nhật thêm sự kiện `SELLER_CHAT_READ_EVENT` trừ `1` mỗi hội thoại được đọc thay vì `clearedCount`.
2. **Chỗ lệch hợp đồng URL `?filter=low_stock` vs `?filter=LOW_OOS` (`contract.md` §3 và `b-khung-tong-quan.md` §2):**
   - Hợp đồng ghi `?filter=low_stock` "vẫn dùng như cũ", nhưng trên thực tế `web/src/features/seller/SellerProductsClient.tsx:180` (`normalizeInitialFilter`, thuộc swarm C) chỉ nhận `"low" | "oos" | "LOW_OOS" | "OUT_OF_STOCK"`, không nhận `"low_stock"` (gửi `low_stock` sẽ rơi về tab `"all"`). Toàn bộ codebase hiện dùng `?filter=LOW_OOS` (`sellerValidation.ts:295`, `sellerHelpers.test.mjs:340`, `sellerNav.ts:317`).
   - Swarm B giữ `/seller/products?filter=LOW_OOS` ở Tổng quan và ⌘K để liên kết lọc đúng ngay khi bấm; đề xuất manager cập nhật hợp đồng sang `LOW_OOS` hoặc thêm `raw === "low_stock"` ở `SellerProductsClient.tsx:180`.
3. **File `web/src/components/app/SetupGuide.tsx` (ngoài phạm vi B):**
   - Hiện `SetupGuide` không có prop `defaultOpen?: boolean`. Swarm B đã xử lý thu gọn mặc định (khi `done >= 1` và chưa có key trong `localStorage`) bằng component anh em `SetupGuideDefaultCollapse` ngay trước `<SetupGuide />` trong `SellerOverviewClient.tsx`. Nếu muốn gọn hơn sau này, có thể thêm prop tuỳ chọn `defaultOpen?: boolean` vào `SetupGuide.tsx`.
4. **Badge số thông báo chưa đọc trên nút chuông (C10):**
   - `GET /api/v1/seller/shell` (`handlers_seller_shell.go`) chưa trả `unread_notifications_count`. Theo brief ("không có thì không hiện, và không thêm API mới"), nút chuông hiện không hiển thị badge.
5. **Lỗi ở file swarm khác phát hiện khi chạy lệnh kiểm (không tự sửa):**
   - `web/src/features/seller/sellerServer.ts:463:76` (swarm D): lỗi TypeScript `TS2339` làm `next build` dừng ở bước kiểm tra kiểu.
   - `web/src/features/seller/sellerOrdersUi.test.mjs:4-7` (swarm A): 4 warning ESLint unused imports.
   - 6 test hồi quy cũ fail do thay đổi của swarm A, C, D (liệt kê ở mục 4).
6. **File test UI/E2E ngoài phạm vi có chuỗi cũ cần manager cập nhật ở bước nghiệm thu:**
   - `tests/ui-flows/seller.mjs:375`: đang kiểm `heading` tên `/Thông báo & đánh giá/i` (nay tiêu đề `h1` của `/seller/engagement` là `"Đánh giá"` hoặc `"Thông báo"` theo C10).
   - `tests/ui-flows/journey.mjs:2546`: đang tìm mục `"Danh sách khách hàng"` (nay menu đổi thành `"Khách hàng"` theo Q1).

## 6. Chữ mới chưa có trong glossary (chuyển phiên 5 chốt)

- **"Tối ưu tìm kiếm trang chủ"** (thay cho `"SEO trang chủ"` ở `sellerNav.ts` và `sellerCommandHelpers.ts`).
- **"Tìm trong dữ liệu"** (tên nhóm kết quả động trong hộp tìm nhanh ⌘K `AppShell.tsx` / `sellerCommandHelpers.ts`).
- **"Tìm đơn hàng “{query}”"** và **"Tìm sản phẩm “{query}”"** (nhãn 2 thao tác tìm nhanh dữ liệu trong ⌘K).
- **"Cài đặt"** (nhãn mục menu đổi từ `"Hồ sơ cửa hàng"` theo Q1) và **"Cài đặt cửa hàng"** (nhãn mục trong menu tài khoản `SellerShell.tsx`, đồng bộ với trang `/seller/profile` của swarm D).
- **"Xem {n} đơn cần xử lý"** và **"Xem đơn hàng"** (nút liên kết chính ở đầu trang Tổng quan, thay `"Chuẩn bị hàng (n)"`).

## Vòng sửa 1

Theo review của manager:
- **Bỏ vá `SetupGuideDefaultCollapse` tự ghi `localStorage`** trong `web/src/features/seller/SellerOverviewClient.tsx` và xóa toàn bộ tham chiếu tới component này.
- **Thêm prop tuỳ chọn `defaultCollapsed?: boolean` (mặc định `false`) vào `web/src/components/app/SetupGuide.tsx`** kèm hàm thuần `resolveSetupGuideOpen(saved, defaultCollapsed)`:
  - Khi `localStorage` chưa có lựa chọn hợp lệ (`"collapsed"` / `"expanded"`), `SetupGuide` khởi tạo `guideOpen = !defaultCollapsed` (và không ghi `localStorage` cho đến khi người dùng tự bấm thu gọn/mở rộng).
  - Lựa chọn đã lưu của người dùng trong `localStorage` luôn thắng `defaultCollapsed`.
  - Mọi nơi không truyền `defaultCollapsed` (admin và chỗ khác) giữ nguyên mặc định mở (`defaultCollapsed = false`).
- **Tổng quan người bán (`web/src/features/seller/SellerOverviewClient.tsx`)**: truyền thẳng `defaultCollapsed={collapseSetupByDefault}` vào `<SetupGuide />`.
- **Cập nhật test (`web/src/features/seller/shell/sellerOverviewCounts.test.mjs`)**: kiểm tra `SellerOverviewClient.tsx` không tự đụng `localStorage` và truyền `defaultCollapsed={collapseSetupByDefault}`, còn `SetupGuide.tsx` khai báo `defaultCollapsed?: boolean` mặc định `false` và ưu tiên lựa chọn đã lưu của người dùng.

### File sửa ở vòng sửa 1
- `web/src/components/app/SetupGuide.tsx`
- `web/src/features/seller/SellerOverviewClient.tsx`
- `web/src/features/seller/shell/sellerOverviewCounts.test.mjs`

### Output lệnh kiểm (vòng sửa 1)
```text
$ cd web && npm run lint && npm run format:check && npm run test:unit
> nexusmart-web@0.1.0 lint
> eslint .

> nexusmart-web@0.1.0 format:check
> prettier --check "src/**/*.{ts,tsx,css}"
All matched files use Prettier code style!

> nexusmart-web@0.1.0 test:unit
> node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test "src/**/*.test.mjs" "scripts/**/*.test.mjs"
ℹ tests 1271
ℹ suites 57
ℹ pass 1271
ℹ fail 0
ℹ duration_ms 18121.078417
(Exit 0)
```

## Vòng sửa 3 – code review

1. **`web/src/features/seller/SellerOverviewClient.tsx`**:
   - Đưa `<SellerSiteStatus />` (và `<SetupGuide />`) ra khỏi nhánh `!uiState && !loadError`, đặt ngay sau khối "Hôm nay cần làm gì?" và trước các nhánh `uiState === "loading"` / `uiState === "error" || loadError` / `uiState === "empty"`.
   - Ở trạng thái bình thường, thứ tự hiển thị vẫn giữ đúng `PageHeader` → "Hôm nay cần làm gì?" → `SetupGuide` → `SellerSiteStatus` → báo cáo & đơn gần đây; đồng thời khi tải/lỗi/trống, `<SellerSiteStatus />` vẫn luôn render để không mất cảnh báo website (tạm khóa / bản nháp / chưa thiết lập).
   - Chuẩn hóa trạng thái đơn trong sắp xếp `recentOrders` qua `normalizeOverviewOrderStatus`.
2. **`web/src/features/seller/shell/sellerOverviewCounts.ts`**:
   - Thêm hàm `normalizeOverviewOrderStatus(status)` bỏ tiền tố `^ORDER_STATUS_` sau `trim().toUpperCase()` (cùng quy ước `.replace(/^ORDER_STATUS_/, "")` đang dùng tại `types.ts:213`, `sellerOrdersUi.ts:110`, `sellerApiTypes.ts:908`).
   - Áp dụng trong cả `resolveSellerOverviewOrderCounts` (cho cả `status_counts` lẫn mảng `orders` fallback) và `applyOverviewOrderStatusTransition` (cho cả `fromStatus`, `toStatus` và từng dòng `row.status`).
3. **`web/src/features/seller/shell/sellerOverviewCounts.test.mjs`**:
   - Bổ sung test `L1: ORDER_STATUS_ prefixed statuses are normalized in counts and transitions` kiểm tra `"ORDER_STATUS_CONFIRMED"` và `"ORDER_STATUS_PREPARING"` ở cả `status_counts`, mảng `orders` và `applyOverviewOrderStatusTransition`.
   - Bổ sung kiểm tra `<SellerSiteStatus />` đứng trước các nhánh `uiState === "loading"` / `uiState === "error"` trong `SellerOverviewClient.tsx`.

### File sửa ở vòng sửa 3
- `web/src/features/seller/SellerOverviewClient.tsx`
- `web/src/features/seller/shell/sellerOverviewCounts.ts`
- `web/src/features/seller/shell/sellerOverviewCounts.test.mjs`

### Output lệnh kiểm (vòng sửa 3)
```text
$ cd web && npm run lint && npm run format:check && npm run test:unit
> nexusmart-web@0.1.0 lint
> eslint .

> nexusmart-web@0.1.0 format:check
> prettier --check "src/**/*.{ts,tsx,css}"
All matched files use Prettier code style!

> nexusmart-web@0.1.0 test:unit
> node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test "src/**/*.test.mjs" "scripts/**/*.test.mjs"
ℹ tests 1275
ℹ suites 57
ℹ pass 1275
ℹ fail 0
ℹ duration_ms 28181.879959
(Exit 0)
```

## Vòng sửa 4 – trình duyệt

Theo phát hiện trên trình duyệt thật (Bạch Đằng, 1440 px):
- Bỏ cộng dồn badge mục con `"Trả hàng/Hoàn tiền"` vào badge mục cha `"Đơn hàng"` khi nhóm đóng, để badge sidebar khớp tổng hai thẻ `"Đơn mới cần xử lý"` + `"Đang chuẩn bị"` ở Tổng quan và thanh tab đáy di động (78 = 76 + 2, đúng tiêu chí L1).
- `web/src/components/app/AppShell.tsx`: dùng trực tiếp `item.badge` ở dòng mục cha (như trên `main`), vẫn giữ prop tuỳ chọn `badge?: number` ở `children` và hiển thị badge mục con khi nhóm mở. Không đổi hành vi admin.
- `web/src/components/app/navMatch.ts` và `web/src/components/app/navMatch.test.mjs`: xóa `NavBadgeItem`, `resolveNavItemDisplayBadge` và unit test không còn dùng.

### File sửa ở vòng sửa 4
- `web/src/components/app/AppShell.tsx`
- `web/src/components/app/navMatch.ts`
- `web/src/components/app/navMatch.test.mjs`

### Output lệnh kiểm (vòng sửa 4)
```text
$ cd web && npm run lint && npm run format:check && npm run test:unit
> nexusmart-web@0.1.0 lint
> eslint .

> nexusmart-web@0.1.0 format:check
> prettier --check "src/**/*.{ts,tsx,css}"
All matched files use Prettier code style!

> nexusmart-web@0.1.0 test:unit
> node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test "src/**/*.test.mjs" "scripts/**/*.test.mjs"
ℹ tests 1274
ℹ suites 57
ℹ pass 1274
ℹ fail 0
ℹ duration_ms 13964.360792
(Exit 0)
```



