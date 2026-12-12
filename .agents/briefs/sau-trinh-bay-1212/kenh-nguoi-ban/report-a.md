# Báo cáo Swarm A — Phiên 3 (Kênh Người Bán), bước 5

- **Worktree:** `/Users/Apple/Document/nexusmart-kenh-nguoi-ban` (nhánh `feat/r2-kenh-nguoi-ban`)
- **Phạm vi:** Đơn hàng và Trả hàng/Hoàn tiền (`contract.md` §2, `a-don-hang.md`)

---

## 1. Việc đã làm theo từng mục của brief (`a-don-hang.md`)

### Mục 1 — L2: Hộp xác nhận trước khi chuẩn bị hàng loạt trên trang
- Tách hàm thuần vào `web/src/features/seller/sellerOrdersUi.ts`:
  - `selectConfirmableOrders`: chỉ giữ các đơn có `status === "CONFIRMED"` và không có `shipment_job_status` là `QUEUED`/`FAILED` (khớp `canSellerConfirmOrder`).
  - `getBulkConfirmButtonState`: trả nhãn `"Chuẩn bị {n} đơn"`, tự động khóa (`disabled: true`) khi trang rỗng, không có đơn `CONFIRMED` đủ điều kiện, hoặc đang xử lý.
  - `buildBulkConfirmDialogCopy`: sinh tiêu đề `"Chuẩn bị {n} đơn hàng?"`, thân `"{n} đơn Đã xác nhận trên trang này sẽ chuyển sang Đang chuẩn bị. Khách hàng sẽ nhận thông báo."`, nút chính `"Chuẩn bị hàng"`, nút phụ `"Hủy"`.
  - `formatBulkConfirmToast`: thông báo số đơn thành công, số đơn lỗi và mã các đơn lỗi (tối đa 5 mã + phần còn lại nếu vượt quá).
- Cập nhật `web/src/features/seller/SellerOrdersClient.tsx`:
  - Đổi nút chính ở `PageHeader` sang `"Chuẩn bị {n} đơn"` (khóa khi `n === 0`, đang tải hoặc ở chế độ `uiState`).
  - Bấm nút chỉ mở `AlertDialog` xác nhận; bấm `"Hủy"` hoặc đóng hộp thoại không gửi request nào.
  - Chỉ gọi vòng lặp `POST /api/seller/orders/{id}/confirm` khi bấm nút chính `"Chuẩn bị hàng"` trong `AlertDialog`; sau khi chạy xong hiện toast ghi rõ số đơn thành công, số đơn lỗi và mã đơn lỗi nếu có.
  - Kiểm tra thanh thao tác hàng loạt khi tích chọn đơn: hiện chỉ có "Tạo vận đơn hàng loạt" (giữ nguyên theo mục 8 Không làm), "In danh sách soạn hàng" và "In vận đơn gộp PDF", không có thao tác đổi trạng thái "Chuẩn bị hàng" riêng.

### Mục 2 — L6: Đơn đã hủy (và các trạng thái ngoài `PREPARING`/`SHIPPING`) không còn nút in vận đơn
- Thêm `canPrintShippingLabel(status, trackingCode)` và `collectPrintableBatchTrackingCodes(orders, maxItems)` vào `web/src/features/seller/sellerOrdersUi.ts`: chỉ trả `true` khi trạng thái là `PREPARING` hoặc `SHIPPING` và có `tracking_code` không rỗng.
- Áp dụng đầy đủ tại cả 5 điểm in vận đơn của người bán:
  1. Hàng bảng desktop trong `SellerOrdersClient.tsx`;
  2. Thẻ di động (`< 768 px`) trong `SellerOrdersClient.tsx`;
  3. Nút in vận đơn gộp PDF (`selectedTrackingCodes` dùng `collectPrintableBatchTrackingCodes`) trong `SellerOrdersClient.tsx`;
  4. Nút "In vận đơn" ở `SellerOrderDetailClient.tsx`;
  5. Nút "In vận đơn" ở `SellerOrderQuickDrawer.tsx`.

### Mục 3 — C2: Bộ lọc và thanh tab ở 390 px
- Đổi `filtersOpen` trong `SellerOrdersClient.tsx` khởi tạo ở `false` để server và client hydrate đồng nhất (không lệch hydration).
- Sau khi mount, dùng `window.matchMedia("(min-width: 768px)")`: mở sẵn từ 768 px trở lên (1440 px mở sẵn như cũ), giữ đóng mặc định ở màn hình hẹp hơn 768 px (390×844 hiện ngay thẻ đơn đầu tiên trong màn hình đầu).
- Thêm `countActiveOrderFilters` và `formatOrderFilterButtonLabel` trong `sellerOrdersUi.ts`; đổi nút biểu tượng thành nút `"Bộ lọc"` / `"Bộ lọc ({n})"` kèm `aria-expanded` và `aria-controls="seller-orders-filters"`.
- Thanh tab trong `IndexTable.tsx` (thuộc swarm C) đã có `overflow-x-auto` và `shrink-0 whitespace-nowrap` nên cuộn ngang mượt và không cắt ngắn chữ; bổ sung `scrollIntoView({ inline: "nearest", block: "nearest" })` cho tab đang chọn trong `SellerOrdersClient.tsx` để khi mở bằng URL `?status=...` ở 390 px tab đang chọn tự cuộn vào vùng nhìn thấy.

