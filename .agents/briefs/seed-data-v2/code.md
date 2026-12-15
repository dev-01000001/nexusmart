# CODE: seed hỗ trợ dữ liệu v2 (đổi subdomain, hội tụ SP cũ, ảnh `img:` cho thời trang)

Đọc trước `.agents/briefs/seed-data-v2/contract.md` (bắt buộc). Bạn là worker **CODE**; sửa đúng thư mục ở mục 6 của hợp
đồng. Các worker nội dung đang sửa `tools/seed/data/**` và `web/src/data/products.ts` **song song** với bạn: đừng đụng các
file đó. Test không được khoá cứng số shop, số SP hay số danh mục đọc từ thư mục dữ liệu thật; dùng fixture riêng hoặc suy
ra từ file.

## Việc 1: đổi subdomain 4 shop thời trang

- Trong `tools/seed/seed.mjs`, đổi `bach-dang`, `sai-gon`, `da-nang`, `ha-noi` theo bảng mục 1 của hợp đồng. Chỉ đổi
  subdomain; `id` tĩnh `shop-*`, slug shop và email giữ nguyên.
- `ensurePublishedSite` đã gửi `subdomain` mới qua `PUT /api/v1/seller/site/draft` rồi xuất bản. Backend
  `SaveSiteDraft` (`services/user/internal/service/sites.go`) cho đổi subdomain. Kiểm lại luồng này để chắc site đã
  `PUBLISHED` với subdomain cũ chuyển được sang subdomain mới trong một lần chạy seed, và lần chạy thứ hai không xuất bản
  lại.
- Cập nhật mọi chỗ trỏ tới **host thật của dữ liệu seed**:
  - `tests/e2e-web/**` (`lib/fixtures.mjs`, `05_custom_domains`, `06`, `07`, `24`…);
  - `tests/ui-flows/**` (kể cả `routes/site-*.txt`; đổi tên file route nếu tên chứa subdomain cũ);
  - `tests/playwright/**`;
  - `tools/seed/README.md`.

  Chuỗi ví dụ tuỳ ý trong unit test của service hay web (ví dụ `"bach-dang"` trong `sites_test.go`) thì **để nguyên**.
- `rg -n "bach-dang|sai-gon|da-nang|ha-noi|tra-ca-phe-cao-nguyen|gom-men-lam\b|do-go-dong-ky|bep-nho-tien-ich|linh-kien-so-pho-hue|nha-co-be|may-tre-phu-vinh|moc-lan-thao-moc|dac-san-miet-vuon|giay-do-so-tay-hue" tests tools/seed --glob '!tools/seed/data/**'`
  và xử lý từng chỗ dùng làm host. Lưu ý tiền tố ảnh (`gom-men-lam/logo`) **không** phải subdomain: giữ nguyên.

## Việc 2: hội tụ SP đã có cho shop đa ngành (`tools/seed/lib/verticals.mjs`)

Hiện `seedVerticalShop` thấy SP đã có thì bỏ qua. Dữ liệu v2 chuyển SP cũ sang lá cấp 3, thay ảnh logo/banner và sửa chữ,
nên trên DB đã có dữ liệu (prod) seed phải **cập nhật** SP cũ cho khớp spec.

- Trước khi code, đọc `UpdateProduct` (`services/product/internal/server/server.go:824`) và handler
  `PUT /api/v1/seller/products/{id}` (`services/gateway/internal/router/handlers_product.go:902`) để biết:
  - SKU khớp theo `sku_code` hay `id`;
  - SKU không gửi lên có bị xoá không;
  - trường `stock` của SKU có bị ghi đè không;
  - SP có bị chuyển về chờ duyệt không.
- Luật hội tụ:
  - So spec với SP backend theo: `category_id`, `name`, `description`, `images` (URL sau khi upload; URL media đã theo
    sha256 nội dung nên ổn định), và từng SKU theo `sku_code`: `name`, `attributes`, `price_vnd`, `weight_grams`,
    `image_url`.
  - Khác thì gọi `PUT /api/v1/seller/products/{id}`. Gửi đủ những gì backend cần để **không mất** SKU nào đang có.
  - **Không bao giờ** đổi `stock` của SKU đã có: giữ tồn kho backend, vì prod có đơn thật làm tồn thay đổi.
  - SKU có trong spec mà backend chưa có thì thêm với `stock` của spec. SKU backend có mà spec không có thì giữ nguyên.
  - Sau PUT, nếu SP không còn `APPROVED` thì admin duyệt lại như luồng tạo.
  - Ghi số `updated` vào thống kê `products` (`created`/`existing`/`updated`) và in ra log.
