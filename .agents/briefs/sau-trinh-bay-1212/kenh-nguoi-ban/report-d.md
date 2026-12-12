# Báo cáo Swarm D — Phiên 3 (Kênh Người Bán), bước 5

Phạm vi: Khuyến mãi (L4, C7), Khách hàng, Cài đặt (`SellerProfileClient.tsx`), chữ hiển thị theo `contract.md` và `d-khuyen-mai.md`. Worktree: `/Users/Apple/Document/nexusmart-kenh-nguoi-ban` (`feat/r2-kenh-nguoi-ban`). Không commit, không chạy Docker / `make up` / `e2e`.

## 1. Việc đã làm theo từng mục của brief

### 1.1. Mục 1 — L4: Tab Flash Sale hiện đúng khung giờ và trạng thái
- **`web/src/features/seller/sellerServer.ts`** (chỉ sửa phần `loadFlashSales`, giữ nguyên chữ ký hàm và toàn bộ các loader khác):
  - Phân trang tải **đủ** các khung `ACTIVE` và `UPCOMING` (`page_size=50`, giới hạn an toàn tối đa 10 trang mỗi trạng thái, dừng sớm theo `total` hoặc trang cuối).
  - Tải thêm trang đầu (`page=1, page_size=50`) của `ENDED` để lấy tên các khung vừa kết thúc (như "R2 kiểm thử Flash Sale 22h"); nếu nhánh `ENDED` lỗi tạm thời thì vẫn trả đủ `ACTIVE` + `UPCOMING`.
  - Hợp nhất và khử trùng lặp theo ID bằng `mergeFlashSaleWindows`.
- **`web/src/app/(seller)/seller/promotions/promotionsHelpers.ts`**:
  - `resolveFlashWindowStatus`: tính trạng thái `"live" | "upcoming" | "ended"` từ `status` (gồm trường hợp kết thúc sớm `status === "ENDED"` dù `ends_at` còn ở tương lai), `starts_at` và `ends_at`; khung không tải được luôn thành `"ended"`, không bao giờ mặc định `"upcoming"`.
  - `computeFlashSlotStats` & `formatFlashSlotSummary`: tính `soldSlots = total_slots - remaining_slots` (có chặn biên); khung `"ended"` hiện `"Đã bán {đã bán}/{tổng}"`, khung `"live"`/`"upcoming"` hiện `"Còn {còn lại} suất"`.
  - `buildSellerFlashRows`: ghép SKU với khung giờ; SKU không tìm thấy khung trong danh sách đã tải hiện tên `"Khung giờ đã kết thúc"` (không bao giờ hiện `"#id"`), trạng thái `"Đã kết thúc"`.
  - `buildFlashWindowTabs`: chỉ giữ các khung `ACTIVE`/`UPCOMING` (dùng cho form đăng ký) và các khung `ENDED` có ít nhất 1 SKU của cửa hàng; loại bỏ toàn bộ khung `ENDED` không có SKU của cửa hàng (khung rác e2e); gom SKU thuộc các khung đã kết thúc cũ không nằm trong trang 1 `ENDED` vào 1 tab `"Khung giờ đã kết thúc"` nếu có.
  - `filterSellerFlashRows`: lọc theo khung giờ (gồm tab `"Khung giờ đã kết thúc"`) và theo trạng thái duyệt SKU.
- **`web/src/features/seller/SellerPromotionsClient.tsx`**:
  - Tab khung giờ dùng `flashWindowTabs` (bỏ cắt `.slice(0, 4)` và bỏ khung `ENDED` không có SKU của cửa hàng).
  - `fSlotId` mặc định chọn từ `openFlashSales` (không rơi sang khung `ENDED`).
  - Bảng desktop và thẻ mobile hiển thị tên khung giờ, nhãn trạng thái (`Đang diễn ra` / `Sắp diễn ra` / `Đã kết thúc`), khoảng thời gian khung giờ (nếu có), và dòng suất cho khung kết thúc hiển thị `"Đã kết thúc · Đã bán {đã bán}/{tổng}"` (khớp tiêu chí `"Đã kết thúc · Đã bán 1/3"` cho khung kết thúc sớm và `"Đã kết thúc"` cho SKU khung 02/12). Không đổi luồng đăng ký suất Flash Sale.

