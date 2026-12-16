# Báo cáo worker CODE (`seed-data-v2`)

Worktree: `/Users/Apple/Document/nexusmart-seed` (nhánh `feat/seed-data-v2`). Không commit, không chạy `make up/seed/e2e`, không sửa dữ liệu trong `tools/seed/data/**`, `web/src/data/**`, hay `tools/seed/pixabay-search.mjs`.

- **Số SP / SKU / ảnh tạo mới:** 0 SP / 0 SKU / 0 ảnh (worker CODE chỉ sửa mã nguồn seed, validator, test và tài liệu).

---

## 1. Kết luận ngữ nghĩa `UpdateProduct` & `PUT /api/v1/seller/products/{id}`

Đã đọc trực tiếp `services/product/internal/server/server.go` và `services/gateway/internal/router/handlers_product.go`:

1. **Ánh xạ gateway → gRPC:**
   - `handleSellerUpdateProduct` (`services/gateway/internal/router/handlers_product.go:902-939`) nhận `category_id`, `name`, `slug`, `description`, `images`, `status`, `skus` (`skuInputBody` tại `handlers_product.go:104-113`, chuyển qua `toProtoSKUInputs` tại `handlers_product.go:226-241` gồm `id`, `sku_code`, `name`, `attributes`, `price_vnd`, `stock`, `weight_grams`, `image_url`).
2. **SKU khớp theo `id`, không phải `sku_code` cho SKU đang hoạt động:**
   - `UpdateProduct` (`services/product/internal/server/server.go:960-976`) lập bảng `activeByID[sk.ID]` cho SKU khác `INACTIVE` và `inactiveByCode[sk.SKUCode]` cho SKU `INACTIVE`.
   - Khi `in.ID != ""` (`server.go:1021-1026`, `1051-1071`), backend tìm trong `activeByID[in.ID]` và cập nhật tại chỗ bằng `q.UpdateSKUMetadata`. Nếu `in.ID` không thuộc `activeByID` sẽ trả `NotFound`.
   - Khi `in.ID == ""`, backend không khớp vào `activeByID`: nếu `in.SKUCode` có trong `inactiveByCode` (`server.go:1084-1134`) thì kích hoạt lại (`ReactivateSKUOptimistic`), ngược lại tạo SKU mới (`q.CreateSKU`, `server.go:1135-1168`).
   - Do đó, khi cập nhật SKU đã tồn tại trong `PUT`, bắt buộc gửi kèm `id` backend của SKU đó.
3. **SKU không gửi lên bị vô hiệu hoá (`INACTIVE`) nếu mảng `skus` không rỗng:**
   - Nếu `len(req.GetSkus()) == 0`, khối cập nhật SKU (`server.go:1018`) được bỏ qua hoàn toàn.
   - Nếu `len(req.GetSkus()) > 0`, mọi SKU đang hoạt động có `id` không nằm trong `keptIDs` đều bị gọi `q.DeactivateSKU(ctx, oldID)` (`server.go:1029-1043`).
   - Do đó, payload `PUT` phải gửi đủ toàn bộ SKU đang hoạt động hiện có của backend (kể cả SKU backend có mà spec không có) để không vô hiệu hoá nhầm SKU nào.
4. **Trường `stock` của SKU bị ghi đè nếu khác `cur.Stock`:**
   - Với SKU khớp theo `in.ID`: `if in.Stock != cur.Stock` (`server.go:1053-1056`) gọi `applySKUStockChange` (ghi đè tồn kho và ghi `stock_history`; nếu thiếu `stock` trong JSON thì Go giải mã thành `0` và sẽ ghi đè thành `0`).
   - Khi `in.Stock == cur.Stock`, backend bỏ qua `applySKUStockChange`, không sửa tồn kho và không tăng version.
   - Do đó, mọi SKU đã có ở backend bắt buộc gửi `stock: existingSku.stock` (tồn kho hiện tại ở backend), chỉ SKU mới (không có `id`) mới gửi `stock` từ spec.
