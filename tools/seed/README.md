# NexusMart Seed (`make seed`)

Script [`seed.mjs`](./seed.mjs) nạp bộ dữ liệu chuẩn của NexusMart (chia 3 lớp **Nền / Trưng bày / Hoạt động**, dùng cho cả dev và prod) vào backend qua Gateway REST API và webhook ký HMAC-SHA256 bằng Node 24 (không thêm dependency, **không ghi trực tiếp DB**).

Bộ dữ liệu trưng bày gồm **24 cửa hàng có website xuất bản** (**4 cửa hàng thời trang** từ `web/src/data/` + **20 cửa hàng đa ngành** từ `tools/seed/data/shops/*.json`), cùng 1 gian hàng đại lý không có site ở lớp `hoat-dong` (chỉ dev).

## Cách chạy

```bash
make seed
# hoặc chạy trực tiếp (mặc định dev, đủ 3 lớp):
node --no-warnings=MODULE_TYPELESS_PACKAGE_JSON tools/seed/seed.mjs

# chỉ chạy Nền + Trưng bày trên dev:
SEED_LAYERS=nen,trung-bay node --no-warnings=MODULE_TYPELESS_PACKAGE_JSON tools/seed/seed.mjs

# xoá volume, dựng lại stack và nạp lại bộ dữ liệu mẫu sạch (trên Mac dùng nm-mac demo-reset):
make demo-reset

# chạy cho prod (cấm lớp hoat-dong, sinh mật khẩu ngẫu nhiên 0600, không in mật khẩu; container prod phải mount cả web/src):
SEED_PROFILE=prod SEED_LAYERS=nen,trung-bay SEED_PASSWORDS_FILE=/path/to/demo-accounts.json \
  SEED_GATEWAY_URL=http://gateway:8080 MAILPIT_URL=http://mailpit:8025 \
  node --no-warnings=MODULE_TYPELESS_PACKAGE_JSON tools/seed/seed.mjs
```

> Lưu ý môi trường dev: chạy E2E trên chung stack dev sẽ để lại dữ liệu rác kiểm thử trong DB; muốn về lại stack demo sạch hãy chạy `make demo-reset` (trên Mac: `nm-mac demo-reset`).

## Biến môi trường

Script tự đọc mặc định từ `.env` ở gốc repo nếu không truyền:

- `SEED_LAYERS`: danh sách lớp phân tách bằng dấu phẩy trong `{nen, trung-bay, hoat-dong}` (mặc định `nen,trung-bay,hoat-dong`). Giá trị lạ thoát mã `2`. Lớp `hoat-dong` yêu cầu đi kèm `trung-bay`.
- `SEED_PROFILE`: `dev` (mặc định) hoặc `prod`. Khi `SEED_PROFILE=prod`:
  - Từ chối lớp `hoat-dong` (thoát mã `2`).
  - Yêu cầu `SEED_PASSWORDS_FILE` (thiếu hoặc không tạo/ghi được sẽ thoát lỗi trước khi gọi API).
  - Email seller của cả **24 cửa hàng trưng bày** dùng dạng `<email_local>@shop-mau.nexusmart.invalid` (4 cửa hàng thời trang lấy `email_local` = slug cửa hàng).
  - Mật khẩu seller đọc từ `SEED_PASSWORDS_FILE` (JSON `{ "<email>": "<mật khẩu>" }`), thiếu mục thì sinh ngẫu nhiên 24 ký tự (`crypto.randomBytes`) và lưu lại file với quyền `0600`; không bao giờ in mật khẩu ra log.