### Mục 4 — C3: Tách tab "Chờ thanh toán / Hủy / Trả"
- Tách tab `OTHER` thành 3 tab riêng biệt trong `SellerOrdersClient.tsx` và `sellerOrdersUi.ts`:
  - **"Chờ thanh toán"** (`PENDING_PAYMENT` → gửi `status=PENDING` lên BFF/gateway);
  - **"Đã hủy"** (`CANCELLED` → gửi `status=CANCELLED`);
  - **"Trả hàng/Hoàn tiền"** (`RETURNS` → gửi `statuses=RETURN_REQUESTED,RETURNED`), có thanh đầu tab kèm liên kết `"Xem yêu cầu trả hàng/hoàn tiền"` trỏ tới `/seller/returns`.
- Cập nhật và tách `mapStatusParamToFilter`, `buildSellerOrdersApiQuery`, `aggregateSellerOrderTabCounts`, `findUnmappedOrderStatuses` sang `sellerOrdersUi.ts`:
  - Hỗ trợ đủ các tham số URL cũ và mới theo `contract.md` §3: `CONFIRMED`, `PREPARING`, `SHIPPING`, `DONE`/`DELIVERED`/`COMPLETED`, `cho_xac_nhan`, `dang_chuan_bi`, `dang_giao`, `PENDING_PAYMENT` (và `PENDING`), `RETURNS` (và `RETURN_REQUESTED`/`RETURNED`), `OTHER`/`tra_huy`/`CANCELLED` → mở tab "Đã hủy".
- **Đối chiếu đủ trạng thái từ `status_counts`:** đối chiếu `proto/nexusmart/order/v1/order.proto` (`enum OrderStatus`) và `services/gateway/internal/router/handlers_order.go:491-514` (`parseOrderStatus`): backend chỉ có đúng 9 trạng thái hợp lệ (`PENDING`, `CONFIRMED`, `PREPARING`, `SHIPPING`, `DELIVERED`, `COMPLETED`, `CANCELLED`, `RETURN_REQUESTED`, `RETURNED`; các trạng thái cũ `RETURN_APPROVED`/`RETURN_REJECTED`/`RETURNING`/`REFUNDED` đã được chuyển đổi trong `services/order/migrations/0008_returns_and_lifecycle.sql`). Cả 9/9 trạng thái đều ánh xạ 1-1 vào đúng 7 tab trạng thái (0 trạng thái bị sót), nên tổng số trên 7 tab trạng thái luôn bằng đúng tab "Tất cả".

### Mục 5 — C4: Lý do hủy đơn chọn từ danh sách (`RadioGroup`)
- Thêm `SELLER_CANCEL_REASON_OPTIONS` (5 lựa chọn), `buildSellerCancelReason`, `validateSellerCancelReason` vào `sellerOrdersUi.ts`:
  1. `"Hết hàng"`
  2. `"Khách hàng yêu cầu hủy"`
  3. `"Không liên lạc được khách hàng"`
  4. `"Sai giá hoặc sai thông tin sản phẩm"`
  5. `"Lý do khác"` (`OTHER`)
- Cập nhật form hủy trong `SellerOrderDetailClient.tsx`:
  - Dùng `RadioGroup` + `RadioGroupItem` sẵn có từ `@/components/ui/radio-group`.
  - Có ô `"Ghi chú thêm"` (không bắt buộc); khi chọn `"Lý do khác"` đổi nhãn thành `"Lý do"` và bắt buộc nhập tối thiểu 3 ký tự.
  - Chuỗi gửi `POST /api/seller/orders/{id}/cancel` giữ nguyên API: `"<lựa chọn>"`, hoặc `"<lựa chọn>: <ghi chú>"`, riêng `"Lý do khác"` gửi đúng phần ghi chú; cắt tối đa 500 ký tự.
  - Chưa chọn lý do thì nút `"Xác nhận hủy đơn"` bị khóa (`disabled={busy || !cancelChoice}`).
  - Hủy bằng lý do có sẵn giữ đúng 3 click (`Hủy đơn hàng` → chọn 1 lý do → `Xác nhận hủy đơn`).
- Kiểm tra `SellerOrderQuickDrawer.tsx`: ngăn kéo xem nhanh hiện không có form hủy đơn nên không cần nhân bản.

### Mục 6 — C6 (phần đơn hàng): Đọc và đồng bộ `?q=`
- Đọc `?q=` khi mở trang `/seller/orders?q=...` vào `queryInput` và `debouncedQuery`, kích hoạt `loadOrders` ngay với `keyword=<giá trị>`.
- Lắng nghe thay đổi `searchParams` (`q`, `status`) để hỗ trợ chuyển từ `⌘K` khi đang đứng sẵn ở `/seller/orders`.
- Khi gõ vào ô tìm (sau debounce 250 ms), đổi tab hoặc xóa bộ lọc, cập nhật URL bằng `router.replace(nextUrl, { scroll: false })` (không tạo thêm mục lịch sử trình duyệt).

