# Hướng dẫn cài đặt và chạy NexusMart

Tài liệu hướng dẫn dựng nhanh toàn bộ hệ thống NexusMart trên máy cục bộ bằng Docker Compose để chạy thử hoặc trình diễn. Kịch bản trình diễn 15 phút và danh sách tài khoản xem tại [DEMO.md](DEMO.md).

---

## 1. Yêu cầu máy

### Công cụ bắt buộc trên máy chủ (host)

Danh sách đối chiếu trực tiếp từ `Makefile` (`demo`, `seed`, `demo-reset`) và `tools/seed/`:

- **Git:** `git >= 2.20` (để clone mã nguồn).
- **Docker và Docker Compose v2:** Docker Desktop (macOS / Windows) hoặc Docker Engine (`>= 24.0`) kèm plugin **Docker Compose v2 (`docker compose >= 2.1.1`)** hỗ trợ cờ `--wait` (`Makefile:89` chạy `docker compose up -d --build --wait`; `tools/seed/seed.mjs:3562,3659` gọi `docker compose --profile e2e run` để chạy `catalog-gen`).
- **GNU Make:** `make >= 3.81` (chạy `make demo`, `make seed`, `make demo-reset`).
- **Bash và tiện ích POSIX (`cp`, `printf`):** `bash >= 3.2` (có sẵn trên macOS và Linux; `Makefile:1` khai báo `SHELL := /usr/bin/env bash`, target `demo` dùng `cp`/`printf`, target `seed` dùng `set -euo pipefail` và `source .env`).
- **Node.js:** **Node.js >= 22.18 (khuyến nghị Node.js 24 LTS)** — target `seed` (`Makefile:119`) chạy trực tiếp `node --no-warnings=MODULE_TYPELESS_PACKAGE_JSON tools/seed/seed.mjs` trên máy chủ; script dùng `module.registerHooks` (`tools/seed/seed.mjs:16,71`, có từ Node 22.15) và nạp trực tiếp các file `.ts` trong `web/src/data/` bằng TypeScript type stripping mặc định (có từ Node 22.18 / 24).

### Công cụ tùy chọn (không bắt buộc cho `make demo`)

- **`ffmpeg`:** chỉ cần khi muốn tải ảnh thật về cache cục bộ bằng `tools/seed/fetch-images.mjs` (không cần khi dùng ảnh thay thế mặc định của `make demo`).
- **`go`:** không bắt buộc trên máy chủ cho `make demo` vì các service Go build trong Docker và `catalog-gen` chạy trong container `e2e` (`tools/seed/seed.mjs:3552-3559` tự dùng `~/go/pkg/mod` nếu máy chủ không cài `go`).

### Tài nguyên khuyến nghị và số liệu thực tế

- **RAM khuyến nghị:** Docker Desktop cấp cho VM ít nhất **6 GB RAM**, máy có **từ 8 GB RAM trống** trở lên để build mượt các service Rust (`payment`, `aiops`) và Next.js (`web`).
- **Điều kiện đo trên máy sạch:** Mac M2 Pro 32 GB, Docker Desktop (engine `29.7.2`), VM 10 CPU / 19,5 GiB; đo trên bản build lạnh `01f22b28` (`docker compose build --no-cache`, base image đã có sẵn trong máy) và lượt ngắn trên bản phát hành `f3ffa54d` (build có cache).
- **RAM thực tế của `make demo` (`docker stats`, 21 container mặc định):**
  - 1 phút sau `up`: khoảng **1,1 GB** (`01f22b28`).
  - Lúc nạp catalog: **2,0–2,6 GB** (`01f22b28`).
  - Lúc cuối lượt `f3ffa54d`: khoảng **2,5 GB** (`2.513 MiB` cho 21 container; riêng Postgres `906,4 MiB`, Meilisearch `349,9 MiB`, `web` `287,3 MiB`).
  - Đỉnh lần build lạnh `01f22b28` (3–6 phút sau seed khi Meilisearch và Postgres đang index): **2,77 GB** (`2.767 MiB`; riêng Postgres `926 MiB`).
  - *(Tham khảo stack đủ 30 container gồm observability: ~**3,7 GB RAM**.)*
