# Báo cáo kiểm thử NexusMart

- **Phạm vi báo cáo:** tổng hợp kết quả gate tự động, độ phủ mã nguồn (coverage), kiểm thử tải k6, đối chiếu 100 use case, lượt kiểm trên trình duyệt thật ở 390 px và 1440 px, cùng danh mục lỗi còn mở.
- **Mã nguồn đối chiếu hiện tại:** `5101f345` (`origin/main`, tàu 5 — chỉ đổi `web/`); mã nguồn backend từ `4c5cd549` / `7742bf7c` (chuyến T27j, giữ nguyên đến `5101f345` và `30ac9005`).
- **Tài liệu liên quan:** [RELEASE_NOTES.md](../RELEASE_NOTES.md), [docs/SECURITY_REPORT.md](SECURITY_REPORT.md), [docs/research/on-dinh-dong-goi/ma-tran-luong.md](research/on-dinh-dong-goi/ma-tran-luong.md), [docs/research/on-dinh-dong-goi/loi.md](research/on-dinh-dong-goi/loi.md).

---

## 1. Kết quả gate gần nhất

Toàn bộ số liệu gate tự động đặt chung trong bảng dưới đây kèm cột **SHA / ngày** để thuận tiện cập nhật khi chốt bản phát hành.

| Hạng mục / Lệnh | Nguồn log gate | SHA / ngày | Kết quả | Số test | Số skip |
|---|---|---|---|---:|---:|
| `make lint` (buf, 15 Go module, 2 Rust crate) | `gate-tau-t27j` (`lint.log`, `rc-lint-test`) | `4c5cd549` *(backend = `7742bf7c`)* · `13/12/2026` | **Đạt** (`rc=0`) | 0 lỗi / 0 cảnh báo | 0 |
| `make test` (Go `-race`, Rust unit, Python unittest) | `gate-tau-t27j` (`test.log`, `rc-lint-test`) | `4c5cd549` *(backend = `7742bf7c`)* · `13/12/2026` | **Đạt** (`rc=0`) | 122 gói Go `ok` (+ 33 gói không có file test) · 331 Rust `payment` · 49 Rust `aiops` · 153 Python (25 file) | 0 ignored/skip được ghi nhận *(test PG chạy đủ ở `test-db`)* |
| `make test-db` (11 service trên Postgres 16, Redis 7, NATS, pgvector thật) | `gate-tau-t27jdb` (`testdb.log`, `rc`) | `4c5cd549` *(backend = `7742bf7c`)* · `13/12/2026` | **Đạt** (`rc=0`, 11/11 service) | 2.744 test/subtest (`order` 923, `payment` 331, …) | 0 |
| `make e2e` (`tests/e2e` trên stack đầy đủ) | `gate-tau-t27je` (`e2e.log`, `rc`) | `7742bf7c` · `13/12/2026` | **Đạt** (`rc=0`, 0 fail) | 481 `PASS` (122 bài cấp trên + 359 subtest) | 1 *(bài tiêm lỗi thủ công `E2E_SEARCH_DOWN_TEST=1`)* |
| `make up` (khởi động toàn bộ stack) | `gate-tau-r2-t5` (`up.log`, `rc`) | `5101f345` · `13/12/2026` | **Đạt** (`rc=0`) | Toàn bộ container backend `Healthy`, `web` `Started` | — |
| `web`: `npm run lint` (`eslint .`) | `gate-tau-r2-t5` (`web-lint.log`) | `5101f345` · `13/12/2026` | **Đạt** (`rc=0`) | 0 lỗi | 0 |
| `web`: `npm run format:check` (`prettier --check`) | `gate-tau-r2-t5` (`web-format.log`) | `5101f345` · `13/12/2026` | **Đạt** (`rc=0`) | 100% file khớp | 0 |
| `web`: `npm run check:data` | `gate-tau-r2-t5` (`web-check.log`) | `5101f345` · `13/12/2026` | **Đạt** (`rc=0`) | 12/12 kiểm tra dữ liệu | 0 |
| `web`: `npm run test:unit` (`node --test`) | `gate-tau-r2-t5` (`web-test.log`) | `5101f345` · `13/12/2026` | **Đạt** (`rc=0`) | 1.541 test / 69 suite | 0 |
| `make e2e-web` (`tests/e2e-web`) | `gate-tau-r2-t5` (`e2eweb.log`, `rc`) | `5101f345` · `13/12/2026` | **Đạt** (`rc=0`) | 97/97 test / 25 suite | 0 |

