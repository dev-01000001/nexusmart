# Báo cáo Swarm C: Sản phẩm, Bộ sưu tập, ảnh (Phiên 3, bước 5)

## 1. Việc đã làm theo từng mục của brief (`c-san-pham.md`)

### 1.1. L3 — Danh mục (ngành hàng) không chọn sẵn, có ô tìm
- **`ProductFormView.variants.ts`**: tách các hàm thuần `resolveInitialProductCategoryId`, `normalizeCategorySearchText`, `filterProductCategories` (chuẩn hóa NFD, bỏ dấu, chuyển `đ/Đ -> d`, thường hóa, xếp hạng khớp chính xác/tiền tố/chuỗi con/từng từ) và `validateProductCategorySelection`.
- **`ProductFormView.tsx`**:
  - Sản phẩm mới (`mode === "create"`): `categoryId` khởi tạo rỗng (`""`), không tự chọn danh mục đầu tiên. Sản phẩm đang sửa (`mode === "edit"`): giữ nguyên `initialProduct.category_id`.
  - Khi bấm đăng bán/lưu mà chưa chọn danh mục (hoặc danh mục bị cấm): chặn gửi request, hiện lỗi ngay dưới ô (`"Vui lòng chọn danh mục."`), cuộn tới ô và đặt focus vào nút chọn (`data-error-key="categoryId"`).
  - Thay `Select` danh mục bằng combobox tìm kiếm ghép từ `components/ui/popover` + `components/ui/command` (`shouldFilter={false}`): tìm không phân biệt dấu, hiển thị hoa hồng `(Hoa hồng X%)`, danh mục bị cấm (`is_prohibited`) vẫn hiện ở trạng thái khóa kèm dòng phụ `"Danh mục bị cấm"`, thao tác đầy đủ bằng bàn phím, popover giới hạn `w-(--radix-popover-trigger-width)` + `maxWidth: calc(100vw - 2rem)` + `collisionPadding={16}` để không tràn ngang ở 390 px.

### 1.2. L14 — Lỗi tạo mô tả AI ẩn bản nháp cũ
- **`ProductFormView.variants.ts`**: thêm hàm thuần `applyAiDescriptionPanelEvent` chuyển trạng thái `{ draft, error }`, bảo đảm mọi sự kiện lỗi đều xóa `draft = null` ngay lập tức.
- **`ProductFormView.tsx`**: cập nhật `handleGenerateDescription` (cả nhánh chưa đủ dữ liệu đầu vào, phản hồi rỗng và `catch` lỗi 400/429/5xx) để xóa bản nháp cũ và hiện lý do từ server; khóa hiển thị khối bản nháp khi có `aiError` (`!aiError && aiDraft`). Không thay đổi lời gọi API AI `/api/seller/assistant/describe-product`.

### 1.3. L15 — Route tải ảnh giữ nguyên 409 `SHOP_SUSPENDED`
- **`web/src/app/api/seller/media/upstreamError.ts`** *(mới)*: tách hàm thuần `mapSellerMediaUpstreamError(upstreamStatus, upstreamCode)`.
  - Thêm `409` vào danh sách mã giữ nguyên (`400, 401, 403, 409, 413, 415, 429`), giữ nguyên mã lỗi upstream (`SHOP_SUSPENDED`, v.v.).
  - Trả câu lỗi chuẩn `giong-van.md` §4 (không xưng "bạn", dấu kiểu cũ "khóa"): `"Cửa hàng đang bị tạm khóa nên chưa tải ảnh lên được. Vui lòng xem thông báo của quản trị hoặc liên hệ hỗ trợ."` (và câu dự phòng phù hợp cho 409 khác).
- **`web/src/app/api/seller/media/route.ts`**: thay khối ánh xạ inline bằng `mapSellerMediaUpstreamError`.

### 1.4. C5 — Sắp xếp danh sách sản phẩm
- Đã kiểm tra backend (`services/product/internal/server/server.go:3091`, `services/product/queries/product.sql:444-454` và `services/gateway/internal/router/handlers_product.go:495`): API thật hỗ trợ 6 giá trị `sort_by`: `newest`, `price_asc`, `price_desc`, `name_asc`, `rating_desc`, `oldest` (**không** có sắp xếp theo tồn kho thấp nhất; xem mục 5).
- **`SellerProductsHelpers.ts`**: thêm allowlist `SELLER_PRODUCT_SORT_VALUES`, `SELLER_PRODUCT_SORT_OPTIONS`, `parseSellerProductsSortParam` (chấp nhận cả dạng gạch dưới và gạch ngang, từ chối giá trị ngoài allowlist), `normalizeSellerProductsSortBy`, `buildSellerProductsRequestQuery` và `buildSellerProductsUrlSearch`.
- **`web/src/app/api/seller/products/route.ts`**: lọc tham số `sort_by` bằng `parseSellerProductsSortParam` trước khi gọi gateway.
- **`SellerProductsClient.tsx`** và **`app/(seller)/seller/products/page.tsx`**: thêm `Select` "Sắp xếp" với các tùy chọn có thật trong API, lưu trên URL (`?sort=`), đồng bộ SSR lẫn client.