- **Thời gian từ lúc clone đến lúc chạy được** (hai mốc đo thực tế trong điều kiện máy trên):
  - **Build lạnh khoảng 22 phút** (đo trên sha `01f22b28`): `git clone` **1 phút 29 giây** (`.git` **226 MB**) + build lạnh 13 image (`docker compose build --no-cache`, base image đã có sẵn trong máy) **10 phút 24 giây** + `make demo` khoảng **10 phút** (nạp **19.878** sản phẩm catalog qua container `e2e`; lượt `01f22b28` từng dừng ở lỗi `PRODUCT_GRPC_ADDR` đã sửa trong bản này ở Mục 7 mục 5, sau khi bỏ qua lỗi chạy lại `make seed` hết **4 phút 28 giây**).
  - **Build có cache 10 phút 49 giây** (đo trên sha phát hành `f3ffa54d`): `git clone` **1 phút 18 giây** (`23:38:48 → 23:40:06`) + `make demo` **9 phút 31 giây** (`23:40:06 → 23:49:37`, thoát mã `0`), **không sửa tay tệp mã nguồn nào** (`git diff` rỗng; `.env` sao chép từ `.env.example`, chỉ đổi 4 cổng bận theo Mục 7.1). Trong lượt này seed nạp **19.878** sản phẩm catalog qua container `e2e` trong `1m8,839s` (`288,8 sp/s`, tổng 20.000 sản phẩm), gặp **42 lần** HTTP `429` tự chờ và thử lại thành công, đồng thời in cảnh báo dùng **258 ảnh thay thế** PNG một màu.
- **Kiểm tra trình duyệt trên stack sạch (khung hình `390` và `1440`):** trang chủ; mua COD qua giao diện (`NM-20261213-D0078840`, `NM-20261213-0040E671` ở `1440`/`390` trên `01f22b28`, và `NM-20261213-EFF54258` ở `390` trên `f3ffa54d`); người bán bấm **Chuẩn bị hàng** và **Tạo vận đơn**; quản trị `/admin` (Tổng quan); website cửa hàng ngành `do-go-dong-ky` hiển thị đủ **14 ảnh thay thế**, **0 ảnh hỏng**; trợ lý AI không có khoá trả lời bằng sản phẩm thật — **0 lỗi console**, **0 phản hồi 4xx/5xx**.
- **Ổ đĩa:** Khuyến nghị còn trống **15–20 GB** cho base image, build cache (Go, Rust, Node), 15 image build từ mã nguồn và các volume dữ liệu (PostgreSQL, pgvector, Meilisearch, Redis, NATS, SeaweedFS).

---

## 2. Những gì cần mạng ngoài lúc build và seed

### Lúc build (`docker compose up -d --build`)

Lần build đầu tiên từ mã nguồn cần kết nối Internet ổn định cho:

- **Kéo base image & image hạ tầng:** `golang:1.22-alpine`, `alpine:3.20`, `rust:1-slim-bookworm`, `debian:bookworm-slim`, `node:24-alpine`, `postgres:16-alpine`, `pgvector/pgvector:0.8.7-pg16`, `getmeili/meilisearch:v1.58.0`, `redis:7-alpine`, `nats:2.10-alpine`, `axllent/mailpit:v1.20`, `otel/opentelemetry-collector-contrib:0.108.0`, `chrislusf/seaweedfs:4.55` (và thêm Prometheus, Alertmanager, Loki, Promtail, Tempo, cAdvisor, Grafana nếu bật `make obs-up`).
- **Tải thư viện phụ thuộc khi biên dịch:** gói `apk` / `apt-get`, Go modules (`go mod download`), Rust crates (`cargo build --release --locked`), và gói npm (`npm ci` trong `web/Dockerfile`).
- **Tải Google Fonts khi build `web`:** `web/src/lib/fonts.ts` dùng `next/font/google` để tải 5 bộ font (`Inter`, `Work Sans`, `Be Vietnam Pro`, `IBM Plex Sans`, `Plus Jakarta Sans`) trong bước `npm run build`.