> **Chú thích:** Số liệu cuối cho bản phát hành `v1.0.0` sẽ thay bằng kết quả gate của tàu 6.

Ghi chú đối chiếu log:
- Commit `7742bf7c` chỉ sửa `tests/e2e/59_t27j_surcharge_refund_legs_test.go` trên nền `4c5cd549`, và tàu 5 (`5101f345`) chỉ sửa `web/`, nên mã nguồn backend của `4c5cd549`, `7742bf7c` và `5101f345` giống hệt nhau.
- Lượt `e2e` đầu tiên ở `gate-tau-t27j` (`4c5cd549`) thất bại 2 bài (`TestE2E_T27j_SurchargeRefundLegsVisibleAndSettleable` do test đọc nhầm trường `refunded_vnd` trên `GET /api/v1/orders/{id}`, đã sửa ở `7742bf7c`, và `TestUserW2BBankAccountGatewayAndMailpit/MatchNameVerifyThenChangeLocksPayout24h`). Ở lượt chạy đầy đủ `gate-tau-t27je` trên `7742bf7c`, cả hai bài này cùng toàn bộ 481 `PASS` đều đạt (`rc=0`, 0 fail); bài skip duy nhất là `TestE2E_W3B3_B1_ManualFault_SearchStoppedFallback` (chỉ chạy khi dừng container `search` thủ công và đặt `E2E_SEARCH_DOWN_TEST=1`).
- Trên `gate-tau-t27j` (`4c5cd549`), `web` đạt 1.536 unit test; tàu 5 (`5101f345`) bổ sung 5 unit test lên 1.541/1.541.

### Chi tiết `make test-db` theo 11 service (`gate-tau-t27jdb`, `4c5cd549`, `13/12/2026`)

| Service | Phạm vi chạy | Số test / subtest | Skip / Ignored | Kết quả |
|---|---|---:|---:|---|
| `order` | `./internal/service ./internal/store` | 923 | 0 | Đạt |
| `product` | `./internal/events ./internal/server` | 281 | 0 | Đạt |
| `promotion` | `./internal/events ./internal/lua ./internal/service ./internal/store` | 292 | 0 | Đạt |
| `shipping` | `./internal/events ./internal/service ./internal/store` | 195 | 0 | Đạt |
| `user` | `./internal/db ./internal/security ./internal/service` | 338 | 0 | Đạt |
| `notification` | `./internal/consumer ./internal/service ./internal/store` | 239 | 0 | Đạt |
| `chat` | `./internal/integration ./internal/store` | 9 | 0 | Đạt |
| `assistant` | `./internal/store ./migrations` | 20 | 0 | Đạt |
| `search` | `./internal/service ./internal/store` (pgvector) | 67 | 0 | Đạt |
| `payment` | `cargo test` (Rust + Postgres thật) | 331 | 0 | Đạt |
| `aiops` | `cargo test` (Rust) | 49 | 0 | Đạt |
| **Tổng (11/11)** | | **2.744** | **0** | **Đạt** |

---

## 2. Độ phủ mã nguồn (Coverage)

Đo chính thức bằng `make coverage` (`scripts/coverage.sh` chạy qua `scripts/test-db.sh` với PostgreSQL 16, Redis 7 và NATS JetStream thật) trên SHA `30ac9005` ngày `13/12/2026` (`rc=0`, 0 skip; mã nguồn 4 service này giống hệt `5101f345`). Đối chiếu mục tiêu `>= 60%` theo `docs/spec.md:38` và số đo cũ tại `docs/FINAL_REPORT.md:122` (`docs/reports/d-order-depth.md:111,128,142,189`, ngày `21/11/2026`, SHA `1bf03992`):