### Mục 7 — Chữ (glossary, `giong-van.md`, `kiem-ke-chu.md` §B.2 & §C.3)
- `SellerOrderDetailClient.tsx`: `"In nhãn (Ctrl+P)"` → `"In vận đơn"`, bỏ `Ctrl+P` trong `title`, `"Thông tin yêu cầu trả hàng"` → `"Thông tin yêu cầu trả hàng/hoàn tiền"`, `"hồ sơ trả hàng"` → `"yêu cầu trả hàng/hoàn tiền"`, bỏ xưng `"bạn"`/`"của bạn"` ở thông báo lỗi/banner/empty state.
- `SellerOrderQuickDrawer.tsx`: `"In nhãn vận đơn"` → `"In vận đơn"`.
- `SellerOrdersClient.tsx`: `"In nhãn"` → `"In vận đơn"`, `"In nhãn gộp PDF (...)"` → `"In vận đơn gộp PDF (...)"`, toast & tên tệp tải về đổi từ `"nhãn"` sang `"phiếu vận đơn"`, bỏ `Ctrl+P` trong `title`, bỏ `"bạn"` trong toast tạo vận đơn chờ.
- `SellerReturnsClient.tsx`: đồng nhất `"trả hàng/hoàn tiền"` ở các dòng 564, 575, 576, 584, 585, 616, 625, 626; `"In nhãn trả hàng"` → `"In vận đơn trả hàng"` (bỏ `Ctrl+P` trong `title`); `"Yêu cầu trả hàng về"` → `"Yêu cầu gửi hàng về"` (đúng bản cập nhật 12/12 của phiên 5 trong `a-don-hang.md`) kèm câu mô tả đầy đủ ngay trên nhóm nút.
- `sellerApiTypes.ts`: `"Đã duyệt trả hàng"` / `"Từ chối trả hàng"` và mô tả → `"trả hàng/hoàn tiền"`; bỏ `"Bạn"` ở mô tả `FAILED`.
- `types.ts`: `"Đã duyệt trả hàng"` / `"Từ chối trả hàng"` → `"trả hàng/hoàn tiền"`; `"Gói Tiêu chuẩn"` / `"Gói Giao nhanh"` → `"Gói tiêu chuẩn"` / `"Gói giao nhanh"`.
- `sellerHelpers.test.mjs`: cập nhật 3 assertion nhãn trạng thái `RETURN_APPROVED`/`RETURN_REJECTED` khớp `sellerApiTypes.ts` và `types.ts`.
- `app/api/seller/orders/picking-list/route.ts`: `"danh sách nhặt hàng"` → `"danh sách soạn hàng"`.
- `app/api/seller/orders/[id]/evidence/[name]/route.ts`: `"Bạn không có quyền xem ảnh bằng chứng này."` → `"Không có quyền xem ảnh bằng chứng này."`.
- Kiểm tra `ui-unify` trên toàn bộ tệp TSX của Swarm A: `text-[..] = 0`, `rounded-[..]/rounded-none = 0`, `(leading|tracking|font)-[..] = 0`, `#hex = 0`, `var(--home|site|stage) = 0`, arbitrary size/spacing = `0`.

### Mục 8 — Không làm
- Không đổi luồng tạo vận đơn hay thứ tự nút `"Chuẩn bị hàng"` / `"Tạo vận đơn"`.
- Không thêm sắp xếp danh sách đơn hàng.
- Không sửa `web/src/components/ui/**`, `web/src/components/app/IndexTable.tsx`, `web/src/lib/a8-types.ts`, `tests/**`, `web/scripts/**`, hay bất kỳ tệp nào ngoài phạm vi Swarm A.

---

## 2. File đã sửa và file mới tạo

**File mới tạo (2):**
- `web/src/features/seller/sellerOrdersUi.ts`
- `web/src/features/seller/sellerOrdersUi.test.mjs`

**File đã sửa (9):**
- `web/src/features/seller/SellerOrdersClient.tsx`
- `web/src/features/seller/SellerOrderDetailClient.tsx`
- `web/src/features/seller/SellerOrderQuickDrawer.tsx`
- `web/src/features/seller/SellerReturnsClient.tsx`
- `web/src/features/seller/sellerApiTypes.ts`
- `web/src/features/seller/types.ts`
- `web/src/features/seller/sellerHelpers.test.mjs`
- `web/src/app/api/seller/orders/picking-list/route.ts`
- `web/src/app/api/seller/orders/[id]/evidence/[name]/route.ts`

*(Lưu ý: `web/tsconfig.json` tự được Next.js cập nhật khi chạy `NEXT_DIST_DIR=.next-knb-a npm run build`; giữ nguyên không tự hoàn nguyên theo `contract.md` §4.)*

---

## 3. Test mới (`web/src/features/seller/sellerOrdersUi.test.mjs` — 13 test)

