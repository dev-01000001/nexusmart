# Hướng dẫn cài đặt và chạy NexusMart (bản nháp)

Tài liệu ngắn hướng dẫn dựng nhanh toàn bộ hệ thống NexusMart trên máy cục bộ bằng Docker Compose để chạy thử hoặc trình diễn. Kịch bản trình diễn 15 phút và danh sách tài khoản xem tại [DEMO.md](DEMO.md).

---

## 1. Yêu cầu máy

- **Docker:** Docker Desktop (macOS / Windows) hoặc Docker Engine + Docker Compose v2 (Linux).
- **Công cụ trên máy chủ (host):** Node.js **24** (để chạy `tools/seed/seed.mjs` dùng TypeScript type stripping), `make` và `bash`.
- **RAM:** Toàn bộ stack khi chạy (30 container tính cả bộ observability) tiêu thụ khoảng **3,7 GB RAM** (đo thực tế trên stack audit). Khuyến nghị máy có **từ 8 GB RAM trống trở lên** để build mượt các service Rust (`payment`, `aiops`) và Next.js (`web`).
- **Ổ đĩa:** Khuyến nghị còn trống khoảng **15–20 GB** cho base image, build cache (Go, Rust, Node), 15 image build từ mã nguồn và các volume dữ liệu (PostgreSQL, pgvector, Meilisearch, Redis, NATS, SeaweedFS).

---

## 2. Những gì cần mạng ngoài lúc build và seed

### Lúc build (`docker compose up -d --build`)

Lần build đầu tiên từ mã nguồn mất khoảng **17 phút** và cần kết nối Internet cho:

- **Kéo base image & image hạ tầng:** `golang:1.22-alpine`, `alpine:3.20`, `rust:1-slim-bookworm`, `debian:bookworm-slim`, `node:24-alpine`, `postgres:16-alpine`, `pgvector/pgvector:0.8.7-pg16`, `getmeili/meilisearch:v1.58.0`, `redis:7-alpine`, `nats:2.10-alpine`, `axllent/mailpit:v1.20`, `otel/opentelemetry-collector-contrib:0.108.0`, `chrislusf/seaweedfs:4.55` (và thêm Prometheus, Alertmanager, Loki, Promtail, Tempo, cAdvisor, Grafana nếu bật `make obs-up`).
- **Tải thư viện phụ thuộc khi biên dịch:** gói `apk` / `apt-get`, Go modules (`go mod download`), Rust crates (`cargo build --release --locked`), và gói npm (`npm ci` trong `web/Dockerfile`).
- **Tải Google Fonts khi build `web`:** `web/src/lib/fonts.ts` dùng `next/font/google` để tải 5 bộ font (`Inter`, `Work Sans`, `Be Vietnam Pro`, `IBM Plex Sans`, `Plus Jakarta Sans`) trong bước `npm run build`.

### Lúc seed (`make seed` / tải ảnh)

- **Ảnh dữ liệu mẫu:** Tải ảnh về cache cục bộ bằng `tools/seed/fetch-images.mjs` cần mạng ngoài (Pixabay API / Openverse) — xem chi tiết ở Mục 6.
- **Nạp 20.000 sản phẩm tìm kiếm (`SEED_CATALOG_COUNT=20000`):** Nếu chạy qua container `e2e`, lần đầu cần image `golang:1.22-alpine` và tải Go modules của `tools/catalog-gen` khi chưa có cache. (Có thể đặt `SEED_CATALOG_COUNT=0` để bỏ qua bước này.)

> Sau khi đã build image và nạp dữ liệu mẫu xong, toàn bộ hệ thống mặc định chạy ở chế độ mock (`LLM_MODE=mock`, `EMBEDDING_MODE=mock`, `VIETQR_MODE=mock`, `ZALOPAY_MODE=mock`, `GHN_MODE=mock`, `GHTK_MODE=mock`, `CF_MODE=mock`, `SMS_MODE=mock`, `AIOPS_DRY_RUN=true`) nên có thể trình diễn không cần Internet và không cần API key trả phí.

