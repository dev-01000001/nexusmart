# Swarm `be` — F-04, A14 (backend), OPS07

Đọc trước `.agents/briefs/sua-14-loi/common.md`.

**Được sửa**: `services/**`, `proto/**`, `gen/go/**` (chỉ qua `make proto`), `pkg/common/**`, `deploy/**`, `docs/contracts.md`.
**Cấm sửa**: `web/**`, `tests/**`, `tools/**`, `.github/**`, `scripts/**`.

## 1. F-04 — Nhãn vận đơn in lẻ thiếu người nhận
- Hiện trạng: `services/shipping/internal/webhook/label_handler.go:118-167` (HTML trả cho nút "In nhãn" ở chi tiết đơn của người bán) chỉ có
  mã đơn, mã shop dạng UUID, tuyến bằng mã tỉnh/mã phường dạng số; không có tên, SĐT, địa chỉ người nhận, không có người gửi. Nhãn PDF A6 in
  hàng loạt (`services/shipping/internal/labelpdf/renderer.go`) thì đủ.
- Cần: nhãn HTML có khối NGƯỜI GỬI (tên shop, SĐT, địa chỉ lấy hàng) và NGƯỜI NHẬN (họ tên, SĐT, địa chỉ đầy đủ với tên phường/tỉnh đọc được),
  lấy dữ liệu theo đúng nguồn mà nhãn PDF A6 đang dùng (đọc renderer + chỗ gọi nó). Thay UUID thô bằng mã đơn ngắn như nhãn PDF hiển thị.
  Giữ nguyên kiểm quyền theo đối tượng ở `ServeHTTP` (admin có capability, chủ shop, người mua chủ đơn) và `html.EscapeString` cho mọi trường.
  KHÔNG làm mã vạch (đặc tả không yêu cầu). Không log SĐT/địa chỉ thô.
- Test: unit cho hàm dựng HTML (có tên/SĐT/địa chỉ người nhận, ký tự đặc biệt bị escape, không còn UUID shop thô).

## 2. A14 — Không hoàn tiền được giao dịch chưa khớp đơn (phần backend)
- Hiện trạng: `services/payment/src/service.rs:5930-5939`, nhánh `ReconciliationActionKind::Refund` bắt buộc
  `input.payment_id.or(item.expected_payment_id)`; giao dịch chuyển khoản sai nội dung (không khớp đơn nào, không có expected_payment_id) ⇒
  `Validation("payment_id is required for REFUND")`, admin không xử lý được. Web gửi `payment_id: ""` cho REFUND (đúng thiết kế).
- Đặc tả UC-A14 (`docs/spec.md`): bước 4 "Gán giao dịch vào đơn, hoặc đánh dấu hoàn tiền"; bước 5 "phát event tương ứng và ghi audit log";
  hậu điều kiện "mỗi giao dịch có kết luận: đã gán, đã hoàn hoặc đang treo".
- **Bước 0 (bắt buộc, có điểm dừng)**: lần theo đường webhook → `process_verified_webhook` / `decide_webhook_action` → `reconciliation_queue`
  cho giao dịch không khớp đơn và xác nhận đường này KHÔNG ghi bút toán sổ cái nào. Nếu có ghi ⇒ DỪNG phần A14, báo manager (file:dòng, bút toán).
- Quyết định của manager (hợp đồng, không đổi):
  - Có payment (input hoặc expected): giữ NGUYÊN đường REFUND hiện tại.
  - Không có payment: "đánh dấu đã hoàn" — bắt buộc `note` không rỗng (mã giao dịch admin đã chuyển trả tay), mục chuyển sang trạng thái đã xử lý
    với action REFUND, KHÔNG tạo refund row, KHÔNG ghi sổ cái (khoản nhận này chưa từng được ghi sổ; ghi chú điều này trong code + contracts).
    `note` rỗng ⇒ `Validation` với thông điệp tiếng Việt rõ ("Nhập mã giao dịch chuyển trả cho người gửi").
  - CHỈ đường mới "đánh dấu đã hoàn" phát một outbox event trong cùng transaction, theo mẫu outbox có sẵn của payment (đọc skill
    `add-event`): subject `payment.reconciliation.resolved`, payload `event_id, item_id, provider_tx_id, action, actual_amount_vnd, note,
    resolved_by, resolved_at`. Chưa cần consumer. KHÔNG đổi event của ASSIGN hay REFUND có payment (test đếm outbox sẵn có phải giữ nguyên).
    Cập nhật bảng event ở `docs/contracts.md`. Kiểm audit log quản trị đã ghi thao tác này chưa (gateway hay payment); chưa có thì báo manager,
    đừng tự dựng hệ audit mới.
  - Idempotent: giải quyết lại mục đã xử lý trả về `already_resolved` như hiện tại, không phát event lần hai.
  - Không cần đổi proto nếu request hiện tại đã có `note`; nếu buộc phải đổi proto thì DỪNG và hỏi manager trước.