| Tên test | Tái hiện / kiểm chứng |
|---|---|
| `L2: selectConfirmableOrders only includes CONFIRMED orders without active shipment jobs` | L2: loại bỏ đơn không ở `CONFIRMED` hoặc đang có `shipment_job_status` là `QUEUED`/`FAILED` |
| `L2: getBulkConfirmButtonState locks button on empty page or when no CONFIRMED orders exist` | L2: khóa nút khi trang rỗng (`0` đơn) hoặc không có đơn `CONFIRMED` hợp lệ |
| `L2: buildBulkConfirmDialogCopy and formatBulkConfirmToast follow approved Vietnamese copy` | L2: đúng câu chữ `AlertDialog` và toast báo số đơn thành công, số đơn lỗi kèm mã đơn lỗi |
| `L6: canPrintShippingLabel returns true only for PREPARING and SHIPPING with tracking code` | L6: tái hiện lỗi đơn `CANCELLED` (và `PENDING`, `CONFIRMED`, `DELIVERED`, `COMPLETED`, `RETURN_REQUESTED`, `RETURNED`…) có mã vận đơn vẫn hiện nút in |
| `L6: collectPrintableBatchTrackingCodes excludes CANCELLED/DELIVERED/RETURNED orders and deduplicates` | L6: nút in gộp PDF chỉ gom mã vận đơn của đơn `PREPARING`/`SHIPPING` |
| `C2: countActiveOrderFilters and formatOrderFilterButtonLabel count active collapsible filters` | C2: đếm bộ lọc đang bật và định dạng `"Bộ lọc"` / `"Bộ lọc (n)"` |
| `C3: mapStatusParamToFilter supports all current, legacy, and new URL status params` | C3: mọi giá trị `?status=` cũ/mới (`PENDING_PAYMENT`, `RETURNS`, `OTHER`/`tra_huy`/`CANCELLED` → `CANCELLED`, alias tiếng Việt…) |
| `C3: buildSellerOrdersApiQuery maps new tabs to real gateway status/statuses params` | C3: ánh xạ `PENDING_PAYMENT` → `status=PENDING`, `RETURNS` → `statuses=RETURN_REQUESTED,RETURNED`, `CANCELLED` → `status=CANCELLED`, kèm `keyword` |
| `C3: aggregateSellerOrderTabCounts partitions all 9 proto OrderStatus values with sum === all` | C3: đối chiếu tổng 7 tab trạng thái bằng đúng tab "Tất cả" trên đủ 9 trạng thái `OrderStatus` |
| `C4: SELLER_CANCEL_REASON_OPTIONS defines all 5 required choices` | C4: đủ 5 lựa chọn lý do hủy đơn đúng câu chữ |
| `C4: buildSellerCancelReason formats preset, preset+note, OTHER, and slices cleanly at 500 chars` | C4: ghép chuỗi lý do + ghi chú, riêng `OTHER` chỉ gửi ghi chú, cắt đúng 500 ký tự, kiểm độ dài tối thiểu 3 ký tự |
| `C6: readOrderQueryParam and buildSellerOrdersUrl sync ?q= and ?status= without dropping unrelated params` | C6: đọc `?q=` và xây URL cho `router.replace` không làm mất tham số khác |
| `Component wiring: L2 AlertDialog, L6 label guard, C2 responsive filters, C3 split tabs, C4 RadioGroup, C6 URL sync, and copy` | Kiểm nối dây trong 4 component TSX của Swarm A và chặn hồi quy `"In nhãn"`, `"Ctrl+P"`, `"Chờ thanh toán / Hủy / Trả"`, `"Yêu cầu trả hàng về"` |

---

## 4. Output lệnh kiểm

### 4.1. `npm run lint` & `npm run format:check` (toàn cây `web/` và riêng file Swarm A)
- `npm run lint` → **thoát 0**, 0 lỗi/cảnh báo.
- `npm run format:check` → **thoát 0**, `All matched files use Prettier code style!`.
- Kiểm lại riêng 11 file Swarm A (`npx eslint ... && npx prettier --check ...`):
```text
Checking formatting...
...All matched files use Prettier code style!
```

### 4.2. `npm run test:unit`
- Chạy riêng 5 file test thuộc Swarm A (`sellerOrdersUi.test.mjs`, `sellerHelpers.test.mjs`, `sellerReturnExchangeHelpers.test.mjs`, `sellerReturns.test.mjs`, `b09-returns-evidence.route.test.mjs`):
```text
ℹ tests 60
ℹ suites 0
ℹ pass 60
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 369.725959
```
- Chạy toàn bộ `npm run test:unit` (gồm cả `scripts/*.test.mjs` và file của các swarm khác chạy song song):
```text
ℹ tests 1270
ℹ suites 57
ℹ pass 1264
ℹ fail 6
ℹ duration_ms 11030.82275
```
Chi tiết 6 test thất bại đều nằm **ngoài phạm vi file Swarm A được sửa** (xem mục 5 bên dưới).

### 4.3. `npm run check:data`
```text
PASS  sanitizeNextPath blocks open-redirect vectors and preserves internal paths
PASS  tools/seed/data contract (categories, banned keywords, images, shops, activity)

ALL 12 DATA INTEGRITY CHECKS PASSED.
```

### 4.4. `NEXT_DIST_DIR=.next-knb-a lockf /tmp/nm-next-build.lock npm run build`
```text
 ✓ Compiled successfully in 27.7s
 ✓ Linting and checking validity of types
 ✓ Generating static pages (108/108)
 ✓ Collecting build traces
 ✓ Finalizing page optimization

├ ƒ /s/[host]                                            8.65 kB         273 kB
├ ƒ /s/[host]/products/[slug]                            6.55 kB         280 kB
├ ƒ /seller/orders                                       14.9 kB         302 kB
├ ƒ /seller/orders/[id]                                    12 kB         299 kB
├ ƒ /seller/returns                                      14.2 kB         297 kB
+ First Load JS shared by all                             103 kB
```

---

## 5. Việc chưa làm / file ngoài phạm vi cần cập nhật

Không có hạng mục nào của brief A bị bỏ sót. Các file **ngoài quyền sửa của Swarm A** cần manager/phiên tương ứng cập nhật đồng bộ với thay đổi chữ & tab đã duyệt:

1. **Test cũ khẳng định chuỗi đã đổi bởi Swarm A (cấm tự sửa theo `contract.md` §2):**
   - `web/scripts/w2a-web.test.mjs:722`: đang kiểm `assert.ok(src.includes("Ctrl+P"))` trên `SellerOrdersClient.tsx`, `SellerOrderDetailClient.tsx`, `SellerReturnsClient.tsx` — mâu thuẫn với `contract.md` §1 ("không kèm phím tắt") và `a-don-hang.md` §7 (bỏ `Ctrl+P`).
   - `web/scripts/w3b3-web-a8.test.mjs:596`: đang kiểm `assert.ok(src.includes("In nhãn gộp PDF"))` trên `SellerOrdersClient.tsx` — cần đổi sang `"In vận đơn gộp PDF"` theo `a-don-hang.md` §7.
   - `tests/ui-flows/seller.mjs:84`: đang kiểm tab `/Chờ thanh toán \/ Hủy \/ Trả/i` — cần cập nhật sang 3 tab mới `Chờ thanh toán`, `Đã hủy`, `Trả hàng/Hoàn tiền` (C3).