### 1.2. Mục 2 — C7: Tìm và lọc mã giảm giá
- **`web/src/app/(seller)/seller/promotions/promotionsHelpers.ts`**:
  - `resolveVoucherLifecycleStatus` & `resolveVoucherDisplayBadge`: phân loại mã theo 4 trạng thái thực từ `status`, `is_active`, `starts_at`, `ends_at`: `Đang chạy` (`active`), `Sắp chạy` (`scheduled`), `Đã hết hạn` (`expired`), `Đã tắt` (`disabled`, gồm `PAUSED`, `DELETED`, `is_active === false`).
  - `normalizeVietnameseSearchText` & `filterSellerVouchers`: lọc ngay trên trình duyệt theo mã hoặc tên, không phân biệt hoa thường hay dấu tiếng Việt (xử lý cả `đ`/`Đ`).
  - `countSellerVouchersByStatus`, `parseVoucherFilterStatus`, `buildVoucherFilterSearchParams`: đếm theo tab và đồng bộ query `?voucher_status=` và `?voucher_q=` mà không mất các query khác.
- **`web/src/features/seller/SellerPromotionsClient.tsx`**:
  - Thêm 5 tab trạng thái (`Tất cả · Đang chạy · Sắp chạy · Đã hết hạn · Đã tắt`) kèm số đếm và ô tìm kiếm trong `IndexTable` (vùng chạm mobile ≥ 40px).
  - Lưu tab và từ khóa lên URL (`?voucher_status=`, `?voucher_q=`) bằng `router.replace(..., { scroll: false })` (tab cập nhật ngay, ô tìm debounce 200ms trong khi danh sách lọc tức thì trên trình duyệt).
  - Trạng thái trống khi không có kết quả khớp bộ lọc: `"Không có mã giảm giá nào khớp bộ lọc."` kèm nút `"Xóa bộ lọc"`.
  - Trạng thái hiển thị trên từng dòng bảng, thẻ mobile và ngăn kéo chi tiết dùng `resolveVoucherDisplayBadge` (mã đã hết hạn hiện đúng `"Đã hết hạn"`, không hiện `"Đang hoạt động"`), đồng thời vẫn giữ `getRawVoucherStatusKey` cho thao tác `Tạm dừng` / `Kích hoạt lại` và kiểm `DELETED`.

### 1.3. Mục 3 — D5 và đổi tên trang Cài đặt trong `SellerProfileClient.tsx`
- Chỉ sửa đúng 2 chỗ trong **`web/src/app/(seller)/seller/profile/SellerProfileClient.tsx`**, **không đụng** khối `"Gợi ý trả lời AI"`:
  - Tiêu đề `PageHeader` đổi `"Hồ sơ cửa hàng"` → `"Cài đặt cửa hàng"`.
  - Khối `"Trả lời tự động khi ngoại tuyến"`: đổi tiêu đề thành `"Lời chào tự động"`, mô tả (cả cột trái và dòng mô tả công tắc) thành `"Gửi cho khách hàng khi bắt đầu một hội thoại mới."`, nhãn công tắc thành `"Bật lời chào tự động"`, `aria-label` thành `"Bật hoặc tắt lời chào tự động"`, placeholder thành `"Nhập lời chào khi khách hàng mở hội thoại mới..."`. Không đổi logic hay API.

### 1.4. Mục 4 — Chữ hiển thị trong các file của Swarm D
- `SellerPromotionsClient.tsx`:
  - `"đặt đơn"` → `"đặt hàng"` (`"Chỉ khách hàng chưa từng đặt hàng thành công tại cửa hàng..."`).
  - Hộp xác nhận xóa mã giảm giá: `"Bạn có chắc muốn xóa mã giảm giá {code}?"` → `"Xóa mã giảm giá {code}?"` (thân giữ nguyên nêu hậu quả, nút `Hủy` / `Xóa`).
  - Bỏ đại từ `"của bạn"` trong mô tả trống (`"...trên website cửa hàng."`).
  - Nhãn đơn vị tiền ở ô nhập liệu: `(VND)` → `(₫)` theo `glossary.md` / `giong-van.md` §8a.
  - Rút gọn nhãn nút vượt 4 chữ: `"Tạo chương trình giảm giá"` → `"Tạo chương trình"`, `"Xem tất cả khung giờ"` → `"Xem tất cả"`.