---

## 3. Chạy nhanh bằng một lệnh

Tại thư mục gốc repository:

```bash
make demo
```

Lệnh `make demo` thực hiện tuần tự 4 việc và **không xóa volume hiện có**:

1. Nếu chưa có file `.env`, tự sao chép từ `.env.example` và in một dòng thông báo.
2. Chạy `docker compose up -d --build --wait` để dựng 21 container mặc định (8 hạ tầng + 11 microservice nghiệp vụ + `gateway` + `web`) và chờ tất cả `healthy`.
3. Chạy `make seed` để nạp dữ liệu mẫu (idempotent) qua API Gateway và Mailpit.
4. In URL web và URL Mailpit theo cổng trong `.env`. Tài khoản demo xem ở [DEMO.md](DEMO.md) mục 2.

Nếu muốn bật thêm stack giám sát và AIOps (9 container thuộc profile `obs`):

```bash
make obs-up
```

---

## 4. Cổng mặc định và cách đổi cổng

Các cổng công khai và cổng quản trị mặc định khai báo trong `.env.example` và `docker-compose.yml`:

| Biến trong `.env` | Cổng mặc định | Phạm vi lắng nghe | Dịch vụ |
|---|---|---|---|
| `WEB_PORT` | `3300` | `0.0.0.0` | Next.js Web (nền tảng, Kênh Người Bán, Trang quản trị, website cửa hàng) |
| `GATEWAY_PORT` | `8080` | `0.0.0.0` | API Gateway (REST / SSE / WebSocket) |
| `MAILPIT_UI_PORT` / `MAILPIT_SMTP_PORT` | `8025` / `1025` | `127.0.0.1` | Giao diện web và SMTP cục bộ của Mailpit |
| `POSTGRES_PORT` / `REDIS_PORT` | `5432` / `6379` | `127.0.0.1` | PostgreSQL và Redis |
| `NATS_PORT` / `NATS_MONITOR_PORT` | `4222` / `8222` | `127.0.0.1` | NATS JetStream và cổng giám sát |
| `OTEL_GRPC_PORT` / `OTEL_HTTP_PORT` | `4317` / `4318` | `127.0.0.1` | OpenTelemetry Collector |
| `USER_HTTP_PORT` … `ASSISTANT_HTTP_PORT` | `8081`–`8091` | `127.0.0.1` | Cổng HTTP kiểm tra sức khỏe từng microservice |
| `GRAFANA_PORT` / `PROMETHEUS_PORT` / `ALERTMANAGER_PORT` | `3400` / `9090` / `9093` | `127.0.0.1` | Bộ observability (khi chạy `make obs-up`) |
| `TELEGRAM_RELAY_PORT` / `AIOPS_HTTP_PORT` | `18099` / `8092` | `127.0.0.1` | Telegram Relay mock và AIOps (khi chạy `make obs-up`) |

- Không có cổng gRPC nào (`50051`–`50061`) mở ra máy host.
- Để đổi cổng, sửa trực tiếp trong `.env` trước khi chạy `make demo`. Khi đổi `WEB_PORT` hoặc `GATEWAY_PORT`, cập nhật đồng bộ `WEB_BASE_URL`, `SHIPPING_LABEL_BASE_URL`, `ZALOPAY_REDIRECT_URL`, `ZALOPAY_CALLBACK_URL` và `CHAT_IMAGE_ALLOWED_HOSTS` trong `.env`.

---

## 5. Dừng và đặt lại dữ liệu sạch

- **Dừng stack, giữ nguyên dữ liệu:** `docker compose down` (và `make obs-down` nếu đang bật observability).
- **Đặt lại toàn bộ dữ liệu demo sạch từ đầu:**

```bash
make demo-reset
```