2. **Lỗi trong `npm run test:unit` thuộc các swarm khác chạy song song (Swarm A không đụng):**
   - `web/scripts/w2-customers.test.mjs:249` (Swarm D đổi `"Lọc theo tag"` → `"Lọc theo nhãn"`).
   - `web/scripts/w3a-web.test.mjs:880` (`ProductFormView.tsx`, Swarm C).
   - `web/src/features/seller/sellerDedupe.test.mjs:584` (`app/(seller)/seller/products/page.tsx`, Swarm C).
   - `web/src/features/seller/sellerTronBoHelpers.test.mjs:249` (`SellerProductsHelpers.ts` đổi `"Tồn kho (stock)"` → `"Tồn kho"`, Swarm C).
3. **File dùng chung ngoài phạm vi Swarm A còn câu chữ cũ liên quan đơn hàng:**
   - `web/src/lib/a8-types.ts:773`: `FORBIDDEN: "Đơn hàng không thuộc cửa hàng của bạn"` (còn xưng `"của bạn"` với người bán).
   - `web/src/app/api/shipping/labels/batch/route.ts:58`: `"in nhãn gộp"` (thuộc phiên 4 theo `kiem-ke-chu.md:137`).

---

## 6. Chữ mới / chuỗi hiển thị đề nghị chuyển phiên 5 rà vào glossary

- **Danh sách 5 lý do hủy đơn (C4):**
  - `"Hết hàng"`
  - `"Khách hàng yêu cầu hủy"`
  - `"Không liên lạc được khách hàng"`
  - `"Sai giá hoặc sai thông tin sản phẩm"`
  - `"Lý do khác"`
  - Nhãn ô ghi chú: `"Ghi chú thêm"` (mặc định) / `"Lý do"` (khi chọn `"Lý do khác"`).
- **Nhãn nút & hộp xác nhận chuẩn bị hàng loạt (L2):**
  - Nút chính: `"Chuẩn bị {n} đơn"`
  - Hộp xác nhận: tiêu đề `"Chuẩn bị {n} đơn hàng?"`, thân `"{n} đơn Đã xác nhận trên trang này sẽ chuyển sang Đang chuẩn bị. Khách hàng sẽ nhận thông báo."`, nút chính `"Chuẩn bị hàng"`, nút phụ `"Hủy"`.
  - Toast kết quả: `"Đã chuẩn bị {ok} đơn."` (khi không có đơn lỗi) / `"Đã chuẩn bị {ok} đơn, {fail} đơn lỗi ({mã đơn})."` (khi có đơn lỗi).
- **Bộ lọc & tab đơn hàng (C2, C3):**
  - Nút bộ lọc: `"Bộ lọc"` / `"Bộ lọc ({n})"`
  - Dải đầu tab `Trả hàng/Hoàn tiền`: `"Xử lý phản hồi, nhận hàng trả và khiếu nại tại mục Trả hàng/Hoàn tiền."` + liên kết `"Xem yêu cầu trả hàng/hoàn tiền"`.
- **Thanh chọn nhiều & phản hồi trả hàng (L6, §7):**
  - Bộ đếm trên thanh chọn nhiều: `"({x}/{y} đơn in được vận đơn)"` và toast `"Các đơn đã chọn chưa có vận đơn đủ điều kiện in."`
  - Mô tả nút `"Yêu cầu gửi hàng về"` trong `SellerReturnsClient.tsx`: `"Chọn Yêu cầu gửi hàng về để chấp nhận yêu cầu và tạo phiếu vận đơn cho khách hàng gửi trả hàng về cửa hàng."`

---

## 7. Vòng sửa 1 (theo review của manager)

### Đã sửa (3 việc)
1. **`web/src/features/seller/sellerOrdersUi.ts` (`formatBulkConfirmToast`) & `web/src/features/seller/sellerOrdersUi.test.mjs`:**
   - Khi số đơn lỗi bằng `0` (kể cả mảng rỗng hoặc chỉ chứa khoảng trắng), toast chỉ trả `"Đã chuẩn bị {n} đơn."` (bỏ `"(0 đơn lỗi)"`).
   - Chỉ nối phần lỗi `"Đã chuẩn bị {ok} đơn, {fail} đơn lỗi ({mã đơn})."` khi `failCount > 0`.
   - Cập nhật unit test trong `sellerOrdersUi.test.mjs` kiểm chứng đầy đủ cả hai nhánh (0 lỗi và > 0 lỗi).
2. **`web/scripts/w2a-web.test.mjs` (test 7, dòng ~681–742):**
   - Bỏ kiểm tra chuỗi `"Ctrl+P"` cũ (đã loại bỏ có chủ đích theo `giong-van.md` §3: nút không kèm phím tắt) mà không xóa kiểm tra hành vi thật:
     - Giữ kiểm tra `buildShippingLabelHref`, cấm link trực tiếp `label_url`, và bổ sung kiểm tra `target="_blank"` + `rel="noopener noreferrer"` trên cả 5 file.
     - Với 3 file người bán (`SellerOrdersClient.tsx`, `SellerOrderDetailClient.tsx`, `SellerReturnsClient.tsx`): kiểm tra nhãn `"In vận đơn"`, tooltip `"Mở phiếu vận đơn"` và khẳng định không rò `"Ctrl+P"`.
     - Giữ nguyên kiểm tra `AdminReturnsClient.tsx` (phiên 6) và kiểm tra `"phiếu vận đơn"` ở `OrderDetailClientView.tsx` (phiên 4).