- `PromotionsDiscountProgramsTab.tsx`:
  - Hộp xác nhận kết thúc chương trình: `"Bạn có chắc muốn kết thúc chương trình “…”?"` → `"Kết thúc chương trình “…”?"`.
  - Nhãn ô nhập: `"Giá sau giảm (VND)"` → `"Giá sau giảm (₫)"`, nút `"Tạo chương trình giảm giá"` → `"Tạo chương trình"`.
- Khách hàng (`SellerCustomersClient.tsx`, `SellerCustomerDetailClient.tsx`, `customerUtils.ts`, `app/api/seller/customers/route.ts`, `app/api/seller/customers/[buyerId]/route.ts`):
  - Đổi toàn bộ ~25 chỗ `"tag"`/`"Tag"` hiển thị cho người dùng (nhãn cột, bộ lọc, placeholder, toast, SaveBar, `aria-label`, thông báo lỗi) sang `"nhãn"`/`"Nhãn"` (ví dụ: `"Nhãn"`, `"Ghi chú và nhãn"`, `"Lọc theo nhãn"`, `"Tất cả nhãn"`, `"Chưa gắn nhãn nào."`, `"Nhãn không đúng định dạng."`, `"Đã lưu ghi chú và nhãn khách hàng."`). Giữ nguyên tên biến, JSON key và query param `tag`/`tags`.
  - Bỏ đại từ `"của bạn"` ở trạng thái không tìm thấy khách hàng (`SellerCustomerDetailClient.tsx:275`).
  - Đổi `"số nguyên VND không âm"` → `"số nguyên không âm (₫)"` trong `customerUtils.ts` và `app/api/seller/customers/route.ts`.
- Đã quét kiểm tra toàn bộ file của D: 0 lỗi `"huỷ/xoá/khoá/hoá"`, 0 `"Bạn có chắc"`, 0 `"bạn"` xưng với người bán, 0 vi phạm `ui-unify` (`text-[..]`, `rounded-[..]`, `rounded-none`, mã hex).

## 2. File đã sửa và file mới

### File đã sửa (9 file, đều thuộc sở hữu Swarm D)
1. `web/src/features/seller/sellerServer.ts` (chỉ phần `loadFlashSales`)
2. `web/src/features/seller/SellerPromotionsClient.tsx`
3. `web/src/features/seller/PromotionsDiscountProgramsTab.tsx`
4. `web/src/features/seller/customers/SellerCustomersClient.tsx`
5. `web/src/features/seller/customers/SellerCustomerDetailClient.tsx`
6. `web/src/features/seller/customers/customerUtils.ts`
7. `web/src/app/api/seller/customers/route.ts`
8. `web/src/app/api/seller/customers/[buyerId]/route.ts`
9. `web/src/app/(seller)/seller/profile/SellerProfileClient.tsx` (chỉ 2 chỗ theo brief D)

### File mới (4 file, nằm trong thư mục sở hữu của Swarm D)
1. `web/src/app/(seller)/seller/promotions/promotionsHelpers.ts`
2. `web/src/app/(seller)/seller/promotions/promotionsHelpers.test.mjs`
3. `web/src/app/(seller)/seller/promotions/loadFlashSales.test.mjs`
4. `web/src/features/seller/customers/customerUtils.test.mjs`

## 3. Test mới