5. **Trạng thái sản phẩm sau `PUT`:**
   - Khi `req.Status` để trống (`PRODUCT_STATUS_UNSPECIFIED`), `resolveUpdatedProductStatus` (`server.go:942`, `2967-2970`) giữ nguyên `existing.Status`.
   - Tuy nhiên `checkProductModeration` (`server.go:991-1016`) chạy lại kiểm duyệt nội dung: nếu khớp thêm từ khoá `REVIEW` mới (chưa có trong `existing.FlaggedKeywords`), backend **hạ trạng thái** từ `APPROVED`/`OUT_OF_STOCK` xuống `PENDING` (`server.go:1011-1014`).
   - Ngoài ra `server.go:1172-1185` đồng bộ `APPROVED` ↔ `OUT_OF_STOCK` theo `CountActiveInStockSKUsByProduct`; `AdminReviewProduct` (`server.go:1383`, `1409-1412`) coi `APPROVED` và `OUT_OF_STOCK` đều là trạng thái đã duyệt.
   - Do đó, sau `PUT`, nếu `backendProd.status !== "APPROVED" && backendProd.status !== "OUT_OF_STOCK"`, seed gọi `POST /api/v1/admin/products/{id}/review` (`APPROVE`) để duyệt lại.

---

## 2. Đã làm gì

### Việc 1: Đổi subdomain 4 shop thời trang & kiểm tra luồng chuyển subdomain
- Đổi subdomain trong `tools/seed/seed.mjs` (`buildShowcaseSiteSpecs`, `seedChatSampleData`, `legacySubdomainByShopId`) sang `bachdang-cotton`, `saigon-basics`, `danang-naturals`, `hanoi-knit`; giữ nguyên `shop-*`, slug shop, email, collection slug, và 2 tên miền riêng dev (`hanoi-knit.verified.test`, `danang.pending.test`).
- Đối chiếu `SaveSiteDraft` + `PublishSite` (`services/user/internal/service/sites.go:325-760`, `services/user/queries/site.sql:9-15,284-299`) và `ensurePublishedSite` (`tools/seed/lib/verticals.mjs:384-432`): khi site đã `PUBLISHED` với subdomain cũ, `subdomainMatches = false` khiến `ensurePublishedSite` gửi `PUT /api/v1/seller/site/draft` (cập nhật `sites.subdomain` + `domains` host) rồi `POST /api/v1/seller/site/publish` trong 1 lần chạy; lần chạy thứ hai `subdomainMatches = true` và `siteConfigsEqual = true` nên đạt 0 lần xuất bản thừa. Đã thêm test xác minh trong `tools/seed/seed.test.mjs`.
- Cập nhật mọi chỗ dùng host thật của dữ liệu seed trong `tests/e2e-web/**`, `tests/ui-flows/**` (gồm đổi tên 3 file route `site-saigon-basics.txt`, `site-danang-naturals.txt`, `site-hanoi-knit.txt`), `tests/playwright/**`, và `tools/seed/README.md`. Giữ nguyên toàn bộ tiền tố ảnh, slug shop, slug bộ sưu tập và fixture unit test không dùng làm host thật.

### Việc 2: Hội tụ SP đã có cho shop đa ngành (`tools/seed/lib/verticals.mjs`)
- Viết và export `buildVerticalProductUpdatePayload` và tích hợp vào `seedVerticalShop`:
  - So khớp `category_id`, `name`, `description`, `images`, và từng SKU theo `sku_code` (`name`, `attributes` không phụ thuộc thứ tự khoá, `price_vnd`, `weight_grams`, `image_url`).
  - Khi có khác biệt: gọi `PUT /api/v1/seller/products/{id}` gửi đủ mọi SKU đang hoạt động (gửi `id` + `stock` backend cho SKU đã có; thêm SKU mới từ spec không có `id` với `stock` spec; giữ nguyên SKU backend không có trong spec).
  - Sau `PUT`, nếu trạng thái không phải `APPROVED`/`OUT_OF_STOCK` thì admin duyệt lại.
  - Ghi thống kê `products.updated` trong `seedVerticalShop`, `seedVerticalShops`, `seed.mjs` và in `updated=` ở bảng `Seed Summary`.