`make demo-reset` sẽ chạy `docker compose down -v` (xóa toàn bộ volume DB, Redis, NATS, Meilisearch, SeaweedFS), dựng lại stack với `docker compose up -d --build --wait`, rồi chạy lại `make seed`.

---

## 6. Ảnh dữ liệu mẫu *(chờ chủ dự án chọn cách phát hành ảnh)*

- **Hiện trạng:** Ảnh sản phẩm và giao diện cho 10 cửa hàng đa ngành (`tools/seed/data/shops/*.json`) nằm tại thư mục cache `tools/seed/.cache/images` (khai báo bởi `SEED_IMAGE_DIR`). Thư mục `tools/seed/.cache/` nằm trong `.gitignore` nên bản clone mới không có sẵn các tệp ảnh này.
- **Cách tải cache ảnh cục bộ:** Manifest 260 khóa ảnh nằm ở `tools/seed/data/images.json`. Cần cài sẵn `ffmpeg` trong `PATH` và cấp `PIXABAY_API_KEY`:
  ```bash
  PIXABAY_API_KEY=<khóa_api_pixabay> node tools/seed/fetch-images.mjs
  ```
- **Hành vi khi thiếu ảnh:** Khi chạy `make seed` hoặc `make demo` mà chưa có ảnh trong `tools/seed/.cache/images`, bước kiểm tra trước (`tools/seed/lib/verticals.mjs`) sẽ bỏ qua toàn bộ 10 cửa hàng đa ngành (0 lời gọi ghi) và tiến trình seed **thoát với mã lỗi `1`** (`tools/seed/seed.mjs`).
- **Trạng thái đóng gói:** Mục này đang **chờ chủ dự án chọn cách phát hành ảnh** (đưa ảnh đã kiểm giấy phép vào kho mã nguồn, phát hành gói nén kèm theo, hay dùng ảnh thay thế khi thiếu cache).

---

## 7. Lỗi hay gặp và cách xử lý

1. **Trùng cổng trên máy host (`address already in use`):**
   - Kiểm tra tiến trình đang chiếm cổng (thường gặp nhất: `8080`, `3300`, `5432`, `6379`, `4318`, `8025`).
   - Mở `.env` và đổi các biến cổng tương ứng (ví dụ `GATEWAY_PORT=28080`, `WEB_PORT=13300`, `REDIS_PORT=26379`, `OTEL_HTTP_PORT=24318`), rồi chạy lại `make demo`.
2. **`docker-credential-desktop` bị treo (`DeadlineExceeded` khi pull/build trên Docker Desktop):**
   - Tạo thư mục cấu hình Docker riêng không khai báo `credsStore` (để kéo image công khai không qua credential helper):
     ```bash
     mkdir -p "$HOME/.docker-nocreds"
     printf '{}\n' > "$HOME/.docker-nocreds/config.json"
     for d in contexts cli-plugins buildx; do
       [ -e "$HOME/.docker/$d" ] && ln -sfn "$HOME/.docker/$d" "$HOME/.docker-nocreds/$d"
     done
     DOCKER_CONFIG="$HOME/.docker-nocreds" make demo
     ```
3. **Build service `web` lỗi `ETIMEDOUT` khi tải font từ Google Fonts:**
   - Do `next/font/google` tải 5 bộ font lúc `npm run build`; khi mạng chập chờn hoặc máy tải cao có thể gặp `ETIMEDOUT`.
   - Chạy lại `docker compose build web` hoặc chạy lại `make demo` khi kết nối ổn định hơn.
4. **`make seed` / `make demo` thoát mã `1` với thông báo `Vertical shops skipped due to missing images`:**
   - Thiếu thư mục ảnh cache `tools/seed/.cache/images`. Tải ảnh bằng `tools/seed/fetch-images.mjs` (cần `PIXABAY_API_KEY` và `ffmpeg`) theo Mục 6 rồi chạy lại `make seed`.
