# Rà soát bảo mật — Kênh Người Bán (`feat/r2-kenh-nguoi-ban`)

- **Worktree**: `/Users/Apple/Document/nexusmart-kenh-nguoi-ban`
- **Nhánh**: `feat/r2-kenh-nguoi-ban`
- **Phạm vi**: `git diff main...HEAD -- web/` (51 tệp nguồn, bỏ qua `*.test.mjs` và `web/tests/**`)
- **Ngày rà soát**: 2026-12-12
- **Kết luận tổng quan**: **0 HIGH**, **0 MEDIUM**, **1 LOW** (tin cậy 10/10) — lỗ hổng tra cứu thuộc tính prototype trên object thường trong allowlist `sort_by` của sản phẩm người bán (`parseSellerProductsSortParam`), gây vượt allowlist BFF và crash SSR/client (HTTP 500 / `TypeError`) khi truyền `sort=constructor` hoặc `sort=__proto__`. Không phát hiện lỗ hổng vượt phạm vi shop (`shop_id`), open redirect, `javascript:` URL, XSS, lộ thông tin nội bộ qua 409 media, hay ảnh hưởng phân quyền/lộ dữ liệu ở `/admin`.

---

## Phát hiện (tin cậy ≥ 8)

### [LOW-01] Vượt allowlist `sort_by` và lỗi nhầm kiểu (Prototype Property Lookup) gây crash SSR/client trên `/seller/products`

- **Vị trí**:
  - Gốc lỗi: `web/src/features/seller/SellerProductsHelpers.ts:59-87` (trực tiếp tại dòng `82`: `return SELLER_PRODUCT_SORT_ALIASES[clean];`)
  - Điểm gọi bị ảnh hưởng:
    - `web/src/app/api/seller/products/route.ts:51,67` (`GET /api/seller/products?sort_by=...`)
    - `web/src/app/(seller)/seller/products/page.tsx:49,73,105` (SSR `/seller/products?sort=...`)
    - `web/src/features/seller/SellerProductsHelpers.ts:28` (`buildSellerProductsListContextKey`) và `web/src/features/seller/SellerProductsClient.tsx:232,258,321-327,348-352,413-420`
- **Mức độ**: **LOW**
- **Điểm tin cậy**: **10/10**
- **Phân tích kỹ thuật**:
  `SELLER_PRODUCT_SORT_ALIASES` được khai báo bằng object literal thường (`{ newest: "newest", ... }`, kế thừa `Object.prototype`), và `parseSellerProductsSortParam` tra cứu trực tiếp `SELLER_PRODUCT_SORT_ALIASES[clean]` sau khi `.trim().toLowerCase()` mà không kiểm tra `Object.hasOwn` hay dùng `Map`.
  Hai khóa toàn chữ thường có sẵn trên `Object.prototype` là `"constructor"` (trả về hàm `Object`) và `"__proto__"` (trả về `Object.prototype`, tức `{}`) đều lọt qua allowlist vì khác `undefined` và khác `"newest"`.