- **`web/src/app/(seller)/seller/promotions/promotionsHelpers.test.mjs`** (10 test):
  - `resolveFlashWindowStatus classifies missing, ENDED (including early-ended), expired, live, and upcoming windows` — tái hiện lỗi L4 khung không tải được bị rơi sang `upcoming` và khung kết thúc sớm (`status: "ENDED"`, `ends_at` còn ở tương lai) không nhận ra trạng thái `ended`.
  - `computeFlashSlotStats and formatFlashSlotSummary show 'Đã bán x/y' for ended windows and 'Còn n suất' for open windows` — tái hiện lỗi L4 khung đã kết thúc vẫn hiện `"Còn n suất"` thay vì `"Đã bán 1/3"`.
  - `buildSellerFlashRows reproduces L4: unloaded window becomes 'ended' + 'Khung giờ đã kết thúc' (never '#id' or 'upcoming')` — tái hiện lỗi L4 SKU khung 02/12 hiện `"Khung giờ #7abd4395"` + `upcoming` và xác nhận khung `"R2 kiểm thử Flash Sale 22h"` hiện `"Đã bán 1/3"`.
  - `buildFlashWindowTabs drops ENDED e2e windows without shop SKUs and keeps open windows + participated ended windows` — tái hiện lỗi L4 tab khung giờ hiện khung e2e đã kết thúc không có SKU của cửa hàng.
  - `mergeFlashSaleWindows deduplicates by ID preserving order` — kiểm khử trùng lặp khung giờ.
  - `resolveVoucherLifecycleStatus and resolveVoucherDisplayBadge classify every status accurately` — kiểm phân loại đủ 4 trạng thái C7 (`active`, `scheduled`, `expired`, `disabled`) từ `status`, `is_active`, `starts_at`, `ends_at`.
  - `countSellerVouchersByStatus tallies all tabs accurately` — kiểm số đếm từng tab mã giảm giá.
  - `filterSellerVouchers filters by each status tab and guarantees expired tab has no active vouchers` — kiểm lọc theo từng trạng thái và đảm bảo tab `"Đã hết hạn"` không lẫn mã đang chạy.
  - `filterSellerVouchers searches case-insensitively and accent-insensitively across code and name (including đ/Đ)` — kiểm tìm `"R2TEST"` ra đúng 1 mã, tìm có dấu và không dấu (gồm `đ`/`Đ`).
  - `parseVoucherFilterStatus and buildVoucherFilterSearchParams sync URL cleanly without clobbering other params` — kiểm đọc/ghi `?voucher_status=` và `?voucher_q=`.
- **`web/src/app/(seller)/seller/promotions/loadFlashSales.test.mjs`** (2 test):
  - `L4: loadFlashSales paginates all ACTIVE and UPCOMING pages (capped at 10) and only page 1 of ENDED` — tái hiện lỗi `loadFlashSales` cũ chỉ gọi 1 trang 50 khung gần nhất; xác nhận đọc hết các trang `ACTIVE`/`UPCOMING` và chỉ đọc trang 1 của `ENDED`.
  - `L4: loadFlashSales enforces 10-page safety cap and survives ENDED failure` — kiểm giới hạn an toàn 10 trang và không làm hỏng danh sách mở khi `ENDED` lỗi.
- **`web/src/features/seller/customers/customerUtils.test.mjs`** (1 test):
  - `customerUtils validation messages use 'nhãn' instead of 'tag' and '(₫)' instead of bare 'VND'` — kiểm toàn bộ câu báo lỗi trả ra dùng `"nhãn"` và `"(₫)"`.

## 4. Output lệnh kiểm

### 4.1. `npm run lint` & `npm run format:check` & `npm run check:data` (trong `web/`)
```text
=== LINT ===
> nexusmart-web@0.1.0 lint
> eslint .
LINT_EXIT=0

=== FORMAT ===
All matched files use Prettier code style!

=== CHECK:DATA ===
PASS  Editorial models, banners, category tiles, and workshop media exist
PASS  sanitizeNextPath blocks open-redirect vectors and preserves internal paths
PASS  tools/seed/data contract (categories, banned keywords, images, shops, activity)

ALL 12 DATA INTEGRITY CHECKS PASSED.
```

### 4.2. `npx tsc --noEmit -p .` (trong `web/`)
```text
=== TSC ===
TSC_EXIT=0
```