- Test: integration Postgres trong `services/payment/tests/` theo mẫu test đối soát có sẵn (skip khi thiếu `TEST_PAYMENT_DB_URL`):
  mục không có payment + note ⇒ đã xử lý, không có refund row, không có bút toán mới, có đúng 1 outbox event; note rỗng ⇒ Validation;
  gọi lại ⇒ already_resolved, không thêm event; REFUND có expected_payment_id vẫn chạy như cũ. Thêm unit test nếu tách được hàm thuần.
- Kiểm: `cd services/payment && cargo fmt --all -- --check && cargo clippy --all-targets -- -D warnings && cargo test <tên test mới>`.
  Clippy/test cả crate mất lâu: chạy MỘT lần ở cuối; nếu quá 2 phút thì chỉ chạy `cargo test <tên>` và ghi rõ trong báo cáo.

## 3. OPS07 — Tỉ lệ lỗi SLO bị thổi phồng
- Hiện trạng: `pkg/common/metrics/metrics.go:118-128` tăng `grpc_errors_total` cho mọi mã khác OK (kể cả NotFound, InvalidArgument,
  PermissionDenied… do client gây ra). `deploy/observability/prometheus/rules/slo.yml:60-119` dùng thẳng `rate(grpc_errors_total[..])` làm
  error ratio ⇒ đốt oan error budget, cảnh báo giả. Detector AIOps (`services/aiops/src/detector.rs:212`) đã lọc
  `code=~"Internal|Unavailable|DeadlineExceeded|Unknown|Aborted|ResourceExhausted"`.
- Cần: sửa rule SLO (mọi biểu thức dùng `grpc_errors_total`) chỉ đếm cùng tập mã phía server với detector. Tìm HẾT các bản rule trong
  `deploy/` và `infra/` (`rg -n grpc_errors_total deploy infra`, không cắt kết quả), kể cả `PrometheusRule` của Helm/K8s, và sửa đồng bộ mọi bản
  tính error ratio/budget; dashboard Grafana xem lỗi theo code thì giữ. KHÔNG đổi metric trong
  `pkg/common` (dashboard đang xem lỗi theo method/code). Kiểm luôn metric gRPC của payment (Rust, `services/payment/src/metrics.rs`) có nhãn
  `code` cùng tên để rule áp được cho cả payment; nếu khác, ghi vào báo cáo.
- agy từng ghi "2 lỗi đo sai nghiêm trọng" ở UC-OPS07: đọc mục OPS07 trong `.runs/kiem-tra/uc-admin-ai-ops.md`; lỗi thứ hai nếu nằm trong
  `deploy/**` và sửa được bằng diff nhỏ thì sửa, không thì ghi vào báo cáo.
- Test: `promtool check rules` nếu có trong máy (hoặc script lint sẵn trong `deploy/`), cộng `promtool test rules` nếu repo đã có file test rule;
  không có công cụ thì ghi rõ trong báo cáo.

## Lệnh kiểm phải xanh trước khi báo xong (dán phần cuối output)
- shipping: `cd services/shipping && gofmt -l <file đã sửa> && go build ./... && go vet ./internal/webhook/ && go test -count=1 ./internal/webhook/`
- payment: lệnh ở mục 2.
- OPS07: lệnh ở mục 3.
Manager chạy sau: `make lint`, `make test`, `make test-db`, rebuild image, e2e.