### Lúc seed (`make seed`)

- **Ảnh dữ liệu mẫu:** Bản clone sạch ở hồ sơ `dev` mặc định **không cần mạng ngoài** vì tự sinh ảnh thay thế PNG tại chỗ (xem Mục 6). Chỉ khi muốn tải ảnh thật bằng `tools/seed/fetch-images.mjs` mới cần mạng ngoài (Pixabay API / Openverse).
- **Nạp 20.000 sản phẩm tìm kiếm (`SEED_CATALOG_COUNT=20000`):** `catalog-gen` chạy qua container `e2e` tải Go module (`proxy.golang.org`) khi chưa có `GOMODCACHE` (và kéo image `golang:1.22-alpine` nếu chưa có), nên `make seed` cũng cần mạng ngoài. Đặt `SEED_CATALOG_COUNT=0` để bỏ bước này.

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

## 6. Ảnh dữ liệu mẫu

- **Bản clone sạch (hồ sơ `dev`, mặc định của `make demo` và `make seed`):** Thư mục cache `tools/seed/.cache/images` (khai báo bởi `SEED_IMAGE_DIR`) nằm trong `.gitignore` nên bản clone mới không có sẵn tệp ảnh thật. Khi một khoá ảnh có trong `tools/seed/data/images.json` nhưng thiếu tệp trong `SEED_IMAGE_DIR`, seed tự sinh **ảnh thay thế PNG một màu** trong bộ nhớ (kích thước `1200×600` cho banner/hero và `800×800` cho logo, sản phẩm, bộ sưu tập; màu băm theo cửa hàng và khoá ảnh kèm chữ ký pixel theo khoá để mỗi khoá ra một tệp PNG khác nhau; không ghi tệp giả vào `SEED_IMAGE_DIR`, không cần mạng ngoài hay `ffmpeg`). Toàn bộ 10 cửa hàng đa ngành, sản phẩm kiểm duyệt và pool ảnh 20.000 sản phẩm đều nạp đủ; cuối quá trình seed in một dòng cảnh báo số lượng ảnh dùng bản thay thế kèm lệnh tải ảnh thật, và thoát với mã `0`.
- **Hồ sơ sản xuất (`SEED_PROFILE=prod`):** Không bao giờ dùng ảnh thay thế. Thiếu ảnh trong `SEED_IMAGE_DIR` sẽ bỏ qua cửa hàng bị thiếu (0 lời gọi ghi) và thoát với mã lỗi `1`.
- **Cách tải ảnh thật vào cache cục bộ:** Manifest 260 khoá ảnh nằm tại `tools/seed/data/images.json`. Cần cài sẵn `ffmpeg` trong `PATH` và cấp `PIXABAY_API_KEY`:
  ```bash
  PIXABAY_API_KEY=<khóa_api_pixabay> node tools/seed/fetch-images.mjs
  ```
- **Thứ tự chuyển sang ảnh thật:**
  - **Trước khi dựng lần đầu:** chạy `fetch-images.mjs` **trước** rồi chạy `make demo`. Khi cache đã có đủ ảnh thật, seed dùng hoàn toàn ảnh WebP cục bộ và không sinh ảnh thay thế.
  - **Nếu đã chạy `make demo` bằng ảnh thay thế rồi:** luồng seed idempotent chỉ cập nhật lại ảnh bìa bộ sưu tập và giao diện website cửa hàng chứ không ghi đè ảnh của sản phẩm/SKU đã tồn tại (`tools/seed/lib/verticals.mjs:738-740`). Vì vậy sau khi chạy `fetch-images.mjs`, hãy chạy `make demo-reset` để nạp lại toàn bộ sản phẩm, bộ sưu tập và banner bằng ảnh thật.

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
3. **Build service `web` lỗi `ETIMEDOUT` khi tải font từ Google Fonts (hoặc lỗi mạng khi build):**
   - Toàn bộ bước build cần mạng ngoài ổn định để kéo base image, Go modules, Rust crates, gói npm và 5 bộ Google Fonts (`next/font/google` chạy trong `npm run build`). Khi mạng chập chờn hoặc máy tải cao, riêng bước tải Google Fonts rất dễ gặp `ETIMEDOUT`.
   - Chạy lại `docker compose build web` hoặc chạy lại `make demo` khi kết nối ổn định hơn.