### 4.3. Unit test riêng của Swarm D (trong `web/`)
```text
✔ L4: loadFlashSales paginates all ACTIVE and UPCOMING pages (capped at 10) and only page 1 of ENDED
✔ L4: loadFlashSales enforces 10-page safety cap and survives ENDED failure
✔ L4: Flash Sale window status, slot stats, row pairing, and tab filtering (5/5)
✔ C7: Voucher lifecycle status classification, search, and URL params (5/5)
✔ UC-B22: POST /api/seller/vouchers forwards new_user_only and rejects non-boolean values
✔ UC-B22: PUT /api/seller/vouchers/[id] forwards new_user_only only when provided and rejects non-boolean
✔ customerUtils validation messages use 'nhãn' instead of 'tag' and '(₫)' instead of bare 'VND'
✔ UC-B22: canEditVoucherField and buildSellerVoucherUpdatePayload handle new_user_only
✔ UC-B22: chat voucher card metadata preserves new_user_only end-to-end
ℹ tests 17
ℹ suites 2
ℹ pass 17
ℹ fail 0
```

### 4.4. `npm run test:unit` toàn bộ `web/`
```text
ℹ tests 1270
ℹ pass 1266
ℹ fail 4
✖ failing tests:
test at scripts/w2-customers.test.mjs:249:3
✖ 7. Seller Customers pages, profile SaveBar, Order Detail link & glossary compliance
test at scripts/w2a-web.test.mjs:681:3
✖ 7. [Review #2] Label print links use BFF /api/shipping/labels/<tracking_code>, open new tab, and show Ctrl+P hint
test at scripts/w3b3-web-a8.test.mjs:565:3
✖ 4.2 SellerOrdersClient.tsx enforces server pagination, R5 clamp, R6 clean VI labels, R7 off-page polling & W1 PDF
test at src/features/seller/sellerTronBoHelpers.test.mjs:249:1
✖ S13: product CSV import mode validation and STOCK_BELOW_RESERVED localization
```

### 4.5. `NEXT_DIST_DIR=.next-knb-d lockf /tmp/nm-next-build.lock npm run build` (trong `web/`)
```text
 ✓ Compiled successfully in 10.7s
 ✓ Linting and checking validity of types
 ✓ Collecting page data
 ✓ Generating static pages (108/108)
 ✓ Collecting build traces
 ✓ Finalizing page optimization

├ ƒ /s/[host]                                            8.65 kB         273 kB
├ ƒ /s/[host]/products/[slug]                            6.55 kB         280 kB
├ ƒ /seller/customers                                    10.5 kB         252 kB
├ ƒ /seller/customers/[buyerId]                          9.89 kB         286 kB
├ ƒ /seller/profile                                      22.4 kB         298 kB
├ ƒ /seller/promotions                                   26.6 kB         305 kB
+ First Load JS shared by all                             103 kB
```
*(Exit code 0. Không hoàn nguyên `web/tsconfig.json` theo `contract.md` §4.)*

## 5. Việc chưa làm / chỗ ngoài phạm vi cần manager hoặc phiên khác xử lý

1. **`web/scripts/w2-customers.test.mjs:264`** *(ngoài phạm vi sở hữu của Swarm D)*: đang kiểm `assert.match(listClient, /Lọc theo tag/)`, thất bại sau khi Swarm D đổi `"Lọc theo tag"` → `"Lọc theo nhãn"` theo `d-khuyen-mai.md` §4. Cần manager cập nhật dòng này thành `/Lọc theo nhãn/`.
2. **`web/src/app/(seller)/seller/profile/page.tsx:16`** *(ngoài phạm vi sở hữu của Swarm D)*: `metadata.title` vẫn ghi `"Hồ sơ cửa hàng"`. Nên đồng bộ thành `"Cài đặt cửa hàng"` cùng với `PageHeader` trong `SellerProfileClient.tsx`.
3. **Test UI flow ngoài phạm vi `web/src/` bị ảnh hưởng bởi chuỗi chữ đã đổi** *(không tự sửa `tests/` theo `contract.md` §2)*:
   - `tests/ui-flows/journey.mjs:2580` (`textbox` name `"Tag"` → `"Nhãn"`), `:2584` & `:2614` (`button` name `"Xóa tag vip"` → `"Xóa nhãn vip"`), `:2621` (`combobox` name `"Lọc theo tag"` → `"Lọc theo nhãn"`).
   - `tests/ui-flows/seller.mjs:427` (`heading` level 1 `/Hồ sơ/i` trên `/seller/profile` → nay là `"Cài đặt cửa hàng"`).