### 1.5. C6 — Đọc `?q=` và `?filter=low_stock` ở trang Sản phẩm
- **`SellerProductsHelpers.ts`**: thêm `normalizeSellerProductFilterParam` (hỗ trợ cả `low_stock`, `low`, `oos`, `LOW_OOS`, `OUT_OF_STOCK` theo `contract.md` §3).
- **`app/(seller)/seller/products/page.tsx`**: đọc `searchParams` (`q`, `sort`, `filter`) để tải sẵn danh sách đã lọc/sắp xếp ngay khi mở `/seller/products?q=NM-7340` hoặc `?filter=low_stock` (không sửa `sellerServer.ts`).
- **`SellerProductsClient.tsx`**: điền sẵn ô tìm kiếm từ `?q=`, cập nhật `?q=` / `?sort=` / `?filter=` qua `router.replace(..., { scroll: false })` khi người bán gõ/chọn, và tự đồng bộ khi `searchParams` đổi từ ngoài (ví dụ điều hướng qua ⌘K khi đang đứng sẵn ở `/seller/products`).

### 1.6. C8 — Thẻ số liệu ở 390 px
- **`SellerProductsClient.tsx`**: không sửa `components/app/MetricStrip.tsx`. Đổi bố cục ngay tại trang bằng `flex flex-col gap-4` với `order-2 md:order-1` cho khối `MetricStrip` và `order-1 md:order-2` cho `<section aria-label="Danh sách sản phẩm">`, đồng thời gom 2 ô `Select` (Danh mục + Sắp xếp) thành lưới 2 cột trên di động (`grid-cols-2 sm:flex`).
- Kết quả: dưới 768 px, danh sách sản phẩm bắt đầu ngay dưới `PageHeader` nên sản phẩm đầu tiên nằm gọn trong màn hình đầu 390×844; từ 768 px trở lên giữ nguyên `MetricStrip` ở phía trên.

### 1.7. C9 — Chọn nhiều sản phẩm, Ẩn và Hiện hàng loạt
- **`web/src/components/app/IndexTable.tsx`**:
  - Mở rộng prop tuỳ chọn `selection` theo hợp đồng mới `{ selectedIds, onChange, getRowId, bulkActions?, rows? }` (vẫn tương thích ngược 100% với dạng cũ `{ count, actions, onClear }` của `SellerOrdersClient` và giữ nguyên hoàn toàn hiển thị/hành vi khi không truyền `selection` ở admin và các trang khác).
  - Bổ sung context + các thành phần phụ chọn dùng chung (`IndexTableSelectAllHead`, `IndexTableSelectRowCell`, `IndexTableSelectAllCheckbox`, `IndexTableSelectCheckbox`) và hỗ trợ `rowId` tuỳ chọn trên `IndexRowCard`.
  - Khi đã chọn ≥ 1 dòng: hiện thanh hàng loạt `"Đã chọn {n}"`, nút `"Bỏ chọn"` và `bulkActions`.
- **`SellerProductsHelpers.ts`**: thêm hàm thuần `partitionProductsForBulkVisibility` (chỉ chọn `APPROVED`/`OUT_OF_STOCK` khi Ẩn → `HIDDEN`, và `HIDDEN` khi Hiện → `APPROVED`) và `formatBulkVisibilityResultToast`.
- **`SellerProductsClient.tsx`**:
  - Thêm cột ô chọn + ô "Chọn tất cả trên trang" cho bảng desktop (`colSpan` dòng mở rộng cập nhật `6 -> 7`), và thanh chọn tất cả + ô chọn trên từng thẻ di động (vùng chạm ≥ 40×40 px).
  - Đổi trang, bộ lọc, danh mục, từ khóa hoặc sắp xếp đều tự xóa lựa chọn.
  - Thêm 2 thao tác `"Ẩn"` và `"Hiện"` (không có xóa hàng loạt), hộp xác nhận chuẩn `giong-van.md` §6 (`"Ẩn {n} sản phẩm?"` / `"Hiện {n} sản phẩm?"`, ghi rõ số sản phẩm không đủ điều kiện sẽ bỏ qua nếu có), gọi `PUT /api/seller/products/{id}` với `{ status }` chỉ cho các sản phẩm đủ điều kiện, toast ghi số thành công/lỗi rồi tải lại danh sách và bộ đếm tab.

### 1.8. C11 (Q3) — Thu gọn thư viện ảnh mẫu
- **`ProductFormView.tsx`**: mặc định thu gọn lưới ảnh mẫu (`showSampleGallery = false`), đổi nút khung viền `"Thư viện ảnh mẫu"` thành liên kết phụ `"Dùng ảnh mẫu"` (mở ra thành `"Thu gọn ảnh mẫu"`), giữ nguyên toàn bộ chức năng chọn/bỏ ảnh mẫu.