- Viết đủ 5 test hội tụ (a)–(e) trong `tools/seed/lib/verticals.test.mjs`, đồng thời bỏ khoá cứng `realSpecs.length === 10` thành `>= 10`.

### Việc 3: Hỗ trợ ảnh `img:` cho SP thời trang mới
- Export `collectImageTokens` từ `tools/seed/lib/verticals.mjs` và tái dùng `findMissingImageKeys`, `uploadImage` (`lib/media.mjs`), `replaceImageTokens`, `loadImagesManifest` (`lib/verticals.mjs`) trong `tools/seed/seed.mjs` (không viết bản thứ hai).
- Viết `collectApparelProductImageKeys`, `preflightApparelShopImages`, `seedLegacyApparelProducts` trong `tools/seed/seed.mjs`: kiểm khoá `img:<khoá>` ở `image`, `onModelImage`, `gallery[]`, `colors[].image` theo từng shop trước khi ghi (dev dùng fallback PNG nếu thiếu tệp cache, chặn nếu thiếu khoá manifest; prod dừng shop thiếu ảnh với 0 lời gọi ghi và thoát mã 1 sau khi xong các shop hợp lệ), upload qua `POST /api/v1/seller/media` bằng token người bán của shop, giữ nguyên ảnh tĩnh `/products/...` và `/models/...`.
- Cập nhật `buildCatalogImagePool` trong `tools/seed/seed.mjs` để xử lý `img:` trên `legacyProducts` (`image`, `onModelImage`, `gallery[]`, `colors[].image`) dùng chung helper `enqueueImageKey` với shop đa ngành.
- Cập nhật `resolveLegacyProductCategorySlug` để hỗ trợ SP thời trang mới (kể cả khi dùng lá mới trực tiếp hoặc khác bộ matcher cũ).
- Cập nhật `web/scripts/check-data.mjs` + `web/scripts/check-data.test.mjs`:
  - Thêm `loadApparelAllowedImageKeys` và `validateApparelProductImages` chấp nhận `img:<khoá>` khi khoá có trong `tools/seed/data/images.json` hoặc mảnh `.agents/briefs/seed-data-v2/images/apparel.json`, báo lỗi rõ khi khoá lạ hoặc sai định dạng.
  - Gỡ khoá cứng số 18 SP trong `check-data.mjs` và `seed.test.mjs` (kể cả T33 CLI test suy khoá `img:` trực tiếp từ `PRODUCTS`).
- Thêm test cho luồng resolve `img:` ở thời trang (có khoá, thiếu cache dev fallback, thiếu khoá manifest dev/prod, thiếu cache prod) và `buildCatalogImagePool` trong `tools/seed/seed.test.mjs`.

### Việc 4: Nâng giới hạn `fetch-images.mjs` & cập nhật `tools/seed/README.md`
- `tools/seed/fetch-images.mjs`: nâng `MAX_TOTAL_BYTES` từ `80 MB` lên `400 MB`, xuất `MAX_TOTAL_BYTES` và `formatTotalSizeLimitError` để thông báo lỗi hiển thị `400 MB`; thêm unit test trong `tools/seed/fetch-images.test.mjs`.
- `tools/seed/README.md`: cập nhật đủ 24 shop có site (4 thời trang + 20 đa ngành), bảng tài khoản & tên miền mới, luồng hội tụ SP và ảnh `img:` thời trang, cách dùng `pixabay-search.mjs` và `fetch-images.mjs` (400 MB), cùng ước lượng thời gian seed ~2.000 ảnh theo giới hạn IP 300 request/phút và user 180 request/phút ở gateway.

---

## 3. Danh sách file đã sửa / đổi tên

