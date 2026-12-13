# Kịch bản Demo 15 phút – NexusMart

Tài liệu hướng dẫn chạy nhanh và trình diễn NexusMart trong khoảng **15 phút** theo dữ liệu seed hiện tại: nền tảng đa cửa hàng độc lập (14 website cửa hàng trưng bày), luồng mua hàng COD trên website cửa hàng, xử lý đơn và tạo vận đơn ở Kênh Người Bán, kiểm duyệt và đối soát ở Trang quản trị, cùng Trợ lý AI theo ngữ cảnh cửa hàng.

Hướng dẫn cài đặt, yêu cầu máy và xử lý lỗi khi dựng lần đầu xem tại [INSTALL.md](INSTALL.md).

---

## 1. Khởi động nhanh & cổng mặc định

### 1.1 Lệnh khởi động

```bash
# Tự sao chép .env từ .env.example (nếu chưa có), dựng toàn bộ stack, nạp dữ liệu mẫu, rồi in URL web và Mailpit
make demo
```

> **Lưu ý:** Bản clone sạch chạy `make demo` tự dùng ảnh thay thế PNG cho 10 cửa hàng đa ngành (muốn nạp ảnh thật xem mục **Ảnh dữ liệu mẫu** trong [INSTALL.md](INSTALL.md)). Nếu cần đặt lại dữ liệu sạch từ đầu (xóa toàn bộ volume DB và seed lại), chạy `make demo-reset`. Nếu muốn bỏ qua bước nạp 20.000 sản phẩm tìm kiếm để rút ngắn thời gian chuẩn bị, chạy `SEED_CATALOG_COUNT=0 make demo`.

### 1.2 Cổng mặc định (theo `.env.example`)

| Thành phần | Biến `.env` | Cổng mặc định | Địa chỉ truy cập |
|---|---|---|---|
| **Web (nền tảng & website cửa hàng)** | `WEB_PORT` | `3300` | `http://localhost:3300` (hoặc `http://nexusmart.localhost:3300`) |
| **API Gateway** | `GATEWAY_PORT` | `8080` | `http://127.0.0.1:8080` |
| **Mailpit (hộp thư cục bộ)** | `MAILPIT_UI_PORT` | `8025` | `http://127.0.0.1:8025` |
| **Grafana** *(tùy chọn, sau `make obs-up`)* | `GRAFANA_PORT` | `3400` | `http://127.0.0.1:3400` (`admin` / `nexusmart_obs_dev`) |
| **Prometheus / Alertmanager** *(sau `make obs-up`)* | `PROMETHEUS_PORT` / `ALERTMANAGER_PORT` | `9090` / `9093` | `http://127.0.0.1:9090` · `http://127.0.0.1:9093` |
| **Telegram Relay / AIOps** *(sau `make obs-up`)* | `TELEGRAM_RELAY_PORT` / `AIOPS_HTTP_PORT` | `18099` / `8092` | `http://127.0.0.1:18099/messages` · `http://127.0.0.1:8092/readyz` |

- **Đổi cổng:** Nếu máy đang dùng cổng khác hoặc bị trùng cổng, sửa trực tiếp các biến trên trong file `.env` ở gốc repo (xem danh sách đầy đủ trong `.env.example` và [INSTALL.md](INSTALL.md)) rồi chạy lại `make demo`. Khi đổi cổng, thay `3300` / `8080` / `8025` trong các URL dưới đây theo cổng trong `.env`.
- **Tên miền phụ cục bộ (`*.nexusmart.localhost`):** Chrome/Chromium hiện đại tự phân giải `*.localhost` về `127.0.0.1`. Nếu dùng trình duyệt khác hoặc muốn mở thêm tên miền riêng mẫu (`hanoi-knit.verified.test`, `danang.pending.test`), khởi chạy Chrome với cờ sau (không cần `sudo`):

```bash
google-chrome --host-resolver-rules="MAP *.nexusmart.localhost 127.0.0.1, MAP hanoi-knit.verified.test 127.0.0.1, MAP danang.pending.test 127.0.0.1" \
  http://localhost:3300
```

