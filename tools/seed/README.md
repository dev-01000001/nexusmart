# NexusMart Seed (`make seed`)

Script [`seed.mjs`](./seed.mjs) nạp bộ dữ liệu chuẩn của NexusMart (chia 3 lớp **Nền / Trưng bày / Hoạt động**, dùng cho cả dev và prod) vào backend qua Gateway REST API và webhook ký HMAC-SHA256 bằng Node 24 (không thêm dependency, **không ghi trực tiếp DB**).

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
  - Email seller của cả 14 shop trưng bày dùng dạng `<email_local>@shop-mau.nexusmart.invalid` (4 shop cũ lấy `email_local` = slug shop).
  - Mật khẩu seller đọc từ `SEED_PASSWORDS_FILE` (JSON `{ "<email>": "<mật khẩu>" }`), thiếu mục thì sinh ngẫu nhiên 24 ký tự (`crypto.randomBytes`) và lưu lại file với quyền `0600`; không bao giờ in mật khẩu ra log.
- `SEED_PASSWORDS_FILE`: đường dẫn file JSON lưu mật khẩu seller cho `SEED_PROFILE=prod` (bắt buộc ở prod).
- `SEED_DATA_DIR`: thư mục chứa dữ liệu JSON chuẩn (`categories.json`, `banned-keywords.json`, `images.json`, `shops/*.json`, `activity.json`; mặc định `tools/seed/data`).
- `SEED_IMAGE_DIR`: thư mục cache ảnh WebP tải từ manifest (`<image key>.webp`; mặc định `tools/seed/.cache/images`).
- `SEED_GATEWAY_URL` / `GATEWAY_URL`: URL Gateway REST (mặc định `http://localhost:${GATEWAY_PORT:-8080}`).
- `MAILPIT_URL`: URL Mailpit API để lấy OTP đăng ký và OTP xác minh SĐT (mặc định `http://localhost:${MAILPIT_UI_PORT:-8025}`).
- `SITE_ROOT_DOMAIN`: tên miền gốc storefront (mặc định `nexusmart.localhost`).
- `SEED_CATALOG_COUNT`: số sản phẩm đại lý nạp qua `tools/catalog-gen` trên gian hàng thứ 5 ở lớp `hoat-dong` (mặc định `20000`, đặt `0` để bỏ qua khi cần seed nhanh). Trước khi gọi `catalog-gen`, seed tự dựng `tools/seed/.cache/catalog-image-pool.json` (`{ "<leaf slug>": [url...] }`) và truyền `--image-pool=<đường dẫn>` cho `catalog-gen`.
- `ADMIN_BOOTSTRAP_EMAIL` / `ADMIN_BOOTSTRAP_PASSWORD` (hoặc `ADMIN_EMAIL` / `ADMIN_PASSWORD`): tài khoản admin bootstrap.
- `SEED_BUYER_EMAIL` / `SEED_BUYER_PASSWORD`, `SEED_SELLER_EMAIL` / `SEED_SELLER_PASSWORD` (+ biến riêng cho từng shop dev): tùy chỉnh tài khoản demo ở `SEED_PROFILE=dev`.
- `PAYMENT_WEBHOOK_SECRET` / `SHIPPING_WEBHOOK_SECRET`, `ZALOPAY_KEY2` / `ZALOPAY_APP_ID`: khóa ký webhook/IPN dùng cho đơn mẫu (VietQR, ZaloPay, vận chuyển) ở lớp `hoat-dong`.

## Ánh xạ 3 lớp dữ liệu

| Lớp | Nội dung | Dev | Prod |
| --- | --- | --- | --- |
| `nen` | Đăng nhập admin; cây danh mục từ `tools/seed/data/categories.json` (hội tụ trên DB cũ: đổi `parent_id`, cập nhật `commission_rate_bps`, không tạo trùng); từ khoá cấm từ `tools/seed/data/banned-keywords.json` kèm preview guard (chạy sau lớp `trung-bay`, dừng nếu khớp SP của 14 shop trưng bày hoặc `affected_count > samples.length`). | ✔ | ✔ |
| `trung-bay` | 4 shop may mặc từ `web/src/data/shops.ts` + 18 SP (gán vào danh mục lá) + 4 bộ sưu tập + voucher `scope=shop` từ `web/src/data/vouchers.ts` + 4 site đã xuất bản (không tạo tên miền riêng; gắn nhãn `Cửa hàng mẫu minh hoạ nền tảng NexusMart.` không lặp tiền tố ở mô tả, hero và mục Giới thiệu); 10 shop đa ngành từ `tools/seed/data/shops/*.json` (kiểm tra đủ khoá ảnh trong `images.json` + `SEED_IMAGE_DIR` trước khi ghi, tải ảnh tuần tự lên SeaweedFS qua `POST /api/v1/seller/media`, tạo SP + bộ sưu tập `MANUAL` + voucher SHOP từ `vouchers[]`, thay đệ quy `img:` trong `site.config` và xuất bản). | ✔ | ✔ |
| `hoat-dong` | Tên miền riêng cho site mẫu (`hanoi-knit.verified.test`, `danang.pending.test`), gian hàng đại lý thứ 5 (`Kho Đại Lý NexusMart`) + dựng `tools/seed/.cache/catalog-image-pool.json` + 20.000 SP qua `tools/catalog-gen --image-pool`, voucher sàn/freeship + dọn mã B15 ngừng phát hành, 3 khung Flash Sale tính theo giờ lúc chạy seed (1 khung đang diễn ra từ `-1 giờ` đến `+30 ngày` và 2 khung sắp tới kế tiếp không chồng lấn `+30..+37 ngày`, `+37..+44 ngày`; chạy lại không tạo trùng và chỉ tạo mới khi khung cũ đã hết hạn), chương trình giảm giá shop, lịch phí tương lai +365 ngày, người mua demo + 6 đơn hàng mẫu đa trạng thái, dữ liệu mở rộng từ `tools/seed/data/activity.json` qua `lib/activity.mjs` (buyers, đơn `COD`/`VIETQR`/`ZALOPAY` gồm `SHIPPING_REDELIVERY`, đánh giá cho đơn `COMPLETED`, chat, `moderation_products` ở `PENDING`/`REJECTED`/`HIDDEN`; bỏ qua có log nếu chưa có file), hội thoại chat mẫu. | ✔ | ✘ |