4. **`make seed` thoát mã `1` với thông báo `Vertical shops skipped due to missing images`:**
   - Ở hồ sơ `dev` mặc định (`make demo` / `make seed`), thiếu `tools/seed/.cache/images` đã tự dùng ảnh thay thế PNG và thoát mã `0` nên sẽ không gặp lỗi này.
   - Lỗi chỉ xảy ra khi:
     - Chạy với `SEED_PROFILE=prod` mà chưa có đủ ảnh thật trong `SEED_IMAGE_DIR` — tải cache ảnh bằng `tools/seed/fetch-images.mjs` (cần `PIXABAY_API_KEY` và `ffmpeg`) theo Mục 6 trước khi chạy seed prod; hoặc
     - Một tệp cửa hàng trong `tools/seed/data/shops/*.json` tham chiếu khoá ảnh chưa có trong `tools/seed/data/images.json` — xem mục `manifest=[...]` ở dòng `[abort]` để bổ sung.
5. **`catalog-gen ... dial tcp [::1]:50052: connect: connection refused` (lỗi đã sửa từ bản này):**
   - Trước bản này, `tools/seed/seed.mjs` đọc nhầm biến `PRODUCT_GRPC_ADDR=localhost:50052` trong `.env` nên chạy `go run ./cmd/catalog-gen` trên máy host thay vì container `e2e`, trong khi cổng gRPC `50052` không mở ra host. Từ bản này lỗi đã được sửa (`seed.mjs` chạy mặc định qua `docker compose --profile e2e` và chỉ chạy trực tiếp trên host khi đặt rõ `SEED_CATALOG_HOST_GRPC_ADDR`). Nếu vẫn gặp lỗi trên nhánh cũ, hãy cập nhật mã nguồn mới nhất hoặc bỏ `SEED_CATALOG_HOST_GRPC_ADDR` khi chạy qua Docker Compose.
6. **`make seed` in `[429] Rate limited ... waiting NNNNms`:**
   - Khi thấy thông báo này, seed đang tự chờ rồi thử lại (tối đa 6 lần, mỗi lần chờ tới khoảng 55 giây). Đây là hành vi bình thường, không cần làm gì, seed vẫn chạy xong.
7. **Trên macOS, ngay sau khi clone, `git status` báo file đặc tả `.xlsx` là untracked:**
   - **Nguyên nhân:** tên file đặc tả (`NexusMart – Phân công và lộ trình 6 tháng.xlsx`) được lưu trong repo ở dạng Unicode NFD, còn git trên macOS mặc định `core.precomposeunicode=true`.
   - **Ảnh hưởng:** vô hại (không làm thay đổi mã nguồn và không ảnh hưởng tới quá trình build hay `make demo`).
   - **Cách xử lý:** chạy lệnh sau trong thư mục repo (không đổi tên file):
     ```bash
     git config core.precomposeunicode false
     ```
     Đã thử nghiệm: với `core.precomposeunicode=true` file hiện là untracked; sau khi đặt `false` thì `git status` sạch.

---

## 8. Trợ lý AI khi không có khoá

Hành vi của `services/assistant` đối chiếu trực tiếp từ mã nguồn, `.env.example` và kết quả kiểm tra thực tế trên stack sạch:

- **Kết quả kiểm tra thực tế trên stack sạch (`LLM_MODE=mock` mặc định):**
  - Khi hỏi `"Tư vấn giúp tôi áo thun chạy bộ size M"` trên website cửa hàng `sai-gon`, Trợ lý AI trả lời: `"Dưới đây là các sản phẩm phù hợp hiện có tại cửa hàng:"`, kèm **3 sản phẩm thật** của cửa hàng (giá, giá Flash Sale, phân loại, còn hàng), tiếp theo là `"Nếu bạn muốn thêm sản phẩm vào giỏ hàng, hãy cho biết tên sản phẩm, phân loại và số lượng mong muốn."` và **3 thẻ sản phẩm**.

- **Cấu hình mặc định sau `make demo` (`LLM_MODE=mock`, `EMBEDDING_MODE=mock`):**
  - `.env.example:332,338` đặt `LLM_MODE=mock` và `ANTHROPIC_API_KEY=sandbox-anthropic-api-key-placeholder`; `.env.example:245,249` đặt `EMBEDDING_MODE=mock` và `EMBEDDING_API_KEY=` (rỗng). Khi bỏ trống biến môi trường, `services/assistant/internal/config/config.go:109,114,120-121` cũng mặc định `LLM_MODE=mock`, `EMBEDDING_MODE=mock` và khoá rỗng.
  - `services/assistant/cmd/server/main.go:386-434` khởi tạo `llm.NewMockProvider(0, 0)` cho cả provider chính và dự phòng; `services/assistant/internal/policy/embedder.go:66-73,82-97` dùng `HashEmbedder` cục bộ 256 chiều cho RAG chính sách.
  - **Kết quả:** Trợ lý AI **hoạt động bình thường bằng bộ trả lời mẫu tiếng Việt tất định** (`services/assistant/internal/llm/mock.go:20-26,71-150`), không gọi mạng ngoài nhưng vẫn thực thi các tool thật trên backend bằng JWT của người dùng (tìm sản phẩm, tra cứu chính sách, kiểm tra đơn hàng, thêm vào giỏ, chuyển nhân viên cửa hàng).
- **Khi bật `LLM_MODE=anthropic` nhưng để trống `ANTHROPIC_API_KEY`:**
  - `services/assistant/cmd/server/main.go:387-396` **không tắt hay dừng service**: chỉ ghi log cảnh báo `"LLM_MODE=anthropic requested without ANTHROPIC_API_KEY; falling back to mock provider"` rồi tự động lùi về `MockProvider` (trả lời mẫu như chế độ `mock`).
- **Khi bật `LLM_MODE=anthropic` nhưng giữ nguyên chuỗi giữ chỗ trong `.env.example` (`sandbox-anthropic-api-key-placeholder`) hoặc khoá không hợp lệ:**
  - Vì chuỗi khoá không rỗng, `services/assistant/cmd/server/main.go:397-426` vẫn khởi tạo `AnthropicProvider`. Khi khách hàng nhắn tin, lời gọi Anthropic trả lỗi (ví dụ HTTP 401); `StreamChat` thử lại với model dự phòng (`services/assistant/internal/service/chat.go:574-593`), nếu vẫn lỗi trước khi phát token thì hạ cấp sang `streamKeywordFallback` (`services/assistant/internal/service/chat.go:622-628,901-972`): trả câu `"Trợ lý đang bận, đây là các sản phẩm khớp từ khóa của bạn."` kèm kết quả tìm kiếm sản phẩm theo từ khoá (hoặc thông báo không tìm thấy sản phẩm kèm liên kết `/search`, `services/assistant/internal/service/chat.go:31-33`) với `model="keyword-fallback"`. Các tính năng phụ gọi `Complete` (soạn mô tả sản phẩm `services/assistant/internal/service/seller.go:904-910`, gợi ý trả lời `services/assistant/internal/service/seller.go:1510-1516`, tóm tắt đánh giá khi chưa có bản cũ `services/assistant/internal/service/reviews.go:286-292`) trả lỗi khi gọi Anthropic thất bại; riêng báo cáo AI cho người bán giữ phần tóm tắt số liệu dự phòng (`services/assistant/internal/service/seller.go:270-301`).