### 1.9. Chữ (theo `glossary.md` bản 12/12, `giong-van.md` và `kiem-ke-chu.md`)
- **`SellerProductsHelpers.ts`**: bỏ `(CREATE)`, `(UPSERT)` ở `validateProductImportMode`; bỏ `(product_name)`, `(sku_code)`, `(sku_name)`, `(category_id)`, `(price_vnd)`, `(stock)`, `(weight_grams)`, `(slug)`, `(attributes)` khỏi nhãn cột lỗi CSV; đổi `Phân loại SKU` → `Biến thể SKU`.
- **`SellerProductsClient.tsx`**: thêm dòng hướng dẫn tên cột tệp CSV (`Cột stock trong tệp: Tồn kho · Cột slug: Đường dẫn · Cột attributes: Thuộc tính.`) ở bước tải mẫu; đổi hộp xác nhận xóa từ `"Bạn có chắc muốn xóa sản phẩm …?"` → `"Xóa sản phẩm “…”?"` kèm thân nói hậu quả vĩnh viễn.
- **`ProductFormView.tsx`**: đổi hộp xác nhận xóa sang `"Xóa sản phẩm “…”?"`; đổi nhãn giá `(VND)` → `(₫)`; đổi `"Ngành hàng"` → `"Danh mục"` (theo `glossary.md` bản 12/12); bỏ `"bạn"` / `"của bạn"` ở câu dành cho người bán.
- **`CollectionFormClient.tsx`**: đổi `"Đường dẫn (slug)"` → `"Đường dẫn"`; bỏ `"của bạn"` / `"bạn"`, `"nhóm sản phẩm"`, đổi `"phân loại"` → `"biến thể"`, thống nhất tiêu đề hộp xóa `"Xóa bộ sưu tập “…”?"`.
- **`SellerCollectionsClient.tsx`**: sửa câu dòng 384 bỏ chữ `"tab"` → `"chuyển sang mục Tất cả"`; sửa dòng 220 tránh `"Nhóm sản phẩm"` → `"Tạo bộ sưu tập thủ công hoặc tự động..."`; thống nhất tiêu đề hộp xóa `"Xóa bộ sưu tập “…”?"`.
- **`collectionUtils.ts`**: đổi `"số nguyên VND không âm"` → `"số nguyên không âm (₫)"`.

---

## 2. File đã sửa và file mới tạo

**File đã sửa (13 file, đều thuộc sở hữu Swarm C theo `contract.md` §2):**
- `web/src/components/app/IndexTable.tsx`
- `web/src/features/seller/ProductFormView.tsx`
- `web/src/features/seller/ProductFormView.variants.ts`
- `web/src/features/seller/ProductFormView.variants.test.mjs`
- `web/src/features/seller/SellerProductsClient.tsx`
- `web/src/features/seller/SellerProductsHelpers.ts`
- `web/src/features/seller/SellerProductsHelpers.test.mjs`
- `web/src/features/seller/collections/CollectionFormClient.tsx`
- `web/src/features/seller/collections/SellerCollectionsClient.tsx`
- `web/src/features/seller/collections/collectionUtils.ts`
- `web/src/app/(seller)/seller/products/page.tsx`
- `web/src/app/api/seller/products/route.ts`
- `web/src/app/api/seller/media/route.ts`

**File mới tạo (2 file, trong `app/api/seller/media/**` thuộc sở hữu Swarm C):**
- `web/src/app/api/seller/media/upstreamError.ts`
- `web/src/app/api/seller/media/upstreamError.test.mjs`

---

## 3. Test mới

- `web/src/features/seller/ProductFormView.variants.test.mjs`:
  - `L3: create mode starts with empty category_id, edit mode preserves existing, and validation blocks empty/prohibited` — tái hiện lỗi L3 (form mới không tự chọn ngành mặc định; không chọn hoặc chọn danh mục cấm thì không hợp lệ; form sửa giữ nguyên danh mục cũ).
  - `L3: filterProductCategories searches accent-insensitively including đ/Đ and ranks exact matches first` — kiểm tra gõ `"ao thun"` ra `"Áo thun"` đầu danh sách, gõ `"do gia dung"` khớp `"Đồ gia dụng nhà bếp"`, và khớp nhiều từ rời.
  - `L14: applyAiDescriptionPanelEvent clears stale draft immediately when AI request returns an error` — tái hiện lỗi L14 (khi đã có bản nháp cũ và lần gọi AI tiếp theo trả lỗi 400 từ bị chặn, bản nháp cũ bị xóa `draft = null` và giữ nguyên câu lỗi từ server).
- `web/src/app/api/seller/media/upstreamError.test.mjs`:
  - `L15: preserves HTTP 409 and upstream SHOP_SUSPENDED code with specific Vietnamese message` — tái hiện lỗi L15 (409 `SHOP_SUSPENDED` không còn bị ép thành 503 `UNAVAILABLE`).
  - `L15: preserves HTTP 409 for other upstream conflict codes and falls back to CONFLICT when empty` — kiểm tra giữ nguyên 409 với mã khác/rỗng.
  - `preserves existing allowed error statuses and maps unexpected 5xx to 503 UNAVAILABLE` — kiểm tra không hồi quy các mã 400/401/403/413/415/429 và 5xx.
- `web/src/features/seller/SellerProductsHelpers.test.mjs`:
  - `C5 & C6: sort allowlist, filter=low_stock normalization, request query, and URL search sync` — kiểm tra allowlist `sort_by` (từ chối giá trị không có thật như `stock_asc`), chuẩn hóa `?filter=low_stock`, dựng query API và đồng bộ `?q=` / `?sort=` / `?filter=` trên URL.
  - `C9: partitionProductsForBulkVisibility filters eligible APPROVED/OUT_OF_STOCK for Hide and HIDDEN for Show` — kiểm tra tách đúng sản phẩm đủ/không đủ điều kiện Ẩn/Hiện và thông điệp toast kết quả.
  - Cập nhật `UC-S13: formatCsvImportRowErrorDetail...` kiểm tra bỏ `(stock)`, `(slug)`, `(attributes)`, `(CREATE)`, `(UPSERT)`.

---

## 4. Output lệnh kiểm

### `npm run lint && npm run format:check && npm run check:data`
```text
> nexusmart-web@0.1.0 lint
> eslint .

> nexusmart-web@0.1.0 format:check
> prettier --check "src/**/*.{ts,tsx,css}"
...
All matched files use Prettier code style!

> nexusmart-web@0.1.0 check:data
> node scripts/check-data.mjs
...
ALL 12 DATA INTEGRITY CHECKS PASSED.
```
*(Exit code `0`, 0 lỗi lint, 0 cảnh báo lint, 0 lỗi format, 12/12 `check:data` đạt.)*