- **Kịch bản khai thác cụ thể**:
  1. **Vượt allowlist BFF `GET /api/seller/products`**:
     Người bán gửi `GET /api/seller/products?sort_by=constructor` hoặc `GET /api/seller/products?sort_by=__proto__`. Thay vì trả `undefined` như ý định allowlist, `parseSellerProductsSortParam` trả về `[Function: Object]` hoặc `Object.prototype`. Sau đó `gw()` → `buildSafeGatewayUrl` (`web/src/lib/server/proxy-security.ts:185-186`) ép `String(item)` và chuyển tiếp `sort_by=function%20Object()%20%7B%20%5Bnative%20code%5D%20%7D` hoặc `sort_by=%5Bobject%20Object%5D` lên gateway `/api/v1/seller/products`.
     *(Đã đối chiếu backend: `services/gateway/internal/router/handlers_product.go:495-508` giữ nguyên chuỗi vào gRPC, nhưng `services/product/internal/server/server.go:3091-3106` `normalizeSortBy` rơi về `"newest"` và SQL `services/product/queries/product.sql:445-452` dùng `CASE WHEN` tham số hóa nên **không có SQL injection**.)*
  2. **Crash SSR HTTP 500 / crash client qua liên kết `/seller/products?sort=...`**:
     Kẻ tấn công gửi cho người bán một đường dẫn hợp lệ cùng miền (qua chat/email hỗ trợ/bookmark) trỏ tới `/seller/products?sort=constructor` hoặc `/seller/products?sort=__proto__`:
     - Tại `web/src/app/(seller)/seller/products/page.tsx:73`, `initialSort` trở thành `Object` (Function) hoặc `Object.prototype` (`{}`).
     - Với `?sort=constructor`, Server Component truyền prop `initialSort={Object}` (một `Function`) sang Client Component `SellerProductsClient` (`page.tsx:105`), làm React Flight serializer ném lỗi không xử lý (`Functions cannot be passed directly to Client Components`), đồng thời `useState(Object)` ở `SellerProductsClient.tsx:258` gọi `Object()` thành `{}` khiến `buildSellerProductsListContextKey` (`SellerProductsHelpers.ts:28`, gọi trực tiếp trong render tại `SellerProductsClient.tsx:321-327`) ném `TypeError: (input.sortBy ?? "").trim is not a function` → trả **HTTP 500**.
     - Với `?sort=__proto__`, `initialSort` là `Object.prototype` (`{}`), ngay khi render `SellerProductsClient.tsx:321-327` gọi `buildSellerProductsListContextKey` ném ngay `TypeError: (input.sortBy ?? "").trim is not a function` (cả khi SSR lẫn khi điều hướng SPA vào URL có `?sort=__proto__`).
- **Cách sửa**:
  Đổi `SELLER_PRODUCT_SORT_ALIASES` sang `ReadonlyMap<string, SellerProductSortBy>` (dùng `.get(clean)`), hoặc `Object.create(null)` kết hợp `Object.hasOwn`, đồng thời kiểm tra `typeof raw === "string"` trong `parseSellerProductsSortParam` (và `typeof input.sortBy === "string"` trong `buildSellerProductsListContextKey`):
  ```ts
  const SELLER_PRODUCT_SORT_ALIASES: ReadonlyMap<string, SellerProductSortBy> = new Map([
    ["newest", "newest"],
    ["oldest", "oldest"],
    ["created_at_asc", "oldest"],
    ["price_asc", "price_asc"],
    ["price-asc", "price_asc"],
    ["price_desc", "price_desc"],
    ["price-desc", "price_desc"],
    ["name_asc", "name_asc"],
    ["name-asc", "name_asc"],
    ["rating_desc", "rating_desc"],
    ["rating-desc", "rating_desc"],
  ]);

  export function parseSellerProductsSortParam(
    raw: unknown
  ): SellerProductSortBy | undefined {
    if (typeof raw !== "string") return undefined;
    const clean = raw.trim().toLowerCase();
    if (!clean) return undefined;
    return SELLER_PRODUCT_SORT_ALIASES.get(clean);
  }
  ```

---

## Đã xét và loại (tin cậy < 8)

### 1. `POST /api/seller/media` cho qua `409` và `upstreamCode` chưa kiểm regex `CODE_PATTERN`