### 1.3 Kiểm tra nhanh trước giờ trình bày

```bash
# Kiểm tra toàn bộ container đều ở trạng thái healthy; chỉ cổng WEB_PORT và GATEWAY_PORT mở công khai, 0 cổng gRPC mở ra host
docker compose ps --format "table {{.Name}}\t{{.Status}}\t{{.Ports}}"

# Kiểm tra Gateway
curl -fsS http://127.0.0.1:8080/healthz && echo
```

---

## 2. Tài khoản demo & danh sách website cửa hàng

> **Chỉ dùng cho môi trường dev/demo cục bộ.** Mật khẩu dưới đây lấy từ cấu hình mặc định trong `.env.example` và `tools/seed/README.md`, tuyệt đối không dùng cho môi trường production.

### 2.1 Tài khoản quản trị và người mua

| Vai trò | Email | Mật khẩu dev | Ghi chú |
|---|---|---|---|
| **Siêu quản trị (`super_admin`)** | `admin@nexusmart.local` | `AdminDevPassword123!` | Tài khoản bootstrap do service `user` tạo từ `.env`; toàn quyền Trang quản trị (`/admin`) |
| **Người mua chính** | `buyer@nexusmart.local` | `BuyerDemo123!` | Nguyễn Minh Quân · số điện thoại đã xác minh · địa chỉ mặc định TP.HCM · 42.000 xu · 6 đơn mẫu nhiều trạng thái |
| **Người mua hoạt động** *(lớp `hoat-dong`)* | `b01@nexusmart.local` … `b20@nexusmart.local` | `BuyerDemo123!` | 20 tài khoản người mua mở rộng từ `tools/seed/data/activity.json` (đều đã xác minh số điện thoại và có địa chỉ mặc định) |

### 2.2 Tài khoản nhân viên quản trị (6 vai trò nội bộ)

Hệ thống phân quyền Trang quản trị gồm **6 vai trò nội bộ** (`pkg/common/auth/capabilities.json`, `web/src/lib/admin-rbac.ts`):

- `super_admin` — Siêu quản trị
- `admin` — Quản trị viên
- `moderator` — Kiểm duyệt viên
- `cskh` — Chăm sóc khách hàng
- `accountant` — Kế toán
- `ops` — Vận hành

**Hiện trạng seed:** `make seed` **không tạo sẵn tài khoản mẫu cho 5 vai trò nhân viên còn lại** (`admin`, `moderator`, `cskh`, `accountant`, `ops`). Chỉ có duy nhất tài khoản bootstrap `admin@nexusmart.local` mang vai trò `super_admin`.

Nếu cần trình diễn phân quyền theo từng vai trò trong buổi demo:

1. Đăng nhập `admin@nexusmart.local` tại `http://localhost:3300/login`.
2. Mở `http://localhost:3300/admin/settings` → chọn tab **Người dùng** → chọn **Tạo nhân viên**.
3. Điền họ tên, email công việc, chọn **Vai trò nội bộ** → chọn **Tạo & gửi email đặt mật khẩu**.
4. Mở Mailpit (`http://127.0.0.1:8025`) để lấy liên kết đặt mật khẩu cho tài khoản nhân viên vừa tạo.

### 2.3 Đủ 14 tài khoản người bán trưng bày & host website cửa hàng

Tất cả tài khoản người bán ở chế độ `SEED_PROFILE=dev` dùng chung mật khẩu dev **`SellerDemo123!`** (xem `tools/seed/README.md`). Mỗi cửa hàng trưng bày có một website độc lập tại `http://<subdomain>.nexusmart.localhost:3300`:

| # | Tên cửa hàng | Email người bán | Host website cửa hàng | Mẫu giao diện | Ghi chú |
|---|---|---|---|---|---|
| 1 | **Xưởng Dệt Bạch Đằng** | `seller@nexusmart.local` | `http://bach-dang.nexusmart.localhost:3300` | `craft-atelier` | Cửa hàng may mặc mẫu 1 (dùng chính trong kịch bản) |
| 2 | **Kho Basic Sài Gòn** | `seller-saigon@nexusmart.local` | `http://sai-gon.nexusmart.localhost:3300` | `sport-active` | Cửa hàng may mặc mẫu 2 (giao diện nền tối) |
| 3 | **Sợi Tự Nhiên Đà Nẵng** | `seller-danang@nexusmart.local` | `http://da-nang.nexusmart.localhost:3300` | `minimal-fashion` | Có tên miền riêng trạng thái `PENDING`: `danang.pending.test` |
| 4 | **Dệt Kim Hà Nội** | `seller-hanoi@nexusmart.local` | `http://ha-noi.nexusmart.localhost:3300` | `luxury-maison` | Có tên miền riêng trạng thái `ACTIVE`: `hanoi-knit.verified.test` |
| 5 | **Bếp Nhỏ Tiện Ích** | `bep-nho-tien-ich@shop-mau.nexusmart.invalid` | `http://bep-nho-tien-ich.nexusmart.localhost:3300` | `multi-sku-catalog` | Đồ bếp, gia dụng (Đà Nẵng) |
| 6 | **Đặc Sản Miệt Vườn** | `dac-san-miet-vuon@shop-mau.nexusmart.invalid` | `http://dac-san-miet-vuon.nexusmart.localhost:3300` | `dense-grid` | Đặc sản miền Tây (Cần Thơ) |
| 7 | **Đồ Gỗ Mộc Đồng Kỵ** | `do-go-dong-ky@shop-mau.nexusmart.invalid` | `http://do-go-dong-ky.nexusmart.localhost:3300` | `luxury-maison` | Đồ gỗ thủ công (Bắc Ninh) |
| 8 | **Giấy Dó & Sổ Tay Huế** | `giay-do-so-tay-hue@shop-mau.nexusmart.invalid` | `http://giay-do-so-tay-hue.nexusmart.localhost:3300` | `editorial` | Văn phòng phẩm thủ công (Huế) |
| 9 | **Gốm Men Lam Bát Tràng** | `gom-men-lam@shop-mau.nexusmart.invalid` | `http://gom-men-lam.nexusmart.localhost:3300` | `editorial` | Gốm sứ truyền thống (Hà Nội) |
| 10 | **Linh Kiện Số Phố Huế** | `linh-kien-so-pho-hue@shop-mau.nexusmart.invalid` | `http://linh-kien-so-pho-hue.nexusmart.localhost:3300` | `sport-active` | Phụ kiện công nghệ (Hà Nội) |
| 11 | **Mây Tre Phú Vinh** | `may-tre-phu-vinh@shop-mau.nexusmart.invalid` | `http://may-tre-phu-vinh.nexusmart.localhost:3300` | `minimal-fashion` | Mây tre đan thủ công (Hà Nội) |
| 12 | **Mộc Lan Thảo Mộc** | `moc-lan-thao-moc@shop-mau.nexusmart.invalid` | `http://moc-lan-thao-moc.nexusmart.localhost:3300` | `minimal-fashion` | Chăm sóc cá nhân thảo mộc (Lâm Đồng) |
| 13 | **Nhà Có Bé** | `nha-co-be@shop-mau.nexusmart.invalid` | `http://nha-co-be.nexusmart.localhost:3300` | `one-page-launch` | Đồ dùng mẹ và bé (TP.HCM) |
| 14 | **Trà Cà Phê Cao Nguyên** | `tra-ca-phe-cao-nguyen@shop-mau.nexusmart.invalid` | `http://tra-ca-phe-cao-nguyen.nexusmart.localhost:3300` | `one-page-launch` | Trà, cà phê đặc sản (Đắk Lắk) |

**Cửa hàng đại lý dữ liệu tìm kiếm (chỉ lớp `hoat-dong`, không xuất bản website riêng):**

| Tên cửa hàng | Email người bán | Mật khẩu dev | Ghi chú |
|---|---|---|---|
| **Kho Đại Lý NexusMart** | `seller-catalog@nexusmart.local` | `SellerDemo123!` | Chứa danh mục 20.000 sản phẩm phục vụ kiểm thử tìm kiếm (`tools/catalog-gen`); không có website riêng |