### `npx tsc --noEmit -p .` (lọc riêng file của Swarm C)
```text
ZERO_TSC_ERRORS_IN_SWARM_C
```

### `npm run test:unit`
```text
ℹ tests 1270
ℹ suites 57
ℹ pass 1266
ℹ fail 4
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 12221.4785
```
- **Toàn bộ unit test thuộc Swarm C** (`ProductFormView.variants.test.mjs`, `SellerProductsHelpers.test.mjs`, `collectionUtils.test.mjs`, `upstreamError.test.mjs`, cùng `sellerDedupe.test.mjs`, `mediaUploadUtils.test.mjs`, `scripts/w3a-web.test.mjs`): **100% đạt**.
- **4 lỗi còn lại đều nằm ở file test ngoài quyền sửa của Swarm C** (`contract.md` §2):
  1. `web/src/features/seller/sellerTronBoHelpers.test.mjs:266` — vẫn kiểm chuỗi cũ `'Tồn kho (stock)'` sau khi Swarm C bỏ `(stock)` → `'Tồn kho'` theo `c-san-pham.md` §9 (cần manager cập nhật dòng này sang `'Tồn kho'`).
  2. `web/scripts/w2-customers.test.mjs:249` — kiểm `/Lọc theo tag/` (do Swarm D đổi `tag` → `nhãn`).
  3. `web/scripts/w2a-web.test.mjs:722` — kiểm `Ctrl+P` trong `SellerOrdersClient.tsx` (do Swarm A bỏ phím tắt theo `giong-van.md` §3).
  4. `web/scripts/w3b3-web-a8.test.mjs:596` — kiểm `"In nhãn gộp PDF"` trong `SellerOrdersClient.tsx` (do Swarm A đổi sang `"In vận đơn gộp PDF"`).

### `NEXT_DIST_DIR=.next-knb-c lockf /tmp/nm-next-build.lock npm run build`
```text
   ▲ Next.js 15.5.29

   Creating an optimized production build ...
 ✓ Compiled successfully in 10.6s
 ✓ Linting and checking validity of types 
 ✓ Collecting page data 
 ✓ Generating static pages (108/108)
 ✓ Collecting build traces 
 ✓ Finalizing page optimization 
...
├ ƒ /s/[host]                                            8.65 kB         273 kB
├ ƒ /s/[host]/products/[slug]                            6.55 kB         280 kB
...
├ ƒ /seller/products                                     26.9 kB         305 kB
├ ƒ /seller/products/[id]                                  192 B         313 kB
├ ƒ /seller/products/collections                         10.4 kB         282 kB
├ ƒ /seller/products/collections/[id]                      194 B         298 kB
├ ƒ /seller/products/collections/new                       193 B         298 kB
├ ƒ /seller/products/new                                   192 B         313 kB
+ First Load JS shared by all                             103 kB
```
*(Exit code `0`. Không hoàn nguyên `web/tsconfig.json` theo `contract.md` §4.)*

### Kiểm bất biến `ui-unify/contract.md` & chính tả trên toàn bộ file Swarm C
- `text-[..]`: `0`
- `rounded-[..]` / `rounded-none`: `0`
- `(leading|tracking|font)-[..]`: `0`
- Mã hex `#...` trong `.tsx`: `0`
- `var(--home|site|stage)-`: `0`
- Chính tả `huỷ/xoá/khoá/hoá`: `0`
- `"Bạn có chắc"`: `0`

---

## 5. Việc chưa làm, chỗ lệch hợp đồng và file ngoài phạm vi cần chú ý

1. **C5 — Không có tùy chọn "Tồn thấp nhất" trong API backend:**
   - `c-san-pham.md` §4 nêu *"Chỉ dùng giá trị có thật"* và liệt kê *"mới nhất, tồn thấp nhất, giá tăng, giá giảm"*.
   - Kiểm tra trực tiếp `services/product/internal/server/server.go:3091-3106` và `services/product/queries/product.sql:444-454`: `ListProductsFiltered` chỉ hỗ trợ `newest`, `oldest`, `price_asc`, `price_desc`, `name_asc`, `rating_desc` — **chưa có** sắp xếp theo tồn kho (`stock_asc`).
   - Do Swarm C không được sửa `services/**`, chỉ đưa đúng 6 giá trị có thật vào `Select` "Sắp xếp" và allowlist BFF (người bán vẫn lọc được sản phẩm sắp hết qua tab `"Hết / Sắp hết"` / `?filter=low_stock`). Nếu muốn có "Tồn thấp nhất", cần bổ sung ở backend `services/product` (chuyển phiên 6).
2. **L3 — Xung đột thuật ngữ "Ngành hàng" (`c-san-pham.md` §1) vs "Danh mục" (`glossary.md` duyệt 12/12):**
   - `c-san-pham.md` §1 viết `"Vui lòng chọn ngành hàng."` và `"Ngành hàng bị cấm"`, trong khi `contract.md` §1 chỉ định dùng `glossary.md` bản duyệt 12/12 trên `feat/r2-cau-chu` — trong đó bảng bổ sung 12/12 quy định không dùng `Ngành hàng` mà thống nhất **`Danh mục`**.
   - Swarm C theo `glossary.md` bản 12/12: dùng `"Danh mục"`, `"Chọn danh mục"`, `"Vui lòng chọn danh mục."`, `"Danh mục bị cấm"`, `"Tìm danh mục..."`.