- `SEED_PASSWORDS_FILE`: đường dẫn file JSON lưu mật khẩu seller cho `SEED_PROFILE=prod` (bắt buộc ở prod).
- `SEED_DATA_DIR`: thư mục chứa dữ liệu JSON chuẩn (`categories.json`, `banned-keywords.json`, `images.json`, `shops/*.json`, `activity.json`; mặc định `tools/seed/data`).
- `SEED_IMAGE_DIR`: thư mục cache ảnh WebP tải từ manifest (`<image key>.webp`; mặc định `tools/seed/.cache/images`).
- `SEED_GATEWAY_URL` / `GATEWAY_URL`: URL Gateway REST (mặc định `http://localhost:${GATEWAY_PORT:-8080}`).
- `MAILPIT_URL`: URL Mailpit API để lấy OTP đăng ký và OTP xác minh SĐT (mặc định `http://localhost:${MAILPIT_UI_PORT:-8025}`).
- `SITE_ROOT_DOMAIN`: tên miền gốc storefront (mặc định `nexusmart.localhost`).
- `SEED_CATALOG_COUNT`: số sản phẩm đại lý nạp qua `tools/catalog-gen` trên gian hàng đại lý ở lớp `hoat-dong` (mặc định `20000`, đặt `0` để bỏ qua khi cần seed nhanh). Trước khi gọi `catalog-gen`, seed tự dựng `tools/seed/.cache/catalog-image-pool.json` (`{ "<leaf slug>": [url...] }`, gồm cả ảnh tĩnh `/products/...`, `/models/...` lẫn ảnh `img:<khoá>` đã tải lên) và truyền `--image-pool=<đường dẫn>` cho `catalog-gen`.
- `ADMIN_BOOTSTRAP_EMAIL` / `ADMIN_BOOTSTRAP_PASSWORD` (hoặc `ADMIN_EMAIL` / `ADMIN_PASSWORD`): tài khoản admin bootstrap.
- `SEED_BUYER_EMAIL` / `SEED_BUYER_PASSWORD`, `SEED_SELLER_EMAIL` / `SEED_SELLER_PASSWORD` (+ biến riêng cho từng shop dev): tùy chỉnh tài khoản demo ở `SEED_PROFILE=dev`.
- `PAYMENT_WEBHOOK_SECRET` / `SHIPPING_WEBHOOK_SECRET`, `ZALOPAY_KEY2` / `ZALOPAY_APP_ID`: khóa ký webhook/IPN dùng cho đơn mẫu (VietQR, ZaloPay, vận chuyển) ở lớp `hoat-dong`.

## Ánh xạ 3 lớp dữ liệu

| Lớp | Nội dung | Dev | Prod |
| --- | --- | --- | --- |
| `nen` | Đăng nhập admin; cây danh mục 3 cấp từ `tools/seed/data/categories.json` (hội tụ trên DB cũ: đổi `parent_id`, cập nhật `commission_rate_bps`, không tạo trùng); từ khoá cấm từ `tools/seed/data/banned-keywords.json` kèm preview guard (chạy sau lớp `trung-bay`, dừng nếu khớp sản phẩm của 24 cửa hàng trưng bày hoặc `affected_count > samples.length`). | ✔ | ✔ |
| `trung-bay` | **4 cửa hàng thời trang** từ `web/src/data/shops.ts` + sản phẩm từ `web/src/data/products.ts` (hỗ trợ song song ảnh tĩnh `/products/...`, `/models/...` và ảnh `img:<khoá>` từ `images.json`/`SEED_IMAGE_DIR` tải lên SeaweedFS bằng token từng shop) + 4 bộ sưu tập + voucher `scope=shop` từ `web/src/data/vouchers.ts` + 4 website xuất bản (`bachdang-cotton`, `saigon-basics`, `danang-naturals`, `hanoi-knit`; gắn nhãn `Cửa hàng mẫu minh hoạ nền tảng NexusMart.` không lặp tiền tố); **20 cửa hàng đa ngành** từ `tools/seed/data/shops/*.json` (kiểm tra đủ khoá ảnh trong `images.json` + `SEED_IMAGE_DIR` trước khi ghi, tải ảnh tuần tự lên SeaweedFS qua `POST /api/v1/seller/media`, tạo mới hoặc hội tụ sản phẩm đã có + bộ sưu tập `MANUAL` + voucher SHOP từ `vouchers[]`, thay đệ quy `img:` trong `site.config` và xuất bản). | ✔ | ✔ |
| `hoat-dong` | Tên miền riêng cho website mẫu (`hanoi-knit.verified.test` ACTIVE trên `hanoi-knit`, `danang.pending.test` PENDING trên `danang-naturals`), gian hàng đại lý (`Kho Đại Lý NexusMart`, không site) + dựng `tools/seed/.cache/catalog-image-pool.json` + 20.000 SP qua `tools/catalog-gen --image-pool`, voucher sàn/freeship + dọn mã B15 ngừng phát hành, 3 khung Flash Sale tính theo giờ lúc chạy seed (`-1 giờ .. +30 ngày`, `+30 .. +37 ngày`, `+37 .. +44 ngày`), chương trình giảm giá shop, lịch phí tương lai +365 ngày, người mua demo + 6 đơn hàng mẫu đa trạng thái, dữ liệu mở rộng từ `tools/seed/data/activity.json` qua `lib/activity.mjs` (buyers, đơn `COD`/`VIETQR`/`ZALOPAY` gồm `SHIPPING_REDELIVERY`, đánh giá cho đơn `COMPLETED`, chat, `moderation_products` ở `PENDING`/`REJECTED`/`HIDDEN`), hội thoại chat mẫu. | ✔ | ✘ |