- `tools/seed/seed.mjs`
- `tools/seed/seed.test.mjs`
- `tools/seed/lib/verticals.mjs`
- `tools/seed/lib/verticals.test.mjs`
- `tools/seed/fetch-images.mjs`
- `tools/seed/fetch-images.test.mjs`
- `tools/seed/README.md`
- `web/scripts/check-data.mjs`
- `web/scripts/check-data.test.mjs`
- `tests/e2e-web/lib/fixtures.mjs`
- `tests/e2e-web/05_custom_domains.test.mjs`
- `tests/e2e-web/06_search_chat_assistant.test.mjs`
- `tests/e2e-web/07_returns_seller_admin.test.mjs`
- `tests/playwright/playwright.config.ts`
- `tests/playwright/README.md`
- `tests/ui-flows/lib.mjs`
- `tests/ui-flows/extra-shots.mjs`
- `tests/ui-flows/platform.mjs`
- `tests/ui-flows/run.mjs`
- `tests/ui-flows/site.mjs`
- `tests/ui-flows/states.mjs`
- `tests/ui-flows/templates.mjs`
- `tests/ui-flows/routes/site.txt`
- `tests/ui-flows/routes/site-sai-gon.txt` → `tests/ui-flows/routes/site-saigon-basics.txt`
- `tests/ui-flows/routes/site-da-nang.txt` → `tests/ui-flows/routes/site-danang-naturals.txt`
- `tests/ui-flows/routes/site-ha-noi.txt` → `tests/ui-flows/routes/site-hanoi-knit.txt`

---

## 4. Lệnh kiểm đã chạy và kết quả

| Lệnh | Kết quả |
| --- | --- |
| `cd tools/seed && node --test seed.test.mjs fetch-images.test.mjs lib/*.test.mjs` | **XANH** (`83/83` pass, 0 fail) |
| `cd web && npm run lint` | **XANH** (0 lỗi, 0 cảnh báo) |
| `cd web && npm run format:check && npx prettier --check scripts/check-data.mjs scripts/check-data.test.mjs` | **XANH** |
| `cd web && npm run test:unit` | **XANH** (`1618/1618` pass, 0 fail; gồm `17/17` trong `scripts/check-data.test.mjs`) |
| `node --check` cho mọi file `.mjs` đã sửa ở `tests/e2e-web/**` và `tests/ui-flows/**` + `node --test tests/ui-flows/lib.test.mjs` | **XANH** (`3/3` pass) |
| `cd web && npm run check:data` | **11/12 mục XANH**, **mục 12 (`tools/seed/data contract`) ĐỎ chỉ vì dữ liệu đang chuyển dở bởi worker khác** (xem mục 5) |

---

## 5. Phần chưa xong / lưu ý cho manager

- Không có phần code nào trong phạm vi worker CODE bị bỏ dở.
- **Lý do `npm run check:data` đỏ ở mục 12 (`tools/seed/data contract`):**
  - Toàn bộ `110/110` lỗi đều là lỗi `category_slug "<slug cấp 2>" không phải danh mục lá trong categories.json` vì worker P1 đã nâng `tools/seed/data/categories.json` lên cây 3 cấp (commit `fa40d2a0`), trong khi các file dữ liệu chưa được worker nội dung cập nhật sang lá cấp 3:
    - **104 lỗi** trên 10 file `tools/seed/data/shops/*.json` cũ (`bep-nho-tien-ich`, `dac-san-miet-vuon`, `do-go-moc-dong-ky`, `giay-do-so-tay-hue`, `gom-men-lam-bat-trang`, `linh-kien-so-pho-hue`, `may-tre-phu-vinh`, `moc-lan-thao-moc`, `nha-co-be`, `tra-ca-phe-cao-nguyen`);
    - **6 lỗi** trên `tools/seed/data/activity.json` (`activity.moderation_products[0..5].product` vẫn trỏ vào `gom-su-my-nghe`, `phu-kien-dien-thoai-may-tinh`, `cham-soc-co-the-toc`, `gia-dung-dien-nho`, `tra-ca-phe`, `qua-tang-thu-cong`).
  - **Lưu ý:** Worker nội dung đang phụ trách 20 file `shops/*.json`, nhưng manager cần nhớ cập nhật thêm 6 mục `category_slug` trong `tools/seed/data/activity.json` sang lá cấp 3 trước khi nghiệm thu `check:data`.
- `tests/playwright` không có `node_modules` cài sẵn trong worktree nên chưa chạy `npx tsc --noEmit` ở đó (chỉ sửa duy nhất chuỗi URL mặc định trong `tests/playwright/playwright.config.ts`).