3. **File ngoài phạm vi Swarm C bị ảnh hưởng bởi đổi chữ / UI (không tự sửa, chuyển manager xử lý sau merge):**
   - `web/src/features/seller/sellerTronBoHelpers.test.mjs:266`: cập nhật kỳ vọng `'Tồn kho (stock)'` → `'Tồn kho'`.
   - `tests/ui-flows/journey.mjs:1134`: đang tìm `combobox` tên `"Ngành hàng"` (nay là `"Danh mục"`) và `:2690, :2757, :2900` đang tìm `textbox` `"Đường dẫn (slug)"` (nay là `"Đường dẫn"`).
   - `tests/ui-flows/seller.mjs:254`: đang tìm label `/Ngành hàng/i` và gọi `selectOption` trên `<Select>` cũ (nay là combobox Popover+Command `"Danh mục"`), và `:266` đang tìm nút `/Thư viện ảnh mẫu/i` (nay là `"Dùng ảnh mẫu"`).
   - `web/src/components/app/mediaUploadUtils.ts:297-318` (dùng chung): hiện client `MediaUploader.tsx:90` ưu tiên dùng `error.message` từ BFF `/api/seller/media` nên câu lỗi 409 `SHOP_SUSPENDED` hiển thị đúng; nếu muốn cả nhánh fallback client nhận diện `409`/`SHOP_SUSPENDED` (và bỏ `"Bạn"` ở dòng 312, 315), có thể đồng bộ sau ở file dùng chung này.

---

## 6. Chữ mới chưa có trong glossary (chuyển phiên 5 rà)

- Ô tìm danh mục (`ProductFormView.tsx`): `"Chọn danh mục"`, `"Tìm danh mục..."`, `"Không tìm thấy danh mục phù hợp."`, `"Vui lòng chọn danh mục."`, `"Danh mục bị cấm"`.
- Thu gọn ảnh mẫu (`ProductFormView.tsx`): `"Dùng ảnh mẫu"`, `"Thu gọn ảnh mẫu"`.
- Chọn nhiều & ẩn/hiện hàng loạt (`IndexTable.tsx`, `SellerProductsClient.tsx`): `"Chọn tất cả trên trang"`, `"Đã chọn {n}"`, `"Bỏ chọn"`, `"Ẩn {n} sản phẩm?"`, `"Hiện {n} sản phẩm?"`, `"Sản phẩm sẽ không còn hiện trên website cửa hàng."`, `"Sản phẩm sẽ hiển thị trở lại trên website cửa hàng."`, `"{m} sản phẩm không đủ điều kiện sẽ được bỏ qua."`, `"Đã ẩn {n} sản phẩm."`, `"Đã hiện {n} sản phẩm."`, `"Đã ẩn {n} sản phẩm, {k} sản phẩm lỗi."`, `"Đã hiện {n} sản phẩm, {k} sản phẩm lỗi."`, `"Chỉ áp dụng cho sản phẩm đang bán hoặc hết hàng"`, `"Chỉ áp dụng cho sản phẩm đang ẩn"`.
- Sắp xếp sản phẩm (`SellerProductsHelpers.ts`, `SellerProductsClient.tsx`): `"Sắp xếp"`, `"Mới nhất"`, `"Giá tăng dần"`, `"Giá giảm dần"`, `"Tên A–Z"`, `"Đánh giá cao nhất"`, `"Cũ nhất"`.
- Lỗi tải ảnh 409 (`app/api/seller/media/upstreamError.ts`): `"Cửa hàng đang bị tạm khóa nên chưa tải ảnh lên được. Vui lòng xem thông báo của quản trị hoặc liên hệ hỗ trợ."`, `"Không thể tải ảnh lên do trạng thái cửa hàng hiện tại. Vui lòng kiểm tra lại hoặc liên hệ hỗ trợ."`.
- Hướng dẫn tên cột tệp CSV (`SellerProductsClient.tsx`): `"Cột stock trong tệp: Tồn kho · Cột slug: Đường dẫn · Cột attributes: Thuộc tính."`.

---

## 7. Vòng sửa 1 (theo vòng review của manager)

### 7.1. Cập nhật `web/src/features/seller/sellerTronBoHelpers.test.mjs`
- Sửa dòng `266` trong test `S13: product CSV import mode validation and STOCK_BELOW_RESERVED localization`: đổi kỳ vọng `detail.columnLabel` từ `"Tồn kho (stock)"` sang `"Tồn kho"` (kèm khẳng định không còn chứa `"(stock)"`), giữ nguyên kiểm tra `STOCK_BELOW_RESERVED` và thông điệp lý do `/giữ/i`.