| Service | `make coverage` tổng (`30ac9005`, `13/12/2026`) | `make coverage` effective (`non-gen`) | Đo unit-only không DB (`30ac9005`, cách cũ) | Số cũ (`1bf03992`, `21/11/2026`) | Mục tiêu đặc tả | Kết quả |
|---|---:|---:|---:|---:|---:|---|
| **`order`** | **79,8%** (`12.622/15.819` stmts) | **80,6%** (`11.910/14.772` stmts) | 48,2% | 65,9% | >= 60% | **Đạt** |
| **`payment`** | **87,53%** (`cargo-llvm-cov`) | — *(không tách)* | — | 85,25% (`llvm-cov`, PG 17) | >= 60% | **Đạt** |
| **`promotion`** | **78,6%** (`5.934/7.552` stmts) | **80,2%** (`5.894/7.351` stmts) | 53,7% | 68,5% | >= 60% | **Đạt** |
| **`shipping`** | — *(không nằm trong `scripts/coverage.sh`)* | — | **64,1%** | 62,9% | Tham chiếu *(spec yêu cầu 3 service trên)* | **Đạt tham chiếu** |

### Công cụ và cách tính

- **Go (`order`, `promotion`) trong `scripts/coverage.sh`:** chạy `go test -v -p 1 -count=1 -coverpkg=./... -coverprofile=... ./...` có biến kết nối PostgreSQL, Redis, NATS thật; script tự trả lỗi nếu bất kỳ bài test nào có `--- SKIP:`. Hàm `summarize_go_profile` (`scripts/coverage.sh:13-89`) gộp số lượt thực thi theo từng khối câu lệnh giống `go tool cover -func` và tính hai chỉ số:
  - **Tổng (`total`):** tỷ lệ statement được thực thi trên toàn bộ file Go trong module.
  - **Effective (`non-gen`):** loại bỏ tệp khởi động `/cmd/` và mã sinh tự động từ sqlc (`/internal/db/*.sql.go`, `/internal/db/db.go`, `/internal/db/models.go` tại `scripts/coverage.sh:48`).
- **Rust (`payment`) trong `scripts/coverage.sh`:** chạy `cargo llvm-cov --summary-only -- --nocapture` trên PostgreSQL thật, kiểm tra `0 ignored` và không có chuỗi skip DB (`scripts/coverage.sh:104-112,210-218`).
- **Lưu ý khi so sánh với số cũ (`21/11/2026`):**
  - Với `order` và `promotion`, báo cáo cũ (`docs/reports/d-order-depth.md:101,133`) chạy `go test -race -count=1 -coverprofile ./...` (không `-coverpkg`, không ghi rõ có biến DB hay không), nên **không so trực tiếp một-một** với `make coverage`. Khi chạy lại đúng lệnh unit-only cũ không có biến DB trên `30ac9005`, `order` đạt `48,2%` và `promotion` đạt `53,7%` vì mã nguồn hiện có nhiều bài kiểm thử tích hợp PostgreSQL lớn trong `store/`/`service/` vốn tự bỏ qua khi thiếu DB; số đo chính thức có DB thật qua `make coverage` đạt `79,8%` (`order`) và `78,6%` (`promotion`).
  - Với `payment`, cả hai mốc đều đo bằng `llvm-cov` trên PostgreSQL thật: tăng từ `85,25%` (`21/11/2026`) lên `87,53%` (`13/12/2026`).
  - Với `shipping`, dịch vụ không nằm trong `scripts/coverage.sh`; đo bằng cùng lệnh unit-only (`go test -race -count=1 -coverprofile ./...` không biến DB) đạt `64,1%` so với `62,9%` trước đó.