---

## 3. Kịch bản demo 15 phút

| Mốc thời gian | Phân đoạn | Trọng tâm |
|---|---|---|
| **00:00 – 02:00** | 1. Tổng quan nền tảng & mô hình đa cửa hàng | 14 website cửa hàng độc lập, cô lập theo host, 8 mẫu giao diện |
| **02:00 – 05:30** | 2. Người mua đặt đơn COD trên website cửa hàng | Chọn sản phẩm → giỏ hàng → thanh toán COD → nhận mã đơn |
| **05:30 – 08:30** | 3. Người bán xác nhận và tạo vận đơn giao hàng | Kênh Người Bán → **Chuẩn bị hàng** → **Tạo vận đơn** → **In vận đơn** |
| **08:30 – 11:30** | 4. Quản trị viên kiểm duyệt sản phẩm & đối soát | Trang quản trị → **Kiểm duyệt sản phẩm** → **Đối soát & sổ cái** |
| **11:30 – 13:30** | 5. Trợ lý AI trả lời theo ngữ cảnh cửa hàng | Hỏi gợi ý sản phẩm / chính sách trên website cửa hàng qua SSE |
| **13:30 – 15:00** | 6. Mở rộng tùy chọn & tổng kết | Tìm kiếm tiếng Việt 20.000 sản phẩm, Thiết kế website, Observability & AIOps |

> **Mẹo trình diễn mượt:** Cookie phiên là host-only. Bạn có thể đăng nhập người mua trên `http://bach-dang.nexusmart.localhost:3300` ở tab 1; đăng nhập người bán trên `http://localhost:3300/seller` ở tab 2 (hoặc cửa sổ riêng); và mở thêm một cửa sổ ẩn danh cho tài khoản quản trị tại `http://localhost:3300/admin` để không phải đăng xuất qua lại giữa người bán và quản trị viên trên cùng host gốc.

### Bước 1 (00:00 – 02:00) · Tổng quan nền tảng & website cửa hàng

1. Mở trang chủ nền tảng `http://localhost:3300` và chọn **Danh sách cửa hàng** (`http://localhost:3300/shops`).
2. Giới thiệu mô hình NexusMart: nền tảng đa cửa hàng độc lập; toàn bộ mua hàng diễn ra trên website cửa hàng theo tên miền phụ hoặc tên miền riêng.
3. Mở nhanh 2 website có giao diện khác hẳn nhau để minh họa cô lập theo host:
   - `http://bach-dang.nexusmart.localhost:3300` (**Xưởng Dệt Bạch Đằng**, mẫu `craft-atelier`, nền sáng).
   - `http://sai-gon.nexusmart.localhost:3300` (**Kho Basic Sài Gòn**, mẫu `sport-active`, nền tối).
   - *(Tùy chọn)* Mở `http://hanoi-knit.verified.test:3300` (**Dệt Kim Hà Nội**, tên miền riêng `ACTIVE`, mẫu `luxury-maison`).

### Bước 2 (02:00 – 05:30) · Người mua đặt đơn COD trên website cửa hàng

1. Mở `http://bach-dang.nexusmart.localhost:3300/login`.
2. Nhập email `buyer@nexusmart.local`, mật khẩu `BuyerDemo123!`, rồi chọn **Đăng nhập**.
3. Mở trang chi tiết sản phẩm `http://bach-dang.nexusmart.localhost:3300/products/ao-thun-cotton-compact-trang` (**Áo thun Cotton Compact 220gsm Trắng**).
4. Chọn màu và cỡ còn hàng, sau đó chọn **Thêm vào giỏ** (hoặc chọn trực tiếp **Mua ngay (<số tiền>)** để đi thẳng tới trang thanh toán).
5. Nếu chọn **Thêm vào giỏ**, mở `http://bach-dang.nexusmart.localhost:3300/cart` và chọn **Tiến hành thanh toán <số tiền>** (trên màn hình hẹp là **Thanh toán**) để chuyển sang `http://bach-dang.nexusmart.localhost:3300/checkout`.
6. Tại `http://bach-dang.nexusmart.localhost:3300/checkout`:
   - Địa chỉ mặc định (Nguyễn Minh Quân, Phường Xuân Hòa, Thành phố Hồ Chí Minh) và đơn vị vận chuyển mặc định đã được chọn sẵn, khung **Thanh toán** mở sẵn. *(Nếu muốn minh họa đổi địa chỉ 2 cấp hoặc đổi đơn vị vận chuyển GHN/GHTK, chọn **Sửa** ở mục tương ứng rồi chọn **Tiếp tục giao hàng** / **Tiếp tục thanh toán**.)*
   - Trong mục **Thanh toán**, chọn **Thanh toán khi nhận hàng (COD)**.
   - Chọn **Đặt hàng <số tiền> (COD)**.