- **Vị trí**: `web/src/app/api/seller/media/route.ts:128-152`, `web/src/app/api/seller/media/upstreamError.ts:3-51`
- **Mức độ giả định**: LOW (phòng thủ chiều sâu)
- **Điểm tin cậy**: **4/10** (loại)
- **Kịch bản đã xét**: Kiểm tra liệu cho qua mã trạng thái `409` và `body.error.code` từ gateway có thể làm lộ thông tin nội bộ (stack trace, tên bảng, lỗi dịch vụ, trạng thái shop khác) hay không.
- **Lý do loại**:
  - Đã kiểm tra toàn bộ nhánh lỗi của `handleSellerUploadMedia` trong `services/gateway/internal/router/handlers_media.go:79-265`: gateway chỉ trả `409 SHOP_SUSPENDED` (dòng 114) sau khi đã xác thực JWT và truy vấn đúng `claims.ShopID` của chính người bán đó; các nhánh lỗi khác chỉ phát mã hằng chữ hoa chuẩn (`UNAUTHENTICATED`, `PERMISSION_DENIED`, `PAYLOAD_TOO_LARGE`, `UNSUPPORTED_MEDIA_TYPE`, `INVALID_ARGUMENT`, `RATE_LIMITED`, `UNAVAILABLE`, hoặc mã gRPC chuẩn từ `httpx.WriteGRPCError`). Không có nhánh nào đưa thông điệp nội bộ hay dữ liệu người dùng vào `error.code`.
  - `route.ts` và `upstreamError.ts` hoàn toàn **không đọc và không chuyển tiếp** `body.error.message` hay `trace_id`; trường `message` trả về trình duyệt luôn là chuỗi tiếng Việt cố định (`SHOP_SUSPENDED_MEDIA_MESSAGE`, `MEDIA_CONFLICT_MESSAGE` hoặc `mapMediaUploadError`). Mọi mã `5xx`, `404` hoặc mã ngoài tập `[400, 401, 403, 409, 413, 415, 429]` đều được thu gọn về `503 UNAVAILABLE`.
  - Việc chưa kiểm tra `typeof body?.error?.code === "string"` và `CODE_PATTERN` (`/^[A-Z0-9_]{2,64}$/`, như `web/src/lib/server/error-map.ts:1149-1150`) là mẫu đã có sẵn trên `main` cho các mã `[400, 401, 403, 413, 415, 429]` và chỉ mang tính hardening chung vì upstream là `gateway-bff` nội bộ tin cậy.
- **Gợi ý hardening (không bắt buộc)**: Ràng buộc `typeof upstreamCode === "string"` và đối chiếu `/^[A-Z0-9_]{2,64}$/` trước khi trả `code`, rơi về mã mặc định theo status nếu không khớp.

### 2. `AppShell` nhận `searchActions` và gọi `router.push(item.href)` không tự kiểm tiền tố `/` bên trong `AppShell`

- **Vị trí**: `web/src/components/app/AppShell.tsx:89,185-197,505-522`, `web/src/features/seller/shell/sellerCommandHelpers.ts:221-241`
- **Mức độ giả định**: LOW (phòng thủ chiều sâu)
- **Điểm tin cậy**: **3/10** (loại)
- **Kịch bản đã xét**: Người dùng gõ payload `javascript:alert(1)`, `https://evil.com`, `//evil.com`, `/\evil.com`, hoặc `abc&status=CANCELLED` vào ô tìm kiếm ⌘K để thử open redirect, thực thi `javascript:` URL, hoặc XSS trong `CommandItem`.
- **Lý do loại**:
  - Bên gọi duy nhất truyền `searchActions` là `SellerShell.tsx:215` → `buildSellerSearchCommandItems` (`sellerCommandHelpers.ts:221-241`), luôn ghép cứng tiền tố cùng miền `/seller/orders?q=` hoặc `/seller/products?q=` rồi mã hóa đầu vào bằng `encodeURIComponent(trimmed)`. Mọi ký tự `:`, `/`, `\`, `?`, `#`, `&`, `=` đều bị percent-encode bên trong tham số `q`.
  - Nhãn hiển thị `{item.label}` được React escape tự động; `cmdk` không nội suy `item.value` thô vào HTML hay selector (đã kiểm tra `web/node_modules/cmdk/dist/index.mjs`, group selector dùng `encodeURIComponent`).
  - `AdminShell` không truyền `searchActions`. Do đó hiện không có đường khai thác thực tế; thêm kiểm tra `href.startsWith("/") && !href.startsWith("//")` trong `AppShell` chỉ là hardening phòng xa.

### 3. `loadFlashSales` phân trang đa trạng thái trên server và fallback về `/api/v1/flash-sales`

- **Vị trí**: `web/src/features/seller/sellerServer.ts:412-488`
- **Mức độ giả định**: LOW
- **Điểm tin cậy**: **3/10** (loại)
- **Kịch bản đã xét**: Vòng lặp phân trang vô hạn, rò rỉ dữ liệu liên shop, vượt quyền khi rơi xuống fallback công khai, hoặc lộ thông tin nhạy cảm trong log lỗi `ENDED`.
- **Lý do loại**:
  - Vòng lặp bị chặn cứng (`FLASH_SALES_OPEN_MAX_PAGES = 10` cho `ACTIVE`/`UPCOMING`, `1` trang cho `ENDED`, tối đa 21 lời gọi), `status` cố định theo union literal, không nhận tham số từ client.
  - Chỉ được gọi sau `await requireSellerPage()` trong `web/src/app/(seller)/seller/promotions/page.tsx:25`. Khung giờ Flash Sale là dữ liệu cấp nền tảng (công khai/dùng chung), còn danh sách SKU đăng ký của riêng shop vẫn đi qua `loadSellerFlashSaleItems()` (`/api/v1/seller/flash-sales/items`) lọc theo JWT `shop_id` tại gateway.
  - Khi tải `ENDED` lỗi, `logServer("warn", "seller_flash_sales_ended_load_failed", { kind, code, trace_id })` chỉ ghi metadata an toàn (không có `detail`, PII hay secret). Nhánh fallback `/api/v1/flash-sales?include_upcoming=true` đã có sẵn từ `main`.