---

## 3. Kiểm thử tải k6

Các kịch bản k6 thuần stdlib (`tests/load/README.md`) được đo trên stack sống ngày `21/11/2026` (không chạy lại k6 trong đợt ổn định 12–13/12). Số liệu lấy trực tiếp từ `docs/reports/f-platform.md`, `docs/reports/h.md`, `docs/reports/d-order-depth.md` và `docs/EVAL_REPORT.md`:

| Kịch bản | Mục tiêu đặc tả (`tests/load/README.md`) | SHA / ngày đo | Điều kiện đo | Kết quả đo thật | Trạng thái |
|---|---|---|---|---|---|
| `tests/load/flash-sale.js` (`MODE=grpc`) | 1.000 yêu cầu đồng thời tranh 100 suất → bán đúng 100, `oversell = 0` | `272d239f` · `21/11/2026` (`docs/reports/f-platform.md:111-119`) | 200 VU, 1.000 yêu cầu / 100 suất, `per_user_limit=1`, gọi gRPC `PromotionService.ReservePromotion` | `sold=100/100`, `rejected=900`, `oversell=0`, `remaining_slots=0`, `429=0`, `unexpected_errors=0`, `p50=108,00 ms`, `p95=4.090,60 ms` | **Đạt** |
| `tests/load/search.js` (`FALLBACK_PRODUCTS=false`) | p95 truy vấn `< 200 ms`, có dấu = không dấu, gợi ý `< 200 ms`, `5xx = 0` | `8200d7a1` · `21/11/2026` (`docs/reports/h.md:191-195`, `docs/EVAL_REPORT.md:113`) | 50 VU / 20 s, catalog 20.021 sản phẩm qua `gateway-bff` | `Search`: `count=7.771`, `p50=7,43 ms`, **`p95=42,97 ms`**; `Suggest`: `count=2.550`, `p50=2,44 ms`, **`p95=42,62 ms`**; `429=0`, `5xx=0`, `4xx=0`; `"áo thun"` `17.262` = `"ao thun"` `17.262` | **Đạt** |
| `tests/load/checkout.js` (máy sạch, có rate limit chuẩn) | 200 VU, p95 đọc `< 300 ms`, p95 tạo đơn `< 1.000 ms`, `5xx = 0` | `8200d7a1` · `21/11/2026` (`docs/reports/h.md:197-200`, `docs/EVAL_REPORT.md:60`) | 200 VU / 30 s, 30 người mua, 20 SKU qua `gateway-bff`, rate limit chuẩn 180 req/phút/user | `Read`: `count=25.374`, `p50=4,67 ms`, **`p95=38,75 ms`**; `Checkout`: `orders=3.381`, `p50=66,18 ms`, **`p95=204,95 ms`**; `5xx=0`, `4xx=0`, `429=5.708` | **Đạt** *(có 429 theo hạn mức user)* |
| `tests/load/checkout.js` (máy bận, chế độ 0-429 trên 1 replica Compose) | Như trên | `272d239f` · `21/11/2026` (`docs/reports/f-platform.md:120-128`, `docs/reports/d-order-depth.md:221`) | 200 VU / 30 s, tắt giới hạn tần suất trên 1 replica Postgres + 1 replica Go khi 8 swarm chạy song song | Đọc thuần 200 VU: `p95=169,69 ms` (`< 300 ms`). Hỗn hợp `1.001` đơn COD: `Read p95=1.914,33 ms`, `Checkout p95=7.945,86 ms`, `5xx=12` (`0,23%`) | **Chưa đạt trên 1 replica (`PLT-07`)** — cần đa replica + HPA K8s |

*Đo bổ sung sau sửa cache website (`L-14b`, `loi.md:129`, `13/12/2026`, SHA `2717434b` trên môi trường vận hành):* 50 yêu cầu `GET /` cách nhau 250 ms trên website cửa hàng `da-nang` không đăng nhập — đo trực tiếp vào container `web` đạt `p50=29 ms`, `p95=38 ms` (qua Cloudflare `p50=432 ms`, `p95=581 ms` do độ trễ mạng).