## Công cụ tìm và tải ảnh Pixabay

### 1. Tìm ảnh xem trước (`pixabay-search.mjs`)

```bash
# Xem đầy đủ tuỳ chọn:
node tools/seed/pixabay-search.mjs --help

# Tìm ảnh (mỗi kết quả in 1 dòng JSON gồm id, tags, user, page_url, width, height, likes, preview):
node tools/seed/pixabay-search.mjs search "ceramic tea cup" --lang en --per-page 20 --orientation horizontal

# Tra cứu ảnh theo ID Pixabay cụ thể:
node tools/seed/pixabay-search.mjs show 123456 789012
```

- Các cờ hỗ trợ cho `search`: `--lang <vi|en>` (mặc định `en`), `--per-page <3..200>` (mặc định `20`), `--page <>=1>`, `--orientation <horizontal|vertical|all>`, `--category <tên danh mục Pixabay>`, `--no-cache`.
- `PIXABAY_API_KEY` được đọc tự động từ biến môi trường hoặc `.env` ở gốc repo (thiếu khóa thoát mã `2`, không bao giờ in hay ghi khóa vào cache).
- Ảnh xem trước (~640 px) lưu tại `tools/seed/.cache/pixabay-preview/<id>.jpg`; kết quả tìm kiếm được cache 24 giờ ở `tools/seed/.cache/pixabay-search/<sha1>.json` kèm tệp khóa điều tiết giữa nhiều tiến trình.

### 2. Tải ảnh WebP về cache (`fetch-images.mjs`)

```bash
# Đọc key từ .env mà không in ra màn hình, tải toàn bộ manifest chính (hoặc chỉ định SEED_IMAGE_MANIFEST):
PIXABAY_API_KEY="$(sed -n 's/^PIXABAY_API_KEY=//p' .env)" node tools/seed/fetch-images.mjs
```

- Nén mỗi ảnh sang WebP (cạnh dài `<= 1200px`, dung lượng mỗi tệp `<= 200 KB`) vào `SEED_IMAGE_DIR` (mặc định `tools/seed/.cache/images/<key>.webp`).
- Giới hạn tổng dung lượng cache: **400 MB** (đủ cho quy mô ~2.000 ảnh của bộ dữ liệu v2).

## Tính an toàn, hội tụ và lặp lại (idempotent)

- **Hội tụ sản phẩm đã có (`lib/verticals.mjs`)**: khi gặp sản phẩm đã tồn tại trên DB (khớp theo `slug`, `sku_code` hoặc tên chuẩn hoá), seed so sánh spec với dữ liệu backend theo `category_id`, `name`, `description`, `images` (URL media theo sha256 nội dung nên ổn định) và từng SKU theo `sku_code` (`name`, `attributes`, `price_vnd`, `weight_grams`, `image_url`):
  - Nếu có khác biệt, gọi `PUT /api/v1/seller/products/{id}` với đầy đủ danh sách SKU đang hoạt động (gửi kèm `id` backend của SKU đã có để không bị vô hiệu hoá).
  - **Không bao giờ ghi đè `stock` của SKU đã có**: luôn giữ nguyên tồn kho hiện tại từ backend vì môi trường prod có đơn thật làm thay đổi tồn kho.
  - SKU có trong spec nhưng chưa có ở backend được thêm mới với `stock` của spec; SKU đang hoạt động ở backend nhưng không có trong spec được giữ nguyên.
  - Nếu sau `PUT` sản phẩm không còn ở trạng thái `APPROVED`/`OUT_OF_STOCK` (ví dụ bị chuyển về `PENDING` do kiểm duyệt), admin tự duyệt lại ngay như luồng tạo mới.
  - Số sản phẩm cập nhật được ghi nhận vào thống kê `Products` (`created=... existing=... updated=...`); lần chạy seed thứ hai trên cùng DB đạt **0 lời gọi PUT sản phẩm**.