4. **3 test thất bại còn lại trong `npm run test:unit` thuộc file của Swarm A & C** *(không tự sửa)*:
   - `web/scripts/w2a-web.test.mjs:722` (`SellerOrdersClient.tsx` bỏ gợi ý `Ctrl+P`, Swarm A).
   - `web/scripts/w3b3-web-a8.test.mjs:596` (`SellerOrdersClient.tsx` đổi `"In nhãn gộp PDF"` → `"In vận đơn gộp PDF"`, Swarm A).
   - `web/src/features/seller/sellerTronBoHelpers.test.mjs:266` (`SellerProductsHelpers.ts` đổi `"Tồn kho (stock)"` → `"Tồn kho"`, Swarm C).
5. **Tên thật của khung Flash Sale đã kết thúc cũ ngoài trang 1 `ENDED`**: theo `de-xuat.md` mục 8 (L4b), hiện backend chưa có API lấy khung giờ theo danh sách ID cho người bán, nên các khung ngoài trang 1 `ENDED` hiển thị `"Khung giờ đã kết thúc"` và trạng thái `"Đã kết thúc"`.
6. **`web/tsconfig.json`**: đã được Next.js tự thêm `.next-knb-d/types/**/*.ts` khi build; giữ nguyên để manager hoàn nguyên một lần trước khi commit theo `contract.md` §4.

## 6. Chữ mới chưa có trong glossary (chuyển phiên 5 chốt)

- **`nhãn`** *(thay cho `"tag"` ở CRM Khách hàng)*: `"Nhãn"`, `"Ghi chú và nhãn"`, `"Lọc theo nhãn"`, `"Tất cả nhãn"`, `"Chưa gắn nhãn nào."`, `"Xóa nhãn {tên}"`, `"Nhãn không đúng định dạng."`.
- **`Cài đặt cửa hàng`** *(tiêu đề trang `/seller/profile`, tương ứng mục menu `"Cài đặt"` ở đề xuất Q1)*.
- **`Lời chào tự động`** *(thay `"Trả lời tự động khi ngoại tuyến"` — phản ánh đúng hành vi gửi cho mọi hội thoại mới)*.
- **Nhãn trạng thái tab mã giảm giá**: `"Đang chạy"`, `"Sắp chạy"`, `"Đã hết hạn"`, `"Đã tắt"`.
- **Nhãn Flash Sale**: `"Khung giờ đã kết thúc"`, `"Suất bán"`, `"Đã kết thúc · Đã bán {x}/{y}"`.

## Vòng sửa 1 (theo review của manager)

### 1. Việc đã sửa
1. **`web/src/app/(seller)/seller/profile/SellerProfileClient.tsx:852`**: đổi dòng phụ `PageHeader` từ `"Quản lý thông tin cửa hàng, cài đặt vận chuyển, kho lấy hàng và trả lời tự động."` sang `"Quản lý thông tin cửa hàng, cài đặt vận chuyển, kho lấy hàng và lời chào tự động."` (khớp tiêu đề khối D5, không xưng `"bạn"`).
2. **`web/src/app/(seller)/seller/profile/page.tsx:16`** *(được giao thêm)*: đổi `metadata.title` từ `"Hồ sơ cửa hàng"` sang `"Cài đặt cửa hàng"` khớp `h1`. Không đổi bất kỳ dòng nào khác trong file.
3. **`web/scripts/w2-customers.test.mjs:264`** *(được giao thêm)*: đổi `assert.match(listClient, /Lọc theo tag/)` sang `assert.match(listClient, /Lọc theo nhãn/)`, giữ nguyên toàn bộ các kiểm tra còn lại.