3. **`web/scripts/w3b3-web-a8.test.mjs` (test 4.2, dòng 596):**
   - Đổi assertion `"In nhãn gộp PDF"` → `"In vận đơn gộp PDF"` khớp nhãn UI hiện tại ở `SellerOrdersClient.tsx`.

### File sửa thêm ở vòng 1
- `web/src/features/seller/sellerOrdersUi.ts`
- `web/src/features/seller/sellerOrdersUi.test.mjs`
- `web/scripts/w2a-web.test.mjs`
- `web/scripts/w3b3-web-a8.test.mjs`

### Kết quả lệnh kiểm (không build)
- `npm run lint` → **thoát 0** (0 lỗi/cảnh báo).
- `npm run format:check` → **thoát 0** (`All matched files use Prettier code style!`).
- Chạy riêng 7 file test (toàn bộ Swarm A + `scripts/w2a-web.test.mjs` + `scripts/w3b3-web-a8.test.mjs`):
```text
ℹ tests 90
ℹ suites 9
ℹ pass 90
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 579.70175
```
- `npm run test:unit` toàn cây `web/`: **0 lỗi thuộc Swarm A** (cả 2 test cũ `w2a-web.test.mjs` và `w3b3-web-a8.test.mjs` đều xanh):
```text
ℹ tests 1271
ℹ suites 57
ℹ pass 1270
ℹ fail 1
ℹ duration_ms 42707.904625

✖ failing tests:
test at src/features/assistant/assistant.test.mjs:954:1
✖ renderAssistantMarkdown runs in linear time (< 500ms) on 20,000-char adversarial ReDoS inputs
```
*(1 lỗi duy nhất nằm ở `src/features/assistant/assistant.test.mjs:954` thuộc phiên 2 — vượt ngưỡng 500 ms do tải CPU song song, không liên quan phạm vi Swarm A.)*

---

## 8. Vòng sửa 2 – L-20

### Việc đã làm
- **`web/src/app/(seller)/seller/finance/page.tsx`:**
  - Đổi `loadSellerOrders(100)` → `loadSellerOrders(100, 1, true)` để lấy `status_counts` mà không thêm API backend.
  - Trích xuất số đơn `COMPLETED` thật qua `extractCompletedOrderCount(ordersRes.data?.status_counts)` và truyền `completedTotal` cùng `initialOrdersTotal={ordersRes.data?.total}` xuống `SellerFinanceClient`.
- **`web/src/features/seller/SellerFinancePayoutHelpers.ts`:**
  - Thêm hàm thuần `extractCompletedOrderCount(statusCounts)` đọc đúng tổng số đơn `COMPLETED` từ `status_counts` (trả `null` khi thiếu/rỗng để phân biệt lỗi tải với giá trị `0`).
  - Thêm hàm thuần `resolveSellerTotalEarnedHint({ orders, completedTotal, ordersTotal })`:
    - Nếu `completedTotal` có thật và mọi đơn hoàn tất nằm trong mẫu (`sample.orderCount === completedTotal`): giữ nguyên dòng `"Chiết khấu & phí ({n} đơn hoàn tất): {tiền}"`.
    - Nếu mẫu thiếu (`completedTotal > sample.orderCount`, ví dụ mẫu 100 đơn có 10 `COMPLETED` nhưng `completedTotal = 56`): không hiện tổng phí tính trên mẫu, chỉ hiện `"{completedTotal} đơn hoàn tất"` đúng số thật, không kèm số tiền.
    - Nếu `completedTotal === 0`: trả dòng mặc định `"Tổng tiền từ các đơn hoàn tất đã ghi sổ"`.
    - Nếu không có `status_counts` (`completedTotal == null`): giữ hành vi cũ khi mẫu đủ (`ordersTotal <= orders.length`), nhưng khi mẫu bị cắt (`ordersTotal > orders.length`) thì trả dòng mặc định, không khẳng định sai số lượng hay tổng phí mẫu.
- **`web/src/features/seller/SellerFinanceClient.tsx`:**
  - Bổ sung prop tùy chọn `completedTotal` và `initialOrdersTotal`; thay phép hiển thị cũ ở thẻ `"Tổng thu tích lũy"` bằng `resolveSellerTotalEarnedHint({ orders: initialOrders, completedTotal, ordersTotal: initialOrdersTotal })`.
- **`web/src/features/seller/SellerFinancePayoutHelpers.test.mjs`:**
  - Thêm 2 unit test mới:
    - `L-20: extractCompletedOrderCount reads exact COMPLETED count from status_counts and distinguishes missing breakdown`
    - `L-20: resolveSellerTotalEarnedHint hides partial fee sum when 100-order sample misses COMPLETED orders and keeps full-sample summary` (tái hiện đúng ca mẫu 100 đơn có 10 `COMPLETED` với `completedTotal = 56` → `"56 đơn hoàn tất"`, không hiện tổng phí; nhánh đủ mẫu; nhánh `completedTotal = 0`; nhánh thiếu `status_counts` khi `ordersTotal > orders.length` và khi đủ mẫu; cùng kiểm tra nối dây `page.tsx` + `SellerFinanceClient.tsx`).

### File sửa thêm ở vòng 2
- `web/src/app/(seller)/seller/finance/page.tsx`
- `web/src/features/seller/SellerFinanceClient.tsx`
- `web/src/features/seller/SellerFinancePayoutHelpers.ts`
- `web/src/features/seller/SellerFinancePayoutHelpers.test.mjs`