---

## Sửa lỗi `img:` ở web

### Nguyên nhân
- 82 SP thời trang mới trong `web/src/data/products.ts` dùng chuỗi `img:apparel/<khoá>` cho `image`, `gallery[]`, `colors[].image`.
- `fromContent` trong `web/src/lib/catalog-map.ts` rải `...content` và sao chép `colors = [...content.colors]`, nên các chuỗi `img:` lọt thẳng vào view model lúc chạy (hỏng `<Image src>` ở `FlashSaleClient.tsx` và khiến `SiteProductCard`/`SitePdpView` phải bỏ toàn bộ ảnh sản phẩm về ảnh nền mặc định thay vì ảnh backend đã upload).
- `searchProducts` trong `web/src/lib/search.ts` có tham số mặc định `catalog = PRODUCTS`, có thể trả về đối tượng chứa chuỗi `img:` nếu được gọi không truyền danh mục đã merge.

### Thay đổi đã thực hiện
1. **Guard dùng chung (`web/src/lib/product-image.ts`):**
   - Tách một module thuần nhỏ không phụ thuộc I/O gồm `DEFAULT_PRODUCT_FALLBACK_IMAGE`, `isSeedImageToken`, `usableProductImageUrl` và `stripSeedImageTokens`.
   - `stripSeedImageTokens(product, fallbackImage)` chặn mọi token `img:` ở `image`, `gallery`, `colors[].image`, và bỏ các trường ảnh phụ `onModelImage`, `videoPoster`, `videoUrl` nếu bắt đầu bằng `img:`; sản phẩm không chứa `img:` (18 SP cũ hoặc SP đã merge sạch) được trả lại nguyên tham chiếu.
2. **Xử lý merge ảnh backend trong `web/src/lib/catalog-map.ts`:**
   - Trong `fromContent`:
     - Thu `backendImages` từ `p.images` (lọc qua `usableProductImageUrl`) và lập bảng `backendImageByColorCode` bằng cách khớp `content.skus` (`colorCode` → `sku_code`) sang `s.image_url` hợp lệ đầu tiên của màu đó.
     - Tính `fallbackImage` bỏ qua `content.image` dạng `img:` (`backendImages[0] || usableProductImageUrl(content.image) || firstSkuImage || DEFAULT_PRODUCT_FALLBACK_IMAGE`).
     - Với `image` / `gallery` chứa `img:`: lấy từ `backendImages` (`p.images`), dự phòng sang `[image]` khi `p.images` rỗng.
     - Với `colors[].image` dạng `img:`: lấy `backendImageByColorCode.get(c.code) || fallbackImage`; SKU phát sinh (`extraSkus`) cũng lọc `s.image_url` qua `usableProductImageUrl`.
     - Cuối `fromContent` gọi `stripSeedImageTokens(..., fallbackImage)` để bỏ `onModelImage`, `videoPoster`, `videoUrl` dạng `img:` và bảo đảm không còn chuỗi `img:` nào thoát ra.
     - Giữ nguyên 100% hành vi của 18 SP cũ (ảnh `/products/`, `/models/`, `/atmosphere/` không bắt đầu bằng `img:`).
   - Trong `generic` và `mergeCategories`: lọc `p.images`, `s.image_url`, `featuredImage` qua `usableProductImageUrl` để không lọt `img:` lạc.
3. **Rà mọi nơi dùng `PRODUCTS` lúc chạy:**
   - `web/src/lib/catalog.ts`, `web/src/lib/server/sites.ts`, `web/src/lib/server/collections.ts`, `web/src/lib/server/shopSearch.ts`, `web/src/features/site/siteContext.server.ts`, `web/src/app/(site)/s/[host]/page.tsx`: toàn bộ chỉ truyền `PRODUCTS` vào `mergeProducts` (đã chặn tập trung tại `catalog-map.ts`).
   - `web/src/features/platform/legacy.server.ts`: chỉ đọc `content.shopId` để tìm site của shop rồi gọi `loadPublicSiteProduct` (đi qua `mergeProducts`) và trả về URL chuyển hướng, không đưa ảnh ra DOM.
   - `web/src/lib/search.ts`: cho kết quả trả về của `searchProducts` đi qua cùng guard dùng chung `stripSeedImageTokens` để kể cả khi gọi với mặc định `catalog = PRODUCTS` cũng không để lọt chuỗi `img:` ra DOM.