- **Đổi tên miền phụ an toàn**: `ensurePublishedSite` gửi `subdomain` mới qua `PUT /api/v1/seller/site/draft` rồi `POST /api/v1/seller/site/publish` khi subdomain khác với DB; website đã `PUBLISHED` ở subdomain cũ chuyển sang subdomain mới trong 1 lần chạy, và lần chạy thứ hai đạt **0 lần xuất bản thừa** (nhờ `siteConfigsEqual` chuẩn hoá các trường `omitempty` của Go).
- **Duyệt lần xuất bản đầu**: website chưa từng xuất bản phải chờ duyệt (`docs/contracts.md`, quy tắc `FIRST_PUBLISH`), nên `ensurePublishedSite` dùng token admin duyệt yêu cầu vừa gửi. Nếu quy tắc đang đòi 2 người duyệt, seed dừng và chỉ tới `/admin/sites/reviews`.
- **Chống 429**: `apiRequest` tự động chờ theo header `Retry-After` (nếu thiếu thì backoff `5s → 10s → 20s → 40s → 60s → 60s`), tối đa 6 lần thử lại rồi mới báo lỗi.
- **Địa chỉ chính xác**: `ShippingDirectory.resolveLocation` không fallback sang phường đầu tiên; không khớp tỉnh/phường theo đơn vị hành chính 2025 sẽ ném lỗi kèm gợi ý.
- **Thiếu ảnh ở cửa hàng mẫu**: trước khi thực hiện bất kỳ thao tác ghi nào cho từng cửa hàng (cả 4 shop thời trang có `img:` lẫn 20 shop đa ngành), seed kiểm tra toàn bộ khoá ảnh với `images.json` và `SEED_IMAGE_DIR`.
  - Ở hồ sơ `dev` (mặc định khi `SEED_PROFILE` rỗng): khoá hợp lệ có trong `images.json` nhưng chưa có tệp trong `SEED_IMAGE_DIR` tự dùng ảnh thay thế PNG một màu sinh tại chỗ trong bộ nhớ (không ghi vào `SEED_IMAGE_DIR`, không cần `ffmpeg`/mạng); cuối bước seed in 1 dòng cảnh báo số ảnh thay thế và lệnh `fetch-images.mjs`, kết thúc mã `0`. (Khoá không có trong `images.json` vẫn bị chặn.)
  - Ở hồ sơ `prod` (`SEED_PROFILE=prod`): không bao giờ dùng ảnh thay thế; thiếu ảnh thì bỏ qua cửa hàng đó với 0 lời gọi ghi, tiếp tục các cửa hàng hợp lệ khác và kết thúc tiến trình với mã `1`.
- **Mount mã nguồn khi chạy prod**: lớp `trung-bay` import `web/src/data/vouchers.ts` (file này import `../lib/format` và `./shops`), nên container prod **bắt buộc phải mount cả thư mục `web/src`** (không chỉ `web/src/data`). Các file chỉ dành cho dev (`web/src/data/orders.ts`, `flash-sale.ts`, `tools/seed/data/activity.json`) vẫn chỉ được nạp ở lớp `hoat-dong`.

## Ước lượng thời gian chạy seed (~2.000 ảnh)

Gateway áp dụng giới hạn mặc định **`RATE_LIMIT_IP_PER_MIN=300`** (300 request/phút theo IP) và **`RATE_LIMIT_USER_PER_MIN=180`** (180 request/phút mỗi tài khoản). Vì `seed.mjs` tải ảnh tuần tự qua Gateway và tự chờ `Retry-After` khi gặp HTTP `429`:

- **Chạy lần đầu `nen,trung-bay` (DB sạch, 24 shop, ~900 SP, ~2.000 ảnh)**: khoảng 4.000–4.200 request (~2.000 upload ảnh + ~900 tạo SP + ~900 duyệt SP + danh mục/shop/bộ sưu tập/voucher/site) → **~14–16 phút** ở mức 300 request/phút.
- **Chạy lại `nen,trung-bay` (DB đã hội tụ)**: vẫn kiểm tra & upload ảnh theo sha256 (~2.000 request) + đọc đối chiếu (~300–500 request, 0 PUT SP/site) → **~8–10 phút**.
- **Chạy đủ 3 lớp `nen,trung-bay,hoat-dong` (dev)**: cộng thêm dựng `catalog-image-pool` (tải lại ảnh vào shop đại lý theo ngưỡng 180 request/phút/user) + nạp 20.000 SP đại lý qua gRPC + đơn hàng/đánh giá/chat mẫu → tổng **~25–30 phút** ở giới hạn mặc định. Đặt `SEED_CATALOG_COUNT=0` nếu không cần 20.000 SP đại lý.

## Bảng cửa hàng trưng bày & tên miền (24 website)

### 4 cửa hàng thời trang (`web/src/data/`)