### Kết quả lệnh kiểm (không build)
- `npm run lint` → **thoát 0** (0 lỗi/cảnh báo).
- `npm run format:check` → **thoát 0** (`All matched files use Prettier code style!`).
- `npm run test:unit` → **thoát 0**, toàn cây `web/` xanh 100%:
```text
ℹ tests 1273
ℹ suites 57
ℹ pass 1273
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 19987.697
```
- Kiểm tra kiểu trên 3 file tài chính (`npx tsc --noEmit -p .`): **0 lỗi**.

---

## 9. Vòng sửa 3 – code review

### Việc đã làm (4 mục)
1. **Phản chiếu URL không đi vòng server (`window.history.replaceState`):**
   - Trong `web/src/features/seller/SellerOrdersClient.tsx`, thêm `syncUrlParams` gọi `window.history.replaceState(null, "", nextUrl)` (đọc `window.location.search` mới nhất để tránh lệch state đồng bộ) thay cho `router.replace` ở cả 3 vị trí chỉ phản chiếu bộ lọc/tìm kiếm lên URL: debounce ô tìm (`q`), chuyển tab trạng thái (`status`), xóa bộ lọc (`handleResetFilters`), và đồng bộ khi đổi `channelFilter` (`sales_channel`).
   - Giữ nguyên các `useEffect` đồng bộ chiều URL → state cho nút Back/Forward và điều hướng từ `⌘K`; dữ liệu vẫn tải qua BFF `/api/seller/orders` như cũ, không còn race ghi đè ô nhập do RSC `force-dynamic` về trễ.
2. **Thứ tự toast ở `handleConfirmPagePending`:**
   - Gọi `showToast(formatBulkConfirmToast({ succeededCount, failedOrderCodes }))` **trước** bước tải lại, và bọc `await loadOrders(); router.refresh();` trong `try/catch` riêng để lỗi tải lại không bao giờ nuốt mất toast kết quả.
3. **Đồng bộ chiều URL → `channelFilter` cho `sales_channel`:**
   - Thêm `urlChannelParam` + `lastUrlChannelRef` và `useEffect` đồng bộ `sales_channel` từ `searchParams` vào `channelFilter` (kèm đặt lại `page = 1`), tương tự `q` và `status`; đồng thời phản chiếu `salesChannel` lên URL khi đổi bộ lọc kênh bán hoặc xóa bộ lọc.
4. **Alias `?status=OTHER`:**
   - Trong `web/src/features/seller/sellerOrdersUi.ts`, đổi `mapStatusParamToFilter("OTHER")` (không phân biệt hoa/thường) từ `"CANCELLED"` sang `"all"` vì tab `OTHER` cũ gộp cả 3 nhóm (Chờ thanh toán, Đã hủy, Trả hàng/Hoàn tiền). Giữ `"tra_huy"` / `"CANCELLED"` → `"CANCELLED"`.
   - Cập nhật unit test trong `web/src/features/seller/sellerOrdersUi.test.mjs` cho `mapStatusParamToFilter("OTHER") === "all"`, thứ tự `showToast` trước `await loadOrders()`, đồng bộ `sales_channel` và khẳng định dùng `window.history.replaceState` (không còn `router.replace`).

### File đã sửa ở vòng 3
- `web/src/features/seller/SellerOrdersClient.tsx`
- `web/src/features/seller/sellerOrdersUi.ts`
- `web/src/features/seller/sellerOrdersUi.test.mjs`

### Kết quả lệnh kiểm (không build)
- `npm run lint` → **thoát 0** (0 lỗi/cảnh báo).
- `npm run format:check` → **thoát 0** (`All matched files use Prettier code style!`).
- `npx tsc --noEmit -p .` lọc theo `SellerOrdersClient.tsx` & `sellerOrdersUi.ts` → **0 lỗi** (`TSC_CLEAN_ORDERS`).
- Toàn bộ 8 file test thuộc Swarm A (`sellerOrdersUi`, `sellerHelpers`, `sellerReturnExchangeHelpers`, `sellerReturns`, `SellerFinancePayoutHelpers`, `b09-returns-evidence.route`, `w2a-web`, `w3b3-web-a8`): **100/100 xanh (0 lỗi)**.
- `npm run test:unit` toàn cây `web/`: **1274/1275 xanh** — **0 lỗi thuộc Swarm A** (1 lỗi duy nhất là `src/features/assistant/assistant.test.mjs:954` thuộc phiên 2 bị vượt ngưỡng thời gian 500 ms khi chạy tải CPU song song; cùng test này đã xanh ở lượt chạy trước khi máy ít tải).
- **Ponytail-review:** xóa `findUnmappedOrderStatuses` (hàm chỉ test gọi) trong `sellerOrdersUi.ts` cùng assertions tương ứng trong `sellerOrdersUi.test.mjs`; `npm run lint && npm run format:check && npm run test:unit` xanh **1275/1275**.

---

## 10. Vòng sửa 5 – trình duyệt