### 2. Output lệnh kiểm (chạy trong `web/`, không chạy build)
```text
=== LINT ===
> nexusmart-web@0.1.0 lint
> eslint .
LINT_EXIT=0

=== FORMAT ===
> nexusmart-web@0.1.0 format:check
> prettier --check "src/**/*.{ts,tsx,css}"
All matched files use Prettier code style!
FORMAT_EXIT=0

=== W2-CUSTOMERS ===
✔ Wave 2-A web — Seller Customers pure utilities
✔ Wave 2-A web — BFF routes, pages & UI contract invariants
W2_EXIT=0

=== TEST:UNIT ===
ℹ tests 1270
ℹ suites 57
ℹ pass 1269
ℹ fail 1
✖ failing tests:
test at src/features/seller/sellerTronBoHelpers.test.mjs:249:1
✖ S13: product CSV import mode validation and STOCK_BELOW_RESERVED localization
  actual: 'Tồn kho', expected: 'Tồn kho (stock)'
```
- **0 lỗi thuộc Swarm D** ở cả `lint`, `format:check` và `test:unit`. Lỗi duy nhất còn lại (`src/features/seller/sellerTronBoHelpers.test.mjs:266`) thuộc phạm vi thay đổi của Swarm C.
- Hai mục 1 và 2 ở §5 bên trên (`w2-customers.test.mjs:264` và `profile/page.tsx:16`) đã xử lý xong ở vòng sửa này.

## Vòng sửa 3 – code review

### 1. Việc đã sửa
1. **`web/src/features/seller/SellerPromotionsClient.tsx`** (`replaceVoucherFilterUrl` và đồng bộ URL↔state):
   - Thay `router.replace(...)` trong `replaceVoucherFilterUrl` bằng `window.history.replaceState(null, "", nextUrl)` (đọc trực tiếp `window.location.search` để giữ nguyên các tham số query khác) — Next 15 đồng bộ `useSearchParams()` ngay, không kích hoạt vòng render server `force-dynamic`, tránh hoàn toàn lỗi ghi đè mất ký tự khi gõ liên tục.
   - Bổ sung effect đồng bộ URL→state (theo `voucher_status` và `voucher_q` từ `useSearchParams()`) có `lastWrittenUrlFilterRef` để bỏ qua echo từ chính lần `replaceState` vừa ghi, đồng thời đồng bộ đầy đủ khi dùng nút Back/Forward của trình duyệt hoặc điều hướng từ ⌘K. Dữ liệu vẫn tải qua BFF `/api` như cũ.
2. **Dời `promotionsHelpers.ts` và các file test khỏi thư mục route sang `features/seller/`**:
   - Dời `web/src/app/(seller)/seller/promotions/promotionsHelpers.ts` → `web/src/features/seller/promotionsHelpers.ts` (đổi type import sang `./sellerApiTypes`).
   - Dời `web/src/app/(seller)/seller/promotions/promotionsHelpers.test.mjs` → `web/src/features/seller/promotionsHelpers.test.mjs`.
   - Dời `web/src/app/(seller)/seller/promotions/loadFlashSales.test.mjs` → `web/src/features/seller/loadFlashSales.test.mjs`.
   - Xóa 3 file cũ trong `web/src/app/(seller)/seller/promotions/` và cập nhật import trong `web/src/features/seller/sellerServer.ts` và `web/src/features/seller/SellerPromotionsClient.tsx` sang `./promotionsHelpers`. Không còn phụ thuộc ngược từ `features/` sang `app/`.
3. **`web/src/features/seller/sellerServer.ts`** (`loadFlashSales`):
   - Khi nhánh tải `ENDED` bị lỗi, ghi log JSON mức `warn` qua `logServer("warn", "seller_flash_sales_ended_load_failed", { kind, code, trace_id })` từ `@/lib/server/errors` thay vì nuốt lỗi im lặng; không thêm UI mới.
   - Bổ sung kiểm tra `logServer` trong `web/src/features/seller/loadFlashSales.test.mjs` xác nhận sự kiện `seller_flash_sales_ended_load_failed` được ghi ở mức `warn` khi `ENDED` trả 503.

### 2. Output lệnh kiểm (chạy trong `web/`, không chạy build)
```text
$ npm run lint && npm run format:check && npm run test:unit
> eslint .
> prettier --check "src/**/*.{ts,tsx,css}"
All matched files use Prettier code style!
> node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test "src/**/*.test.mjs" "scripts/**/*.test.mjs"
ℹ tests 1275
ℹ suites 57
ℹ pass 1275
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 21124.000208
(exit code 0)

$ npx tsc --noEmit -p .
TSC_EXIT=0
```