| Vai trò | Email dev | Email prod (`SEED_PROFILE=prod`) | Tên cửa hàng | Subdomain mới | Tên miền riêng (chỉ dev) |
| --- | --- | --- | --- | --- | --- |
| `seller` | `seller@nexusmart.local` | `xuong-det-bach-dang@shop-mau.nexusmart.invalid` | Xưởng Dệt Bạch Đằng | `bachdang-cotton` | — |
| `seller` | `seller-saigon@nexusmart.local` | `kho-basic-sai-gon@shop-mau.nexusmart.invalid` | Kho Basic Sài Gòn | `saigon-basics` | — |
| `seller` | `seller-danang@nexusmart.local` | `soi-tu-nhien-da-nang@shop-mau.nexusmart.invalid` | Sợi Tự Nhiên Đà Nẵng | `danang-naturals` | `danang.pending.test` (PENDING) |
| `seller` | `seller-hanoi@nexusmart.local` | `det-kim-ha-noi@shop-mau.nexusmart.invalid` | Dệt Kim Hà Nội | `hanoi-knit` | `hanoi-knit.verified.test` (ACTIVE) |

### 20 cửa hàng đa ngành (`tools/seed/data/shops/*.json`)

Email seller dùng chung mẫu `<email_local>@shop-mau.nexusmart.invalid` (mật khẩu dev: `SellerDemo123!`; mật khẩu prod lưu trong `SEED_PASSWORDS_FILE`):

| File / `slug` | Tên cửa hàng | Subdomain mới |
| --- | --- | --- |
| `tra-ca-phe-cao-nguyen` | Trà & Cà Phê Cao Nguyên | `caonguyen-coffee` |
| `gom-men-lam-bat-trang` | Gốm Men Lam Bát Tràng | `menlam-ceramics` |
| `do-go-moc-dong-ky` | Đồ Gỗ Mộc Đồng Kỵ | `dongky-woodworks` |
| `bep-nho-tien-ich` | Bếp Nhỏ Tiện Ích | `bepnho-kitchen` |
| `linh-kien-so-pho-hue` | Linh Kiện Số Phố Huế | `phohue-tech` |
| `nha-co-be` | Nhà Có Bé | `nhacobe-kids` |
| `may-tre-phu-vinh` | Mây Tre Phú Vinh | `phuvinh-rattan` |
| `moc-lan-thao-moc` | Mộc Lan Thảo Mộc | `moclan-botanics` |
| `dac-san-miet-vuon` | Đặc Sản Miệt Vườn | `mietvuon-pantry` |
| `giay-do-so-tay-hue` | Giấy Dó & Sổ Tay Huế | `hue-paperworks` |
| `chan-ga-van-phuc` | Chăn Ga Lụa Vạn Phúc | `vanphuc-bedding` |
| `vuon-uom-da-lat` | Vườn Ươm Đà Lạt | `dalat-garden` |
| `nhac-cu-ben-thanh` | Nhạc Cụ Bến Thành | `benthanh-music` |
| `my-pham-sen-hong` | Mỹ Phẩm Sen Hồng | `senhong-beauty` |
| `pet-shop-meo-mun` | Pet Shop Mèo Mun | `meomun-pets` |
| `nha-sach-van-mieu` | Nhà Sách Văn Miếu | `vanmieu-books` |
| `da-ngoai-fansipan` | Dã Ngoại Fansipan | `fansipan-outdoor` |
| `giay-thu-cong-cho-lon` | Giày Thủ Công Chợ Lớn | `cholon-footwear` |
| `do-da-hang-be` | Đồ Da Hàng Bè | `hangbe-leather` |
| `bac-chau-khe` | Trang Sức Bạc Châu Khê | `chaukhe-silver` |

## Tài khoản hệ thống & demo khác (chỉ dùng cho môi trường `SEED_PROFILE=dev`)

| Vai trò | Email | Mật khẩu dev | Ghi chú |
| --- | --- | --- | --- |
| `admin` | `admin@nexusmart.local` | `AdminDevPassword123!` | Admin bootstrap (theo `.env`) |
| `buyer` | `buyer@nexusmart.local` | `BuyerDemo123!` | Nguyễn Minh Quân · SĐT đã xác minh · địa chỉ mặc định TP.HCM · 42.000 xu · 6 đơn mẫu |
| `seller` | `seller-catalog@nexusmart.local` | `SellerDemo123!` | Kho Đại Lý NexusMart (chỉ lớp `hoat-dong`, không site; chứa danh mục 20k SP) |