4. **Unit test (`node --test`):**
   - `web/src/lib/catalog-map.test.mjs`: thêm 4 test cho `mergeProducts` / `mergeCategories` (SP có `img:` lấy `image` & `gallery` từ `p.images`, `colors[].image` từ SKU `image_url` theo màu hoặc `fallbackImage`, bỏ `onModelImage`/`videoPoster`/`videoUrl` dạng `img:`; dự phòng khi `p.images` / SKU rỗng; 18 SP cũ giữ nguyên `/products/`, `/models/`, `/atmosphere/`; lọc `img:` lạc ở `generic` và `mergeCategories`).
   - `web/src/lib/catalog.test.mjs`: thêm 2 test trên toàn bộ `PRODUCTS` thật (82 SP `img:` lấy ảnh backend và không còn chuỗi `img:`, 18 SP cũ giữ nguyên ảnh tĩnh) và test `searchProducts` mặc định không làm lọt `img:`.

### Danh sách file đã sửa trong đợt sửa lỗi này
- `web/src/lib/product-image.ts` (mới)
- `web/src/lib/catalog-map.ts`
- `web/src/lib/search.ts`
- `web/src/lib/catalog-map.test.mjs`
- `web/src/lib/catalog.test.mjs`

### Kiểm chứng sau khi sửa
| Lệnh | Kết quả |
| --- | --- |
| `cd web && npm run lint` | **XANH** (0 lỗi, 0 cảnh báo) |
| `cd web && npm run format:check` + `prettier --check` trên 5 file sửa/thêm | **XANH** |
| `cd web && npm run test:unit` | **XANH** (`1624/1624` pass, 0 fail) |
| `cd web && NEXT_DIST_DIR=.next-seedv2 npm run build` | **XANH** (108/108 static pages; First Load JS `/s/[host]` 274 kB, `/s/[host]/products/[slug]` 283 kB — dưới ngân sách 296 kB). Đã hoàn nguyên `web/tsconfig.json`, `web/next-env.d.ts` và xoá thư mục tạm `web/.next-seedv2`. |

---

## Sửa lỗi T33

### Nguyên nhân
- Khi chạy với dữ liệu thật đã gộp (APPAREL thêm 205 khoá `img:apparel/*` vào `tools/seed/data/images.json`) ở chế độ `SEED_PROFILE=prod` với cache ảnh rỗng, `preflightApparelShopImages` bỏ đúng 4 shop thời trang nhưng `seedLegacyShopVouchers` (bước 3c-bis) không có cơ chế bỏ qua shop thời trang đã bị hủy vì thiếu ảnh nên ném `Seed failed: No seller found for legacy shop voucher BACHDANG20 (shop-bach-dang)`, chặn các bước sau (`seedShowcaseSites`, `seedVerticalShops`, bảng `Seed Summary`, và thông báo tổng hợp shop bị bỏ).
- Ngoài ra, `seedShowcaseCollections` và `seedShowcaseSites` trước đó chỉ dùng cờ boolean `skipMissingShops` âm thầm `continue` không log, còn các hàm phụ thuộc khác (`seedShowcaseCustomDomains`, `seedShopDiscountPrograms`, `seedDemoOrders`, `seedChatSampleData`) chưa đi qua một guard thống nhất; cuối `main()` gộp chung shop thời trang bị bỏ vào tiêu đề `Vertical shops skipped due to missing images:`.