### 4. Đồng bộ URL phía client bằng `window.history.replaceState` với từ khóa người dùng gõ

- **Vị trí**:
  - `web/src/features/seller/SellerOrdersClient.tsx` (`syncUrlParams`) + `web/src/features/seller/sellerOrdersUi.ts:415-454` (`buildSellerOrdersUrl`)
  - `web/src/features/seller/SellerProductsClient.tsx:358-372` + `web/src/features/seller/SellerProductsHelpers.ts:146-186` (`buildSellerProductsUrlSearch`)
  - `web/src/features/seller/SellerPromotionsClient.tsx:227-240` + `web/src/features/seller/promotionsHelpers.ts:322-339` (`buildVoucherFilterSearchParams`)
  - `web/src/app/(seller)/seller/engagement/SellerInteractionClient.tsx:103-109` (`router.replace`)
- **Mức độ giả định**: N/A (an toàn)
- **Điểm tin cậy**: **2/10** (loại)
- **Lý do loại**: Cả bốn nơi đều neo vào `pathname` cố định cùng miền (`"/seller/orders"`, `usePathname()` tại `/seller/products` & `/seller/promotions`, `"/seller/engagement"`) và tạo query string qua `URLSearchParams.toString()`. Không thể sinh URL khác miền, `//evil.com`, hay `javascript:`; trình duyệt cũng cưỡng chế same-origin cho `history.replaceState`. Không có bất kỳ `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `eval`, hay `window.open` nào trong toàn bộ diff.

---

## Tóm tắt rà soát theo 5 trọng tâm

1. **BFF (`media`, `products`, `customers`, `orders`)**:
   - `media/route.ts` + `upstreamError.ts`: Bảo toàn CSRF (`apiRoute`), phiên người bán (`assertSellerSession`), giới hạn 5 MiB stream và MIME; cho qua `409` (`SHOP_SUSPENDED`) không lộ thông tin nội bộ hay dữ liệu shop khác (xem mục *Đã xét và loại #1*).
   - `products/route.ts`: Allowlist `sort_by` dùng `parseSellerProductsSortParam` bị lỗ hổng tra cứu prototype với `constructor`/`__proto__` — **ghi nhận tại `[LOW-01]`**.
   - `customers/route.ts`, `customers/[buyerId]/route.ts`, `orders/[id]/evidence/[name]/route.ts`, `orders/picking-list/route.ts`: Chỉ thay đổi thông báo lỗi tiếng Việt (`tag` → `nhãn`, `VND` → `(₫)`, `nhặt hàng` → `soạn hàng`), không thay đổi logic xác thực/phân quyền/ràng buộc đầu vào.
2. **Loader server (`sellerServer.ts`, `finance/page.tsx`, `seller/page.tsx`, `products/page.tsx`)**:
   - `sellerServer.ts` (`loadFlashSales`): Phân trang cố định, có trần số trang, log lỗi an toàn, không lộ dữ liệu liên shop.
   - `finance/page.tsx` và `seller/page.tsx`: Bật `include_status_counts=true` qua `loadSellerOrders(100, 1, true)` sau `requireSellerPage()` / `requireSellerPortalSession()`. Đã kiểm tra `services/gateway/internal/router/handlers_order.go:884-912`: gateway luôn ép `ShopId` từ JWT và `RoleScope: "seller"` khi tính `status_counts`, nên chỉ đếm đơn của chính cửa hàng đang đăng nhập.
   - `products/page.tsx`: Đã gọi `requireSellerPage()`, lọc `filter` theo allowlist và ẩn `err.detail`, nhưng gọi `normalizeSellerProductsSortBy` trên `searchParams.sort` nên dính **[LOW-01]** (HTTP 500 trên `?sort=constructor` / `?sort=__proto__`).
   - `engagement/page.tsx`: `generateMetadata` chuẩn hóa `tab` qua allowlist 2 giá trị `"reviews" | "notifications"` và trả tiêu đề cố định.
3. **Phạm vi theo shop (`shop_id` / `user_id`)**:
   - Đã quét toàn bộ lời gọi `gw(...)`, `api(...)`, `fetch(...)` và mọi tham số `shop_id`/`shopId`/`user_id`/`userId`/`buyer_id`/`buyerId` trong diff. **Không có chỗ nào mới gửi hoặc tin `shop_id`/`user_id` từ client để chọn dữ liệu shop khác.**
   - Thao tác ẩn/hiện hàng loạt sản phẩm mới ở `SellerProductsClient.tsx` gọi `PUT /api/seller/products/{id}` với `{ status }`; đã kiểm tra `web/src/app/api/seller/products/[id]/route.ts` và `services/gateway/internal/router/handlers_product.go:865-902` xác nhận gateway luôn lấy `shopID` từ JWT qua `requireSellerShopID(w, r)`.
4. **URL phía client, ⌘K và XSS**:
   - `history.replaceState` ở `SellerOrdersClient`, `SellerProductsClient`, `SellerPromotionsClient`: An toàn (đều dùng `URLSearchParams` + pathname cùng miền).
   - ⌘K (`sellerCommandHelpers.ts` + `AppShell.tsx` `searchActions`): An toàn (tiền tố cứng `/seller/orders?q=` và `/seller/products?q=` + `encodeURIComponent`, React escape text).
   - Link in vận đơn (`labelHref`) ở `SellerOrdersClient`, `SellerOrderDetailClient`, `SellerOrderQuickDrawer`: Đều đi qua `buildShippingLabelHref` (`/api/shipping/labels/${encodeURIComponent(...)}`), được siết chặt hơn bởi `canPrintShippingLabel`, và đều có `rel="noopener noreferrer"` khi `target="_blank"`.
   - Không có `dangerouslySetInnerHTML`, `innerHTML`, `javascript:` URL, hay open redirect trong diff.
5. **Ảnh hưởng `components/app` (`IndexTable`, `AppShell`, `SetupGuide`, `navMatch`) tới `/admin`**:
   - Đã đối chiếu `web/src/features/admin/AdminShell.tsx` và toàn bộ các màn hình admin sử dụng `IndexTable`/`IndexRowCard`.
   - `AppShell`: Chỉ thêm prop tùy chọn `headerActions`, `searchActions`, `children[].badge`, `matchHref` và ô tìm kiếm ⌘K động (tắt khi không truyền `searchActions`). `AdminShell` không truyền `searchActions`/`headerActions`, cơ chế RBAC (`canAccessAdminPath`, `buildAdminNavGroups(user.role, ...)`, `buildAdminCommandItems(user.role)`) giữ nguyên hoàn toàn.
   - `IndexTable`: Bổ sung chế độ chọn nhiều dòng (`IndexTableRowSelection` + context) tương thích ngược với `IndexTableLegacySelection`; không có màn `/admin` nào truyền `selection` hay `rowId`, nên không ảnh hưởng hành vi hay lộ dữ liệu ở `/admin`.
   - `SetupGuide`: Chỉ thêm `defaultCollapsed` đọc/ghi `"collapsed" | "expanded"` trong `localStorage`; không dùng ở `/admin`.
   - `navMatch.ts`: `matchHref` chỉ quyết định trạng thái highlight thanh điều hướng, không tham gia kiểm tra quyền.

---

## Danh sách tệp đã đọc và rà soát

### 51 tệp thay đổi trong `git diff main...HEAD -- web/` (đã loại trừ `*.test.mjs` và `web/tests/**`)

1. `web/src/app/(seller)/seller/chat/SellerChatClient.tsx`
2. `web/src/app/(seller)/seller/engagement/SellerInteractionClient.tsx`
3. `web/src/app/(seller)/seller/engagement/page.tsx`
4. `web/src/app/(seller)/seller/engagement/reviewTabHelpers.ts`
5. `web/src/app/(seller)/seller/finance/page.tsx`
6. `web/src/app/(seller)/seller/page.tsx`
7. `web/src/app/(seller)/seller/products/page.tsx`
8. `web/src/app/(seller)/seller/profile/SellerProfileClient.tsx`
9. `web/src/app/(seller)/seller/profile/page.tsx`
10. `web/src/app/api/seller/customers/[buyerId]/route.ts`
11. `web/src/app/api/seller/customers/route.ts`
12. `web/src/app/api/seller/media/route.ts`
13. `web/src/app/api/seller/media/upstreamError.ts`
14. `web/src/app/api/seller/orders/[id]/evidence/[name]/route.ts`
15. `web/src/app/api/seller/orders/picking-list/route.ts`
16. `web/src/app/api/seller/products/route.ts`
17. `web/src/components/app/AppShell.tsx`
18. `web/src/components/app/IndexTable.tsx`
19. `web/src/components/app/SetupGuide.tsx`
20. `web/src/components/app/navMatch.ts`
21. `web/src/features/seller/ProductFormView.tsx`
22. `web/src/features/seller/ProductFormView.variants.ts`
23. `web/src/features/seller/PromotionsDiscountProgramsTab.tsx`
24. `web/src/features/seller/SellerFinanceClient.tsx`
25. `web/src/features/seller/SellerFinancePayoutHelpers.ts`
26. `web/src/features/seller/SellerOrderDetailClient.tsx`
27. `web/src/features/seller/SellerOrderQuickDrawer.tsx`
28. `web/src/features/seller/SellerOrdersClient.tsx`
29. `web/src/features/seller/SellerOverviewClient.tsx`
30. `web/src/features/seller/SellerProductsClient.tsx`
31. `web/src/features/seller/SellerProductsHelpers.ts`
32. `web/src/features/seller/SellerPromotionsClient.tsx`
33. `web/src/features/seller/SellerReturnsClient.tsx`
34. `web/src/features/seller/SellerShell.tsx`
35. `web/src/features/seller/collections/CollectionFormClient.tsx`
36. `web/src/features/seller/collections/SellerCollectionsClient.tsx`
37. `web/src/features/seller/collections/collectionUtils.ts`
38. `web/src/features/seller/customers/SellerCustomerDetailClient.tsx`
39. `web/src/features/seller/customers/SellerCustomersClient.tsx`
40. `web/src/features/seller/customers/customerUtils.ts`
41. `web/src/features/seller/promotionsHelpers.ts`
42. `web/src/features/seller/sellerApiTypes.ts`
43. `web/src/features/seller/sellerOrdersUi.ts`
44. `web/src/features/seller/sellerServer.ts`
45. `web/src/features/seller/sellerShellData.ts`
46. `web/src/features/seller/shell/SellerSessionSync.tsx`
47. `web/src/features/seller/shell/sellerCommandHelpers.ts`
48. `web/src/features/seller/shell/sellerNav.ts`
49. `web/src/features/seller/shell/sellerOverviewCounts.ts`
50. `web/src/features/seller/shell/sellerShopState.ts`
51. `web/src/features/seller/types.ts`

### Tệp ngữ cảnh đã đọc để đối chiếu BFF, Gateway, Product và Admin

- `web/CLAUDE.md`
- `web/src/components/app/mediaUploadUtils.ts`
- `web/src/components/ui/command.tsx`
- `web/src/features/admin/AdminShell.tsx`
- `web/src/features/account/orderMeta.ts` (`buildShippingLabelHref`)
- `web/src/app/api/seller/products/[id]/route.ts`
- `web/src/app/api/seller/orders/route.ts`
- `web/src/app/api/seller/orders/[id]/cancel/route.ts`
- `web/src/lib/server/errors.ts`, `web/src/lib/server/error-map.ts`, `web/src/lib/server/http.ts`, `web/src/lib/server/gateway.ts`, `web/src/lib/server/proxy-security.ts`
- `services/gateway/internal/router/handlers_media.go`, `handlers_product.go`, `handlers_promotion.go`, `handlers_order.go`
- `services/product/internal/server/server.go` (`normalizeSortBy`), `services/product/queries/product.sql`