### 7.2. Xác nhận và tinh chỉnh combobox chọn danh mục trong `ProductFormView.tsx`
Đã rà soát trực tiếp mã nguồn `ProductFormView.tsx`, `components/ui/popover.tsx`, `components/ui/command.tsx` và bản thực thi `web/node_modules/cmdk/dist/index.mjs`, đồng thời sửa 2 điểm thực tế phát hiện trong quá trình kiểm:
- **Điểm đã sửa:**
  1. Bỏ `aria-controls="prod-category-listbox"` trên nút kích hoạt và `id="prod-category-listbox"` trên `<CommandList>` vì `cmdk` (`Ce` trong `web/node_modules/cmdk/dist/index.mjs`) đặt `id: b.listId` **sau** `...c` nên ghi đè `id` tuỳ chỉnh; bỏ `aria-controls` tĩnh giúp Radix `PopoverTrigger` gắn đúng `aria-controls` trỏ vào `PopoverContent`, còn `<CommandInput>` tự gắn `aria-controls={b.listId}` trỏ vào `<CommandList>`.
  2. Bổ sung `label="Tìm danh mục"` và `defaultValue={categoryId || undefined}` trên `<Command>` (`ProductFormView.tsx:1957-1961`), bổ sung `label="Danh mục"` trên `<CommandList>` (`ProductFormView.tsx:1968`, thay cho mặc định tiếng Anh `"Suggestions"` của `cmdk`), và dùng `value={cat.id}` trên `<CommandItem>` (`ProductFormView.tsx:1978`) để khớp tuyệt đối với `defaultValue`.
- **Dẫn chứng xác nhận từng tiêu chí (`file:dòng`):**
  1. **Phần tử kích hoạt có `role="combobox"` với accessible name đúng `"Danh mục"`:**
     - `web/src/features/seller/ProductFormView.tsx:1904-1906`: `<FieldLabel id="prod-category-label" htmlFor="prod-category">Danh mục</FieldLabel>` (dùng `Label` của Radix sinh thẻ `<label>`).
     - `web/src/features/seller/ProductFormView.tsx:1917-1924`: `<Button id="prod-category" type="button" variant="outline" role="combobox" aria-expanded={categoryPopoverOpen} aria-labelledby="prod-category-label" ...>` — có `role="combobox"` và accessible name đúng `"Danh mục"` (tách biệt với ô tìm bên trong có label `"Tìm danh mục"`).
  2. **Danh sách có `role="listbox"`:**
     - `web/src/features/seller/ProductFormView.tsx:1968`: `<CommandList label="Danh mục" className="max-h-64">` → `web/src/components/ui/command.tsx:79-86` bọc `CommandPrimitive.List` → `web/node_modules/cmdk/dist/index.mjs` (`Ce`): `D.div` với `role: "listbox"`, `aria-label: "Danh mục"`, `id: b.listId`.
  3. **Mỗi mục có `role="option"`:**
     - `web/src/features/seller/ProductFormView.tsx:1976-1989`: `<CommandItem key={cat.id} value={cat.id} disabled={isProhibited} ...>` → `web/src/components/ui/command.tsx:128-139` bọc `CommandPrimitive.Item` → `web/node_modules/cmdk/dist/index.mjs` (`he`): `D.div` với `role: "option"`, `aria-disabled: !!A`, `aria-selected: !!R`.
  4. **Gõ để lọc:**
     - `web/src/features/seller/ProductFormView.tsx:313-316`: `filteredCategories = useMemo(() => filterProductCategories(categories, categorySearch), [categories, categorySearch])`.
     - `web/src/features/seller/ProductFormView.tsx:1957-1967`: `<Command shouldFilter={false} ...>` + `<CommandInput value={categorySearch} onValueChange={setCategorySearch} ... />` lọc không phân biệt dấu qua `filterProductCategories` (`ProductFormView.variants.ts:615-647`, đã có unit test).
  5. **`Enter` chọn:**
     - `web/node_modules/cmdk/dist/index.mjs`: `CommandRoot` bắt `case "Enter"` → `e.preventDefault()` (không gửi nhầm `<form>`), tìm mục `[cmdk-item][aria-selected="true"]` không bị `aria-disabled="true"` rồi phát sự kiện `cmdk-item-select` gọi `onSelect` tại `web/src/features/seller/ProductFormView.tsx:1980-1987` (`setCategoryId(cat.id)`, xóa lỗi, xóa chuỗi tìm và đóng popover).
  6. **`Esc` đóng:**
     - `web/node_modules/cmdk/dist/index.mjs` không chặn phím `Escape`, nên phím `Escape` đi tới Radix `PopoverContent` (`DismissableLayer`, bọc ở `web/src/components/ui/popover.tsx:25-34`), gọi `onOpenChange(false)` tại `web/src/features/seller/ProductFormView.tsx:1909-1914` để đóng popover, đặt lại `categorySearch = ""` và trả focus về nút kích hoạt `#prod-category`.
  7. **Dùng được ở 390 px:**
     - Nút kích hoạt `min-h-10 w-full` với chữ `<span className="truncate text-left">` (`ProductFormView.tsx:1930-1936`).
     - `<PopoverContent align="start" collisionPadding={16} className="w-(--radix-popover-trigger-width) p-0" style={{ maxWidth: "calc(100vw - 2rem)" }}>` (`ProductFormView.tsx:1951-1956`), danh sách cuộn dọc `max-h-64` (`:1968`), mỗi mục `min-h-10` với `min-w-0 flex-1` + `truncate` (`:1988-1998`).
  8. **Test khóa hồi quy a11y mới thêm:** `L3 a11y: ProductFormView category combobox wires combobox label, cmdk listbox/options, and 390px viewport cap` trong `web/src/features/seller/ProductFormView.variants.test.mjs`.

### 7.3. Kết quả kiểm vòng sửa 1 (`web/`)
- `npm run lint`: **0 lỗi, 0 cảnh báo** (`exit 0`).
- `npm run format:check`: **All matched files use Prettier code style!** (`exit 0`).
- `npm run test:unit`: **1271/1271 đạt, 0 lỗi** (`exit 0`, toàn bộ `ProductFormView.variants.test.mjs`, `SellerProductsHelpers.test.mjs`, `sellerTronBoHelpers.test.mjs`, `collectionUtils.test.mjs`, `upstreamError.test.mjs` và toàn repo xanh).
- Không chạy `build` theo yêu cầu vòng review.