---

## 4. Đối chiếu 100 Use Case

### 4.1. Bảng tổng hợp theo nhóm

Bảng gốc lập ngày `12/12/2026` (commit `c1ad2cab`), đối chiếu toàn bộ mã nguồn trên `main` tại SHA `2670ec54` — nguồn: [docs/research/on-dinh-dong-goi/ma-tran-luong.md](research/on-dinh-dong-goi/ma-tran-luong.md):

| Nhóm | Số UC | Đủ | Một phần | Chưa có |
|---|---:|---:|---:|---:|
| Quản trị (`A`) | 16 | 12 | 2 | 2 |
| Trợ lý AI (`AI`) | 14 | 9 | 4 | 1 |
| Người mua (`B`) | 27 | 19 | 6 | 2 |
| Vận hành — AIOps, CI/CD (`OPS`) | 9 | 5 | 4 | 0 |
| Thanh toán (`PAY`) | 8 | 3 | 4 | 1 |
| Người bán (`S`) | 18 | 14 | 2 | 2 |
| Vận chuyển (`SHIP`) | 8 | 3 | 5 | 0 |
| **Tổng cộng** | **100** | **65** | **27** | **8** |

- **8 UC "Chưa có"** (`UC-A08`, `UC-A16`, `UC-AI08`, `UC-B24`, `UC-B27`, `UC-PAY08`, `UC-S14`, `UC-S16`) đều thuộc mức ưu tiên **Thấp**; theo `docs/spec.md:39` nhóm này chỉ đặc tả, không bắt buộc cài đặt.
- **Độ phủ kiểm thử cho UC mức Cao (`ma-tran-luong.md:52-60`):** 34/36 UC mức Cao có bài kiểm thử trong `tests/e2e` hoặc `tests/e2e-web`; 2 UC còn lại có kiểm thử tự động riêng (`UC-OPS02` trong unit test Rust `services/aiops`, `UC-OPS08` trong `tools/chaos/test_chaos*.py` chạy qua `make test`).

### 4.2. Cập nhật trạng thái và khắc phục sau mốc `2670ec54`

Đối chiếu mã nguồn đến `5101f345` với [docs/research/on-dinh-dong-goi/loi.md](research/on-dinh-dong-goi/loi.md) và các tàu 1–5:

- **Trạng thái phân loại tổng 65 / 27 / 8 không thay đổi cột số lượng:** không cài mới UC nào trong 8 UC mức Thấp, và trong 27 UC "Một phần" chưa có UC nào đóng hết toàn bộ tiêu chí còn thiếu của đặc tả gốc trong `ma-tran/` (ví dụ `UC-PAY04` vẫn chưa chuyển tự động sang `manual_review` khi ví ZaloPay timeout liên tiếp; `UC-AI12` vẫn chưa cưỡng bức chuyển nhân viên bằng luật cứng cho mọi câu hỏi về tiền khi chạy LLM thật; `UC-AI09` đã nâng cấp phân loại ý định và nhận xét LLM cho câu hỏi tự do nhưng 4 nhóm gợi ý chính dùng định tuyến xác định thay vì để LLM chọn tool).
- **Các UC được khắc phục lỗi nghiêm trọng và mở rộng kiểm thử nhờ các bản sửa trong `loi.md`:**