- Lần chạy seed thứ hai trên cùng DB: **0 lời gọi PUT SP**.
- Test (`tools/seed/lib/verticals.test.mjs`, dùng `apiFn` giả), mỗi ý một test:
  - (a) SP khác category và ảnh thì gọi PUT đúng một lần, payload giữ stock backend;
  - (b) chạy lại với backend đã khớp thì 0 PUT;
  - (c) SKU mới trong spec được thêm;
  - (d) SKU backend không có trong spec không bị gửi xoá;
  - (e) SP về `PENDING` sau PUT thì được duyệt lại.

## Việc 3: ảnh `img:` cho SP thời trang mới (`web/src/data/products.ts`)

Worker APPAREL sẽ thêm SP vào `web/src/data/products.ts`, có ảnh dạng chuỗi `img:<khoá>` (khoá nằm trong `images.json`)
thay cho `/products/...`. Áp dụng ở mọi trường ảnh: `image`, `gallery[]`, `colors[].image` và các trường ảnh khác mà seed
đọc. SP cũ vẫn dùng `/products/...` và `/models/...`.

- Seed lớp `trung-bay` (luồng 4 shop thời trang trong `seed.mjs`): với chuỗi `img:<khoá>`, kiểm khoá trong manifest và cache
  giống `verticals.mjs`.
  - Dev: dùng ảnh thay thế PNG nếu thiếu tệp.
  - Prod: thiếu thì dừng shop đó, theo đúng luật hiện có.
  - Upload qua `POST /api/v1/seller/media` bằng token người bán của shop, rồi dùng URL trả về khi tạo SP.

  Tái dùng hàm có sẵn trong `lib/media.mjs` và `lib/verticals.mjs`, không viết bản thứ hai.
- `buildCatalogImagePool` (`seed.mjs`, đoạn `prod.image`, `gallery`, `colors`): xử lý `img:` như khoá cache.
- `web/scripts/**` (`npm run check:data` và test của nó): chấp nhận `img:<khoá>` khi khoá có trong
  `tools/seed/data/images.json`, hoặc trong mảnh `.agents/briefs/seed-data-v2/images/apparel.json` trong giai đoạn chưa gộp.
  Báo lỗi rõ khi khoá lạ.
- Test cho phần resolve `img:` ở luồng thời trang: có khoá, thiếu khoá ở dev và ở prod.

## Việc 4: lặt vặt

- `tools/seed/fetch-images.mjs`: nâng giới hạn tổng dung lượng 80 MB lên 400 MB (khoảng 2.000 ảnh), sửa cả thông báo và
  test liên quan.
- `tools/seed/README.md`:
  - cập nhật số shop (24 có site: 4 thời trang + 20 đa ngành), bảng tài khoản, tên miền mới;
  - luồng hội tụ SP;
  - cách dùng `pixabay-search.mjs`;
  - ước lượng thời gian seed với khoảng 2.000 ảnh (giới hạn IP 300 request/phút ở gateway).
- Không sửa `tools/seed/pixabay-search.mjs` (worker P1 viết).

## Kiểm tra phải xanh

```bash
cd tools/seed && node --test seed.test.mjs fetch-images.test.mjs lib/*.test.mjs
cd web && npm run lint && npm run test:unit && npm run check:data
cd tests/e2e-web && node --check lib/fixtures.mjs   # và node --check từng file đã sửa
```

Nếu `check:data` hay test seed đỏ **chỉ vì** dữ liệu do worker khác đang sửa dở, ghi rõ trong báo cáo (tên test, lỗi). Đừng
sửa dữ liệu của họ.

## Báo xong

Ghi `.agents/briefs/seed-data-v2/reports/CODE.md` theo mục 7 hợp đồng. Có:
- kết luận về ngữ nghĩa `UpdateProduct` (SKU, stock, trạng thái) kèm `file:dòng`;
- danh sách file đã sửa.