7. Sau khi đặt thành công, trình duyệt chuyển tới `http://bach-dang.nexusmart.localhost:3300/orders/<id>` hiển thị trạng thái **Đã xác nhận**. Ghi nhớ mã đơn hàng (`NM-...`).
8. *(Tùy chọn)* Mở Mailpit tại `http://127.0.0.1:8025` để xem email thông báo đơn hàng gửi qua SMTP cục bộ.

### Bước 3 (05:30 – 08:30) · Người bán xác nhận và tạo vận đơn giao hàng

1. Trên host gốc, mở `http://localhost:3300/login`.
2. Nhập email `seller@nexusmart.local`, mật khẩu `SellerDemo123!`, chọn **Đăng nhập** → hệ thống đưa vào Kênh Người Bán (`http://localhost:3300/seller`).
3. Trên thanh điều hướng bên trái, chọn **Đơn hàng** (`http://localhost:3300/seller/orders`).
4. Chọn tab **Đã xác nhận**, tìm mã đơn COD vừa đặt ở Bước 2, rồi chọn nút **Chuẩn bị hàng** trên dòng đơn (đơn chuyển sang trạng thái **Đang chuẩn bị** và dòng đơn vẫn được giữ lại ngay trên màn hình hiện tại).
5. Tạo vận đơn ngay trên dòng đơn **Đã xác nhận** đó:
   - Chọn nút **Tạo vận đơn**.
   - Chọn đơn vị vận chuyển (ví dụ **Giao Hàng Nhanh (GHN)**) và gói dịch vụ trong khung mở ra, rồi chọn **Xác nhận tạo vận đơn** *(hoặc mở **Chi tiết** sang `/seller/orders/<id>` để thao tác)*.
6. Đơn hàng được gắn mã vận đơn và hiển thị nút **In vận đơn** để mở phiếu giao hàng.
   - *Ghi chú trạng thái giao vận:* Ở chế độ mock (`GHN_MODE=mock`, `GHTK_MODE=mock`), đơn chờ webhook từ đơn vị vận chuyển (`POST /webhooks/shipping/ghn`, ký HMAC-SHA256) để chuyển tiếp sang **Đang giao** và **Đã giao**. Có thể mở tab **Đang giao** hoặc **Đã giao / Hoàn tất** để chỉ các đơn mẫu đã hoàn tất chu trình do `make seed` tạo sẵn.

### Bước 4 (08:30 – 11:30) · Quản trị viên kiểm duyệt sản phẩm & xem đối soát

1. Mở cửa sổ ẩn danh tại `http://localhost:3300/login`, đăng nhập `admin@nexusmart.local` / `AdminDevPassword123!`, chọn **Đăng nhập** → hệ thống đưa vào Trang quản trị (`http://localhost:3300/admin`).
2. **Kiểm duyệt sản phẩm** (`http://localhost:3300/admin/moderation`):
   - Trên thanh điều hướng bên trái, chọn **Kiểm duyệt sản phẩm**.
   - Chọn tab **Chờ duyệt** (có sẵn 2 sản phẩm chờ duyệt do lớp `hoat-dong` tạo: *Bình gốm men rạn cổ phiên bản thử nghiệm mùa đông* và *Bộ chuyển đổi đa cổng USB-C vỏ hợp kim nhôm tản nhiệt*).
   - Chọn nút **Kiểm duyệt** trên một dòng sản phẩm để mở ngăn chi tiết.
   - Chọn **Duyệt đăng bán**, sau đó trong hộp thoại xác nhận chọn **Xác nhận duyệt**.