| UC liên quan | Mã lỗi / hạng mục đã sửa | Commit trên `origin/main` | Nội dung thay đổi đã kiểm chứng |
|---|---|---|---|
| `UC-PAY04`, `UC-B09`, `UC-B26` | `L-29`, `L-37`, `L-30`, `L-32`, `L-06`, `L-15`, `L-35`, `E-02` | `7e4ead88`, `da0f0989`, `4c5cd549`, `7742bf7c`, `60d91245`, `359270a7`, `945843b8`, `3d190c47`, `d6b0949d`, `f6b2fd9b` | Hoàn đủ cả giao dịch chính và phụ phí đổi địa chỉ, người mua thấy đủ mọi lệnh hoàn và nhập một tài khoản cho tất cả; sửa sổ cái trả hàng một phần có phí trả hàng do khách chịu; trừ `seller_available` trước khi hoàn tiền sau quyết toán; cộng tồn kho ngay khi người bán nhận hàng trả về; sửa mã lỗi tất toán thiếu ghi chú; sửa chọn phân loại đổi hàng ở cửa hàng lớn và chặn đổi sang phân loại đắt hơn. |
| `UC-PAY05` | `L-31`, `T31` | `359270a7`, `f02097bf`, `c1c9d3df`, `3c69fe33`, `a20dba0f` | Chặn rút tiền vượt `seller_available - seller_fee_receivable`; API `GetSellerBalance` và giao diện Tài chính Kênh Người Bán hiển thị và giới hạn theo `withdrawable_vnd`. |
| `UC-PAY07`, `UC-A14` | `L-02`, `L-16` | `945843b8`, `8571c6b8` | Hết lỗi 504 khi chạy đối soát ngày nhiều giao dịch; tách riêng email "Đang hoàn tiền" và "Đã hoàn tiền" khi đối soát VietQR. |
| `UC-A05`, `UC-AI12` | `L-17` | `8a42705d`, `9f3002c4` | Nhân viên quản trị có quyền phù hợp nhận thông báo khi khiếu nại trả hàng chuyển `ESCALATED` hoặc có phiếu hỗ trợ chưa ai nhận (bổ sung bài E2E `58_l17_staff_notify_test.go`). |
| `UC-B16`, `UC-A07` | `L-27`, `L-07`, `L-09` | `c335a656`, `ff0a2b5e`, `6333acb8` | API trả số lượt Flash Sale đã dùng của người mua; Trang quản trị chỉ đếm/duyệt khung chưa kết thúc kèm tên sản phẩm; seed tạo khung Flash Sale đang mở theo giờ chạy. |
| `UC-S17`, `UC-S18` | `L-14`, `L-14b`, `v-31` | `c8a4e6dd`, `3bedb313`, `67d6bf01` | Xuất bản/khôi phục website cửa hàng và dữ liệu ngắn hạn không bị giữ cũ trong Next fetch cache; khóa chống xung đột DNS tên miền phụ. |
| `UC-B14`, `UC-S07` | `L-24`, `L-28`, `L-01` | `5fd1f7d5`, `c70531dc`, `eadaf8f6` | Danh sách Tin nhắn Kênh Người Bán hiện tên khách hàng và huy hiệu đếm đúng số hội thoại chưa đọc; test tích hợp lời chào 24 giờ khớp quy tắc hiện hành. |
| `UC-B23` | `L-18`, `L-21` | `3d190c47` | Không mất Web Push khi SMTP thử lại; gộp sự kiện trả hàng kèm mã vận đơn để tránh gửi hai email trùng. |
| `UC-AI04` | `v-09` *(bổ sung test còn thiếu ở `ma-tran-luong.md:60`)* | `1a6ec392`, `02fdd431`, `8827206f` | Đổi công cụ `add_to_cart` sang trả thẻ xác nhận chỉ đọc để khách hàng tự chọn trên giao diện, kèm unit test ở cả `services/assistant` và `web/`. |
| `UC-AI09` | `L4` (phiên 2), `v-10` | `c9142613`, `348f8701` | Nâng cấp Báo cáo AI hỗ trợ 4 nhóm ý định + câu hỏi tự do gọi LLM có kiểm chứng grounding và từ chối hỏi cửa hàng khác; giới hạn công cụ báo cáo đúng website cửa hàng sở hữu. |

---

## 5. Kiểm trên trình duyệt thật (390 px và 1440 px)