### Thay đổi đã thực hiện
1. **Guard dùng chung `resolveSeededApparelSeller` trong `tools/seed/seed.mjs`:**
   - Thêm hàm dùng chung `resolveSeededApparelSeller(sellerByStaticShopId, staticShopId, { stepLabel, skippedShopIds, skipMissingShops, missingErrorMessage, logger })`:
     - Nếu `staticShopId` nằm trong `skippedShopIds` (tập shop thời trang bị hủy do thiếu ảnh, hoặc `skipMissingShops`), ghi log `[skip] Skipping <step> for aborted apparel shop "<shopId>" (missing images)` và trả `null`.
     - Nếu thiếu seller ngoài ý muốn (không nằm trong `skippedShopIds`), vẫn ném lỗi `missingErrorMessage` như cũ để không nuốt bug thật.
   - Đưa toàn bộ các bước phụ thuộc shop thời trang qua cùng guard này: `seedShowcaseCollections`, `seedLegacyShopVouchers`, `seedShowcaseSites` (đồng thời bỏ qua gọi `GET /api/v1/site-templates` nếu toàn bộ 4 shop thời trang đều bị bỏ), `seedShowcaseCustomDomains`, `seedShopDiscountPrograms`, `seedDemoOrders`, `seedChatSampleData`.
   - Trong `main()`, lập `skippedApparelShopIds` từ `failedApparelShops` (cả bước 3a và `apparelProdResult.failedShops`, đồng thời xóa khỏi `sellerByStaticShopId` nếu có shop hủy ở bước 3b) và truyền xuống mọi bước phụ thuộc để các shop hợp lệ khác (thời trang lẫn đa ngành) vẫn chạy hết.
2. **Báo cáo tổng hợp thống nhất (`reportSkippedShowcaseShops` / `reportFailedVerticalShops` / `guardActivityAgainstFailedVerticalShops`):**
   - Tách rõ 2 mục khi tổng hợp cuối `main()` và trước lớp `hoat-dong`:
     - `Apparel shops skipped due to missing images:` (khi có shop thời trang bị bỏ),
     - `Vertical shops skipped due to missing images:` (khi có shop đa ngành bị bỏ),
     - Giữ tương thích ngược cho `reportFailedVerticalShops` và thoát mã `1` khi bất kỳ mục nào khác rỗng.
3. **Cập nhật T33 & thêm unit test trong `tools/seed/seed.test.mjs`:**
   - Cập nhật T33 kiểm đủ 4 nhánh với dữ liệu thật (`PRODUCTS`, `categories.json` + 1 shop đa ngành):
     - **Case A (`dev`, cache rỗng):** thoát mã `0`, upload đủ ảnh thay thế PNG duy nhất, tạo đủ 5 shop, không in dòng skipped.
     - **Case B (`prod`, cache rỗng):** không crash `Seed failed:`, log `[skip]` cho collection/voucher/site của shop thời trang bị bỏ, chạy tiếp `seedVerticalShops`, in cả `Apparel shops skipped due to missing images:` (đủ 4 slug) lẫn `Vertical shops skipped due to missing images:` (`gom-men-lam-bat-trang`), 0 upload, thoát mã `1`.
     - **Case B2 (`prod`, cache thiếu 1 ảnh của `shop-bach-dang`):** chỉ bỏ `xuong-det-bach-dang` và bước phụ thuộc của nó; 3 shop thời trang còn lại + 1 shop đa ngành chạy xong toàn bộ (4 shop, 4 site, 4 bộ sưu tập, 3 shop voucher, ảnh WebP thật), in `Apparel shops skipped due to missing images:` chỉ liệt kê `xuong-det-bach-dang` và thoát mã `1`.
     - **Case C (`dev`, có cache thật):** thoát mã `0`, không cảnh báo ảnh thay thế, 5 shop, ảnh WebP thật.
   - Thêm unit test cho `resolveSeededApparelSeller`, các hàm phụ thuộc, lỗi chặt khi thiếu ngoài ý muốn, `reportSkippedShowcaseShops`, và `guardActivityAgainstFailedVerticalShops`.

### File đã sửa
- `tools/seed/seed.mjs`
- `tools/seed/seed.test.mjs`

### Kiểm chứng
| Lệnh | Kết quả |
| --- | --- |
| `cd tools/seed && node --test seed.test.mjs fetch-images.test.mjs pixabay-search.test.mjs lib/*.test.mjs` | **XANH** (`93/93` pass, 0 fail) |
| `node --check tools/seed/seed.mjs && node --check tools/seed/seed.test.mjs` | **XANH** |