---

## 8. Vòng sửa 3 – code review

### 8.1. `SellerProductsClient.tsx` — sửa lỗi mất ký tự khi gõ tìm kiếm
- **Nguyên nhân đã sửa:** trước đây effect phản chiếu `debouncedQuery` / `sortBy` / `filter` lên URL gọi `router.replace(...)` trên trang `force-dynamic`, gây vòng RSC chậm về sau lần debounce kế tiếp làm effect đồng bộ URL→state ghi đè ô nhập bằng chuỗi cũ.
- **Cách sửa (`web/src/features/seller/SellerProductsClient.tsx:355-371`):**
  - Đổi chỗ phản chiếu trạng thái lọc/tìm/sắp xếp lên URL từ `router.replace(...)` sang `window.history.replaceState(null, "", nextUrl)` (Next 15 đồng bộ `useSearchParams` ngay lập tức, không đi vòng server; bỏ import `useRouter` không còn dùng).
  - Giữ nguyên effect đồng bộ URL→state (`:342-354`) cho thao tác Back/Forward của trình duyệt và liên kết từ ⌘K, và giữ nguyên luồng tải dữ liệu qua BFF `/api/seller/products`.

### 8.2. `IndexTable.tsx` — hoàn thiện chế độ chọn dòng
- **`rows` bắt buộc (`web/src/components/app/IndexTable.tsx:26-32`):** đổi `rows?: readonly T[]` thành `rows: readonly T[]` trong `IndexTableRowSelection<T>` để tránh tình trạng thiếu `rows` làm ô "chọn tất cả trên trang" bị disable im lặng (`SellerProductsClient.tsx` đã truyền sẵn `rows: products`).
- **Thống nhất nhãn đếm (`web/src/components/app/IndexTable.tsx:141`):** cả hai chế độ (`IndexTableRowSelection` và `IndexTableLegacySelection`) cùng hiển thị `Đã chọn {selectionCount} mục`.
- **Bỏ `useMemo([rowSel])` vô dụng (`web/src/components/app/IndexTable.tsx:90-132`):** tính trực tiếp `selectionContextValue` khi có `rowSel` vì object `selection` được tạo mới mỗi lần render.
- Hành vi của `/admin` (không truyền `selection`) và `SellerOrdersClient` (chế độ cũ `count/actions/onClear`) giữ nguyên hoàn toàn.

### 8.3. Test khóa hồi quy & kết quả kiểm (`web/`, không chạy build)
- Thêm test `Review 3: SellerProductsClient reflects filters via window.history.replaceState (no RSC typing race) and IndexTable enforces required rows + unified count label` trong `web/src/features/seller/SellerProductsHelpers.test.mjs`.
- `npm run lint`: **0 lỗi, 0 cảnh báo** (`exit 0`).
- `npm run format:check`: **All matched files use Prettier code style!** (`exit 0`).
- `npm run test:unit`: **1274/1275 đạt, 0 lỗi thuộc Swarm C** (toàn bộ `ProductFormView.variants.test.mjs`, `SellerProductsHelpers.test.mjs`, `sellerTronBoHelpers.test.mjs`, `sellerDedupe.test.mjs`, `collectionUtils.test.mjs`, `upstreamError.test.mjs`, `mediaUploadUtils.test.mjs` và toàn bộ các test khác của Kênh Người Bán đều đạt 100%; 1 lỗi duy nhất nằm ngoài phạm vi ở `src/features/assistant/assistant.test.mjs:954` do giới hạn thời gian thực `< 500ms` vượt ngưỡng dưới tải CPU song song).
- Không chạy `build` theo yêu cầu vòng review.
- **Dọn nhỏ (ponytail-review):** gom biểu thức `checkedState` lặp lại ở `IndexTableSelectAllHead` và `IndexTableSelectAllCheckbox` về hàm nội bộ `resolvePageCheckedState` trong `web/src/components/app/IndexTable.tsx` (không đổi API công khai/hành vi); `npm run lint && npm run format:check && npm run test:unit` xanh toàn bộ (`1275/1275` đạt, `0` lỗi).

---

## 9. Vòng sửa 7 – prototype key

### 9.1. Sửa lỗi gốc trên `/seller/products?sort=constructor` & `?sort=__proto__`
- **`web/src/features/seller/SellerProductsHelpers.ts`:**
  - Đổi `SELLER_PRODUCT_SORT_ALIASES` từ object literal thường sang `ReadonlyMap<string, SellerProductSortBy>` (tra bằng `.get(clean)`).
  - Đổi `parseSellerProductsSortParam(raw: unknown)` và `normalizeSellerProductsSortBy(raw: unknown)` kiểm tra `typeof raw !== "string"` trước khi chuẩn hóa; các khóa prototype (`constructor`, `__proto__`, `toString`, `hasOwnProperty`, `valueOf`, `prototype`) trả `undefined` (và fallback `"newest"` ở `normalizeSellerProductsSortBy`), giúp Server Component `/seller/products` không còn truyền function/prototype sang Client Component và BFF `GET /api/seller/products?sort_by=constructor` không chuyển tiếp chuỗi rác lên gateway.
  - Đổi `buildSellerProductsListContextKey` nhận `sortBy?: unknown` và kiểm tra `typeof input.sortBy === "string"` trước khi gọi `.trim()`.
  - Cập nhật `buildSellerProductsUrlSearch` lọc `state.sort` qua `parseSellerProductsSortParam` (và kiểm `typeof state.q === "string"`): giá trị không thuộc allowlist (như `"constructor"`, `"__proto__"`) không bao giờ được ghi lên URL và bị xóa khỏi query nếu đã tồn tại.
  - Cập nhật `normalizeSellerProductFilterParam(raw: unknown)` kiểm tra `typeof raw !== "string"`.