3. **Đối soát & sổ cái** (`http://localhost:3300/admin/reconciliation`):
   - Trên thanh điều hướng bên trái, chọn **Đối soát & sổ cái**.
   - Tại tab mặc định **Sổ cái & đối soát ngày**, đối chiếu số liệu sổ cái ghi kép (tổng Nợ = tổng Có bằng số nguyên VND).
   - Chọn ngày cần đối soát và chọn nút **Chạy đối soát ngày**.
   - Chỉ nhanh các tab khác: **COD & lịch sử** (có nút **Nhập tệp CSV đối soát COD**), **Giao dịch lệch**, **Hoàn tiền**, **Chi trả người bán**.
4. *(Tùy chọn)* Mở **Nhật ký hoạt động** (`http://localhost:3300/admin/audit-log`) để xem bản ghi kiểm toán vừa sinh ra từ thao tác duyệt sản phẩm.

### Bước 5 (11:30 – 13:30) · Trợ lý AI trả lời trên website cửa hàng

1. Quay lại website **Xưởng Dệt Bạch Đằng** (`http://bach-dang.nexusmart.localhost:3300`).
2. Ở góc dưới màn hình, chọn nút **Hỗ trợ** → trong bảng chọn kênh hỗ trợ, chọn **Trợ lý AI**.
3. Gửi một câu hỏi bằng cách chọn câu gợi ý sẵn hoặc nhập vào ô `Nhập câu hỏi...` rồi chọn nút gửi (`Gửi câu hỏi`):
   - **Gợi ý sản phẩm dưới 300.000₫** → Trợ lý AI phản hồi dạng streaming (SSE), chỉ gợi ý sản phẩm thuộc **Xưởng Dệt Bạch Đằng** (không lẫn sản phẩm cửa hàng khác), hoạt động ổn định cả ở chế độ mặc định `LLM_MODE=mock`.
   - **Chính sách đổi trả** → Trợ lý AI tra cứu kho chính sách (RAG) và trả lời trực tiếp.
4. *(Tùy chọn)* Chọn nút **Gặp nhân viên** trong khung Trợ lý AI để chuyển hội thoại sang nhân viên cửa hàng và xem phiếu hỗ trợ xuất hiện tại Trang quản trị (`http://localhost:3300/admin/support`).

### Bước 6 (13:30 – 15:00) · Mở rộng tùy chọn & tổng kết

Nếu còn thời gian hoặc hội đồng hỏi sâu thêm:

- **Thiết kế website:** Tại Kênh Người Bán, mở `http://localhost:3300/seller/site` (**Thiết kế website**) để giới thiệu 8 mẫu giao diện, bản nháp và lịch sử xuất bản.
- **Tìm kiếm tiếng Việt trên 20.000 sản phẩm:** Kiểm tra nhanh trên terminal với truy vấn không dấu qua Gateway:
  ```bash
  curl -sS "http://127.0.0.1:8080/api/v1/search?q=ao+thun&page_size=3" | head -c 500 && echo
  ```
- **Giám sát & AIOps (tùy chọn):** Bật thêm profile `obs` bằng `make obs-up`, mở Grafana `http://127.0.0.1:3400` (`admin` / `nexusmart_obs_dev`) hoặc chạy một kịch bản tiêm lỗi mẫu bằng `python3 tools/chaos/run_chaos.py --scenario stop-order --cooldown 10 --detect-timeout 90`.
- **Số liệu kiểm thử và báo cáo:** Tham chiếu [TEST_REPORT.md](TEST_REPORT.md), [SECURITY_REPORT.md](SECURITY_REPORT.md), [EVAL_REPORT.md](EVAL_REPORT.md) và [FINAL_REPORT.md](FINAL_REPORT.md).