### Việc đã làm
- **`web/src/features/seller/sellerOrdersUi.ts` (`getBulkConfirmButtonState`):** bổ sung thuộc tính `visible: count > 0` vào `BulkConfirmButtonState`.
- **`web/src/features/seller/SellerOrdersClient.tsx`:** chỉ render nút chính `"Chuẩn bị {n} đơn"` ở `PageHeader` khi `bulkConfirmBtn.visible && !uiState` (trả `null` khi số đơn `CONFIRMED` đủ điều kiện trên trang = 0, không render nút `"Chuẩn bị 0 đơn"` bị khóa chiếm chỗ đầu trang ở 390 px). Khi `count > 0` giữ nguyên nút và hộp thoại `AlertDialog` xác nhận như cũ.
- **`web/src/features/seller/sellerOrdersUi.test.mjs`:** cập nhật test `getBulkConfirmButtonState` kiểm chứng `visible: false` khi rỗng/không có đơn đủ điều kiện, `visible: true` khi `count > 0` (gồm cả trạng thái `busy = true`), và kiểm nối dây `bulkConfirmBtn.visible` trong `SellerOrdersClient.tsx`.

### Kết quả lệnh kiểm (không build)
- `npm run lint` → **thoát 0** (0 lỗi/cảnh báo).
- `npm run format:check` → **thoát 0** (`All matched files use Prettier code style!`).
- `npm run test:unit` → **thoát 0**, xanh **1274/1274** (0 lỗi trên toàn cây `web/`).

---

## 11. Vòng sửa 6 – số click việc 1

### Việc đã làm
- **`web/src/features/seller/sellerOrdersUi.ts`:** thêm bộ hàm thuần cho luồng giữ dòng sau khi tạo vận đơn (giảm số click "xử lý một đơn mới đến khi in vận đơn" từ 5 về 4):
  - `buildOrdersViewKey`: tạo khóa phiên xem theo `(page, filter, carrierCode, paymentMethod, salesChannel, keyword, dueBeforeDate)`.
  - `resolveShippedOrderRecord`: gộp phản hồi `POST /api/seller/orders/{id}/ship` (không queued) vào bản ghi đơn hiện tại (`status: "PREPARING"`, `tracking_code`, `label_url`, `shipment_job_status`).
  - `applyShippedOrderInPlace`: cập nhật dòng đơn tại chỗ trong danh sách và ghim tạm bản ghi cùng chỉ số vị trí.
  - `mergeOrdersWithPinned`: giữ các dòng đã ghim qua các lượt polling/tải lại im lặng (`silent: true`) trong cùng phiên xem (kể cả chặn snapshot `CONFIRMED` cũ chưa có `tracking_code` ghi đè ngược dòng vừa tạo vận đơn).
  - `adjustStatusCountsOnTransition`: cập nhật bộ đếm tab tại chỗ khi đơn chuyển trạng thái (`CONFIRMED` −1, `PREPARING` +1) mà không cần tải lại toàn bộ danh sách làm rơi dòng.
- **`web/src/features/seller/SellerOrdersClient.tsx`:**
  - `handleShipOrder`: khi `POST /ship` thành công và `!res.queued`, tăng `loadSeqRef` để hủy mọi request danh sách cũ đang bay, cập nhật dòng tại chỗ bằng `resolveShippedOrderRecord` + `applyShippedOrderInPlace`, ghim vào `pinnedShippedRef` gắn với `currentViewKey`, cập nhật `statusCounts` tại chỗ qua `adjustStatusCountsOnTransition`, đồng bộ `selectedMetaById`/`batchTrackedById`, giữ nguyên dòng trên màn hình để nút `"In vận đơn"` hiện ngay lập tức ở cả dạng bảng (1440 px), dạng thẻ (390 px) và ngăn kéo xem nhanh `SellerOrderQuickDrawer`. Nhánh `res.queued` giữ nguyên hành vi cũ (`loadOrders()`, `router.refresh()`, toast chờ tạo).
  - `loadOrders` & `useEffect(currentViewKey)`: tự động xóa tập ghim tạm khi người bán đổi tab, đổi trang, đổi bộ lọc hoặc từ khóa tìm kiếm; với lượt tải im lặng (`opts?.silent`) trong cùng phiên xem thì trộn kết quả qua `mergeOrdersWithPinned` để không làm rơi dòng vừa tạo vận đơn (và tính `resolveClampedPageOnEmpty` theo danh sách đã trộn).
- **`web/src/features/seller/sellerOrdersUi.test.mjs`:**
  - Bổ sung test `"Vòng sửa 6: shipping a CONFIRMED order keeps row in place with PREPARING + tracking_code across silent reloads and drops pin on tab change"` tái hiện đầy đủ: danh sách tab `CONFIRMED` → tạo vận đơn thành công → dòng vẫn ở nguyên vị trí với `status: "PREPARING"`, `tracking_code` và `canPrintShippingLabel(...) === true` → polling im lặng không làm rơi dòng (kể cả gặp snapshot `CONFIRMED` cũ) → đổi tab làm khác `buildOrdersViewKey`, xóa ghim và bỏ dòng khỏi danh sách mới; kèm kiểm tra `adjustStatusCountsOnTransition` và nối dây trong `SellerOrdersClient.tsx`.

### File đã sửa ở vòng 6
- `web/src/features/seller/sellerOrdersUi.ts`
- `web/src/features/seller/SellerOrdersClient.tsx`
- `web/src/features/seller/sellerOrdersUi.test.mjs`

### Kết quả lệnh kiểm (không build)
- `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/sellerOrdersUi.test.mjs` → **14/14 xanh**.
- `npx tsc --noEmit -p .` lọc theo `SellerOrdersClient.tsx` & `sellerOrdersUi.ts` → **0 lỗi** (`TSC_CLEAN_ORDERS`).
- `npm run lint` → **thoát 0** (0 lỗi/cảnh báo).
- `npm run format:check` → **thoát 0** (`All matched files use Prettier code style!`).
- `npm run test:unit` → **thoát 0**, xanh **1275/1275** (0 lỗi trên toàn cây `web/`).