### 9.2. Rà soát các bảng tra cứu khác trong file của Swarm C
- **`web/src/features/seller/SellerProductsHelpers.ts`:**
  - Đổi toàn bộ bảng tra cứu nội bộ còn lại (`STOCK_HISTORY_CHANGE_ALIASES`, `EXTRA_STOCK_HISTORY_CHANGE_META`, `EXTRA_STOCK_HISTORY_REASONS`, `IMPORT_ERROR_COLUMN_LABELS`) sang `ReadonlyMap`.
  - Bọc kiểm tra `Object.hasOwn(...)` trước khi tra `STOCK_HISTORY_CHANGE_META` và `IMPORT_ROW_STATUS_META` (nhập từ `web/src/lib/a8-types.ts`, ngoài phạm vi Swarm C), đồng thời kiểm tra `typeof base === "string"` ở `formatStockHistoryReason` để chặn khả năng `STOCK_HISTORY_TECHNICAL_REASONS` bên `a8-types.ts` trả về thuộc tính trên `Object.prototype` khi gặp `"constructor"`/`"__proto__"`.
  - Bổ sung kiểm tra `typeof ... === "string"` ở `normalizeStockHistoryChangeType`, `getImportModeLabel`, `translateProductImportRowErrorExtended`, `getImportRowStatusMeta`, `formatCsvImportRowErrorDetail`.
- **`web/src/features/seller/ProductFormView.variants.ts`:** đã rà soát toàn bộ — chỉ dùng `Map` (`optionMap`, `byKey`, `existingBySig`, `legacyColorMetaByDisplay`, `byLabel`) và `Set` (`INTERNAL_DESCRIBE_ATTR_KEYS`, `seenNames`, `seen`, `usedCodes`), không có bảng tra cứu object literal theo chuỗi từ URL/người dùng.
- **`web/src/features/seller/collections/collectionUtils.ts`:** đã rà soát toàn bộ — đã dùng `Set` (`ALLOWED_COLLECTION_SORT_BY_QUERY`), `Array.includes` (`ALLOWED_COLLECTION_SORT_ORDERS`) và `Map` (`byId`, `childrenMap`); bổ sung kiểm tra `typeof raw !== "string"` ở `normalizeCollectionSortByQuery`, `safeDecodeSlugParam`, `clampPositiveIntParam`.
- **`web/src/app/api/seller/media/upstreamError.ts`:** đã rà soát toàn bộ — đã dùng `Set` (`PASSTHROUGH_STATUSES`) và so sánh `===` tường minh; bổ sung kiểm tra `typeof upstreamCode === "string"` ở `mapSellerMediaUpstreamError`.
- *Ghi chú ngoài phạm vi (không sửa):* `web/src/lib/a8-types.ts` còn có bảng object literal (`STOCK_HISTORY_CHANGE_META`, `STOCK_HISTORY_TECHNICAL_REASONS`, `IMPORT_ROW_STATUS_META`); lớp bọc trong `SellerProductsHelpers.ts` đã che chắn an toàn cho các luồng thuộc Swarm C.

### 9.3. Unit test tái hiện & kết quả kiểm (`web/`, không chạy build)
- Thêm test `Security round 7: prototype keys and non-strings never pass sort allowlist or crash lookup helpers` trong `web/src/features/seller/SellerProductsHelpers.test.mjs` phủ:
  - `parseSellerProductsSortParam("constructor")`, `("__proto__")`, `("toString")`, `("hasOwnProperty")`, `("valueOf")`, `("prototype")` và giá trị không phải chuỗi (`null`, `undefined`, `123`, `{}`, `[]`, `Object`, `Object.prototype`) đều trả `undefined`.
  - `normalizeSellerProductsSortBy("constructor") === "newest"` (và các khóa prototype khác).
  - `buildSellerProductsUrlSearch` với `sort: "constructor"` / `"__proto__"` không ghi `sort` lên URL và xóa `sort` rác nếu đã có.
  - `buildSellerProductsRequestQuery` với `sortBy: "constructor"` không gửi `sort_by`.
  - `buildSellerProductsListContextKey` với `sortBy` không phải chuỗi (`Object`, `42`) không ném lỗi `.trim`.
  - Các helper tra cứu khác (`getStockHistoryChangeMeta`, `formatStockHistoryReason`, `getImportRowStatusMeta`, `formatCsvImportRowErrorDetail`) an toàn trước các khóa prototype.
- Bổ sung kiểm tra khóa prototype / không phải chuỗi tương ứng trong `web/src/features/seller/collections/collectionUtils.test.mjs` và `web/src/app/api/seller/media/upstreamError.test.mjs`.
- Kết quả kiểm trong `web/`:
  - `npm run lint`: **0 lỗi, 0 cảnh báo** (`exit 0`).
  - `npm run format:check`: **All matched files use Prettier code style!** (`exit 0`).
  - `npm run test:unit`: **1276/1276 đạt, 0 lỗi** (`exit 0`).
  - `npx tsc --noEmit`: **0 lỗi** (`exit 0`).
  - Không chạy `build` theo yêu cầu.