## Tính an toàn và lặp lại (idempotent)

- **Chống 429**: `apiRequest` tự động chờ theo header `Retry-After` (nếu thiếu thì backoff `5s → 10s → 20s → 40s → 60s → 60s`), tối đa 6 lần thử lại rồi mới báo lỗi.
- **Địa chỉ chính xác**: `ShippingDirectory.resolveLocation` không còn fallback sang phường đầu tiên; không khớp tỉnh/phường theo đơn vị hành chính 2025 sẽ ném lỗi kèm gợi ý.
- **Thiếu ảnh ở shop mới**: trước khi thực hiện bất kỳ thao tác ghi nào cho một shop trong `shops/*.json`, `lib/verticals.mjs` kiểm tra toàn bộ khoá ảnh với `images.json` và `SEED_IMAGE_DIR`.
  - Ở hồ sơ `dev` (mặc định khi `SEED_PROFILE` rỗng): khoá hợp lệ có trong `images.json` nhưng chưa có tệp trong `SEED_IMAGE_DIR` tự dùng ảnh thay thế PNG một màu sinh tại chỗ trong bộ nhớ (không ghi vào `SEED_IMAGE_DIR`, không cần `ffmpeg`/mạng); cuối bước seed in 1 dòng cảnh báo số ảnh thay thế và lệnh `fetch-images.mjs`, kết thúc mã `0`. (Khoá không có trong `images.json` vẫn bị chặn.)
  - Ở hồ sơ `prod` (`SEED_PROFILE=prod`): không bao giờ dùng ảnh thay thế; thiếu ảnh thì bỏ qua shop đó với 0 lời gọi ghi, tiếp tục các shop hợp lệ khác và kết thúc tiến trình với mã `1`.
- **So sánh cấu hình site (idempotent)**: `siteConfigsEqual` chuẩn hoá các trường `omitempty` của backend Go (`pages.*.sections: []`, `blocks: []`, `settings: {}`, `open_in_new_tab: false`, mã màu hex) để lần chạy thứ 2 đạt 0 lần xuất bản thừa.
- **Mount mã nguồn khi chạy prod**: lớp `trung-bay` import `web/src/data/vouchers.ts` (file này import `../lib/format` và `./shops`), nên container prod **bắt buộc phải mount cả thư mục `web/src`** (không chỉ `web/src/data`). Các file chỉ dành cho dev (`web/src/data/orders.ts`, `flash-sale.ts`, `tools/seed/data/activity.json`) vẫn chỉ được nạp ở lớp `hoat-dong`.

## Bảng tài khoản demo (chỉ dùng cho môi trường `SEED_PROFILE=dev`)

| Vai trò | Email | Mật khẩu dev | Ghi chú / Gian hàng |
| --- | --- | --- | --- |
| `admin` | `admin@nexusmart.local` | `AdminDevPassword123!` | Admin bootstrap (theo `.env`) |
| `buyer` | `buyer@nexusmart.local` | `BuyerDemo123!` | Nguyễn Minh Quân · SĐT đã xác minh · địa chỉ mặc định TP.HCM · 42.000 xu · 6 đơn mẫu |
| `seller` | `seller@nexusmart.local` | `SellerDemo123!` | Xưởng Dệt Bạch Đằng (`bach-dang`) |
| `seller` | `seller-saigon@nexusmart.local` | `SellerDemo123!` | Kho Basic Sài Gòn (`sai-gon`) |
| `seller` | `seller-danang@nexusmart.local` | `SellerDemo123!` | Sợi Tự Nhiên Đà Nẵng (`da-nang`, `danang.pending.test`) |
| `seller` | `seller-hanoi@nexusmart.local` | `SellerDemo123!` | Dệt Kim Hà Nội (`ha-noi`, `hanoi-knit.verified.test`) |
| `seller` | `<email_local>@shop-mau.nexusmart.invalid` | `SellerDemo123!` | Các shop đa ngành trong `tools/seed/data/shops/*.json` (ở prod sinh mật khẩu riêng vào `SEED_PASSWORDS_FILE`) |
| `seller` | `seller-catalog@nexusmart.local` | `SellerDemo123!` | Kho Đại Lý NexusMart (chỉ lớp `hoat-dong`, không site; chứa danh mục 20k SP) |