Các lượt đi luồng thực tế chạy trên Chromium thật qua Playwright ở hai khổ màn hình **390 px** (di động) và **1440 px** (máy tính), đối chiếu trực tiếp kết quả với PostgreSQL (`order_db`, `payment_db`, `product_db`, `shipping_db`), outbox, sổ cái ghi kép và Mailpit:

| Đợt kiểm | Bản / nguồn ghi nhận | Các luồng đã đi ở 390 px và 1440 px | Kết quả |
|---|---|---|---|
| **Rà toàn hệ thống & quản trị** | `7d005f2c` (`ma-tran-luong.md:62-76`) | 11 trang Trang quản trị; duyệt cửa hàng (`UC-A01`, email tới sau 0,1 s); duyệt sản phẩm (`UC-A02`, lên Meilisearch sau ~9 s); tạo 5 nhân viên và kiểm 403 vượt quyền (`UC-A11`); tranh chấp → hoàn tiền phê duyệt 2 người (`MAKER_CHECKER_CONFLICT`); chạy đối soát ngày (200, 565 ms); mua COD ở 390 px → người bán xử lý ở 1440 px → webhook vận chuyển → Hoàn tất (sổ cái 6 bút toán cân, chống replay webhook). | Đạt; 0 lỗi console, 0 lỗi 4xx/5xx, không tràn ngang. |
| **Gộp lần 1 ổn định (`odg-m1`)** | `3753a56f` (`loi.md:122`, `13/12/2026`) | VietQR + thử lại thanh toán; đổi địa chỉ đơn chưa trả và đơn đã trả có phụ phí; COD tạo vận đơn; trả hàng toàn phần + hoàn tiền ngay; Tin nhắn gửi ảnh. | Đạt ở cả 390 px và 1440 px; 0 lỗi console, 0 phản hồi 4xx/5xx. |
| **T27 / T27j — hoàn phụ phí đổi địa chỉ** | `f02095ce` → `4c5cd549` (`loi.md:45,60,156`, `T27j-surcharge-legs-visible.md:5-28`, `13/12/2026`) | 3 kịch bản trên đơn trả trước VietQR 338.000₫ + phụ phí đổi địa chỉ 8.000₫ (= 346.000₫):<br>1. **Trả hàng, người bán chịu phí** (đơn `NM-20261213-4934B7CA`, phí 26.000₫): người mua thấy đủ 2 lệnh hoàn (338.000₫ + 8.000₫ = 346.000₫), nhập một tài khoản cho cả hai lệnh, quản trị tất toán từng lệnh không cần ghi chú tay, `orders.refunded_vnd = 346.000₫`.<br>2. **Trả hàng, người mua chịu phí** (đơn `NM-20261213-63FE5B3A`, phí 26.000₫): tạo 1 lệnh hoàn 320.000₫ (= 346.000₫ − 26.000₫), tất toán xong, sổ cái chuyển 26.000₫ từ ký quỹ sang `shipping_fee_payable`.<br>3. **Hủy đơn trả trước có phụ phí** (đơn `NM-20261213-C9BBEE9E`): người mua thấy đủ 2 lệnh (338.000₫ + 8.000₫ = 346.000₫), nhập tài khoản nhận, quản trị tất toán từng lệnh không cần ghi chú tay, `orders.refunded_vnd = 346.000₫`. | Đạt cả 3 kịch bản ở 390 px và 1440 px; phát hiện `L-37` ở lượt `f02095ce` đã sửa và xác nhận lại đạt ở `4c5cd549`. |
| **Website cửa hàng (P1, P2 & tàu 1)** | `027281c9`, `11279c1a`, `f1b7e1f8` (`docs/research/website-cua-hang/nghiem-thu-p1.md`, `nghiem-thu-p2.md`) | Mua ngay không cộng dồn, tạm tính giỏ hàng, giữ ý định mua qua đăng nhập/đăng ký OTP, phát hiện lệch giỏ ở tab khác, phiếu trả hàng hiện rõ số tiền hoàn và phí, trang đơn (nút "In / Lưu PDF", bỏ dòng thời gian trùng, gọn form tài khoản hoàn), chọn phân loại hết kích cỡ, cảnh báo xác minh COD, thanh trạng thái tải dưới Slow 4G, mua Flash Sale. | Đạt ở cả 390 px và 1440 px; 0 lỗi console, 0 lỗi 4xx/5xx. |
| **Kênh Người Bán** | `c18ddd8d`, `c8c316bc`, `0f9b1708` (`docs/research/kenh-nguoi-ban/nghiem-thu.md`) | 5 việc hằng ngày: xử lý đơn tới In vận đơn (4 click), đăng sản phẩm với ô Danh mục có tìm kiếm, hủy đơn theo lý do có sẵn (3 click), ẩn/hiện hàng loạt sản phẩm, chuyển tab dưới mạng trễ 1.500 ms không lộ dòng cũ, kiểm tra chéo 18 trang/tab `/admin` không chồng huy hiệu ở 390 px. | Đạt ở 390 px và 1440 px (riêng sắp xếp "Tồn thấp nhất" chưa hỗ trợ từ API). |
| **Thiết kế website** | `7a22255f`, tàu `r2-t1`..`r2-t4` (`docs/research/trinh-sua-website/nghiem-thu.md`) | Cảnh báo rời trang khi chưa lưu (`beforeunload`), đổi mẫu kèm hoàn tác, chọn khối trực tiếp từ khung xem trước (gồm khối chữ trang chủ từ trang Thông tin), kéo thả sắp xếp khối, thêm trang nội dung vào menu, ẩn mục Flash Sale ở 5 cửa hàng không có đợt, áp giảm giá trên bộ sưu tập, kiểm bố cục hero ở 390 / 768 / 1440 px. | Đạt ở 390 px, 768 px và 1440 px. |