- **Khi bật `EMBEDDING_MODE=openai` nhưng để trống `EMBEDDING_API_KEY`:**
  - Khác với `LLM_MODE=anthropic`, `NewOpenAIEmbedder` trả lỗi `"EMBEDDING_API_KEY is required when EMBEDDING_MODE=openai"` (`services/assistant/internal/policy/embedder.go:135-139`), khiến `services/assistant/cmd/server/main.go:128-132` thoát với mã `1` ngay lúc khởi động.

---

## 9. Đăng ký webhook GHN

Phần này dành cho người vận hành website và không bắt buộc. Không đăng ký thì vận đơn vẫn được theo dõi bằng cách hỏi GHN mỗi 60 giây. Webhook chỉ có tác dụng khi `GHN_MODE=sandbox` và website có tên miền HTTPS công khai.

1. Tạo token ngẫu nhiên tối thiểu 32 ký tự:
   ```bash
   openssl rand -hex 32
   ```
2. Ghi vào `.env`: `GHN_WEBHOOK_TOKEN=<token>`, rồi tạo lại service shipping để nạp biến mới:
   - Docker Compose: `docker compose up -d shipping` (`docker compose restart` không đọc lại `.env`).
   - Cụm k3s: xem mục áp dụng thay đổi `.env` trong `deploy/k3s/README.md`.
3. Đăng nhập cổng GHN (tài khoản thử: https://developer.ghn.dev, tài khoản thật: https://developer.ghn.vn; đây là hai tài khoản riêng). Mở menu tài khoản, chọn **Webhook configuration**, tab **Order** rồi điền:
   - URL: `https://<tên miền>/api/webhooks/shipping/ghn`
   - Custom header: `X-GHN-Webhook-Token`, giá trị là token ở bước 1.
4. Bấm **Create webhook**.
5. Chờ khoảng 15 phút để GHN áp dụng.

Chuyển từ tài khoản thử sang GHN thật chỉ cần đổi `GHN_BASE_URL`, `GHN_TOKEN`, `GHN_SHOP_ID` và đăng ký lại webhook trên cổng thật. `GHN_BASE_URL` thật là `https://online-gateway.ghn.vn/shiip/public-api`. Nếu quản trị viên đã lưu token GHN ở mục đơn vị vận chuyển của Trang quản trị (`/admin/settings`), token đó được ưu tiên hơn `GHN_TOKEN` nên cũng phải đổi ở đó. `GHN_MODE` vẫn là `sandbox`: giá trị này nghĩa là "gọi API của GHN", trái với `mock` (giả lập).

## 10. Tự xác nhận chuyển khoản bằng SePay

Không bắt buộc, chỉ dùng khi `VIETQR_MODE=shop`. Không cài thì cửa hàng tự bấm "Đã nhận tiền". Chỉ những cửa hàng có tài khoản ngân hàng đã nối vào tài khoản SePay này mới được tự xác nhận.

1. Đăng nhập https://my.sepay.vn và liên kết tài khoản ngân hàng nhận tiền. SePay phải đọc được giao dịch của tài khoản chính, vì mã QR trỏ vào số tài khoản đó.
2. Tạo khoá ngẫu nhiên: `openssl rand -hex 32`.
3. Vào Trang quản trị `/admin/settings`, phần phương thức thanh toán VietQR, nhập khoá vào **Mã xác thực API (API Token)**. Khoá mẫu trong `.env.example` luôn bị từ chối.
4. Trong SePay, tạo webhook:
   - URL: `https://<tên miền>/api/webhooks/vietqr`
   - Sự kiện: chỉ tiền vào. Không bật tuỳ chọn bỏ qua khi thiếu mã thanh toán, vì NexusMart tự tìm mã trong nội dung chuyển khoản.
   - Kiểu dữ liệu: `application/json`. Xác thực: API Key, giá trị là khoá ở bước 2.
5. Đặt một đơn nhỏ, quét QR và chuyển khoản thật. Đơn phải tự chuyển sang đã thanh toán.

Tắt bằng cách xoá webhook trong SePay.