---

## 6. Lỗi đã biết còn mở

Danh sách đầy đủ và lịch sử xử lý từng lỗi được theo dõi tại [docs/research/on-dinh-dong-goi/loi.md](research/on-dinh-dong-goi/loi.md). Các mục còn mở khi đóng gói bản `v1.0.0`:

- **`L-33` (P2 — 9 lỗi biên sổ cái/đối soát T24):** `REF-03`, `REF-04` *(một phần đã sửa ở `7e4ead88`)*, `ESC-03`, `PAY-02`, `PAY-03`, `COD-01`/`FEE-02`, `COD-02`, `COD-03`, `IDEM-02` (cùng 3 mục biên P3 `FEE-01`, `FEE-03`, `IDEM-03`); để sau bản phát hành (chi tiết mức ảnh hưởng và giảm thiểu hiện có xem [docs/SECURITY_REPORT.md](SECURITY_REPORT.md) mục 5.4).
- **`L-09` (P1 — đã sửa một phần ở `6333acb8`):** seed đã tạo khung Flash Sale theo giờ hiện tại, nhưng chưa có bước tự dọn dữ liệu kiểm thử sau khi chạy `make e2e` trên cửa hàng mẫu; khi dựng bản demo sạch chỉ chạy `make seed` trên volume mới.
- **`L-25` (P3):** khung Flash Sale đã kết thúc trên giao diện Kênh Người Bán hiển thị "Khung giờ đã kết thúc" vì chưa có API truy vấn khung theo danh sách ID; để sau bản phát hành.
- **`L-36` (P3):** một số bài kiểm thử tích hợp tính lease/timeout theo đồng hồ thực (`payment` watchdog, `order`/`shipping` outbox) có thể thất bại lẻ tẻ khi máy chủ chịu tải CPU rất cao (load average 39–45); chạy lại trên máy rảnh đều đạt.
- **Các mục bảo mật P2/P3 còn mở:** xem bảng tổng hợp và kế hoạch xử lý trong [docs/SECURITY_REPORT.md](SECURITY_REPORT.md) mục 4 và mục 5.
