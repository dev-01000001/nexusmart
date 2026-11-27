# Swarm B — chữ hiển thị và link do backend sinh ra

Đọc trước: `.agents/briefs/thuat-ngu-chuan/common.md`, `.agents/briefs/thuat-ngu-chuan/glossary.md` (cả 4 mục), `AGENTS.md`,
`services/payment/CLAUDE.md`.

Mục tiêu: mọi chuỗi tiếng Việt mà backend trả về cho người dùng (thông báo lỗi gRPC/REST, nội dung thông báo in-app, email, câu trả lời và
system prompt của trợ lý AI, chữ mặc định của mẫu website trong `services/user/internal/site`) theo đúng thuật ngữ + giọng văn glossary; mọi
link backend sinh ra dùng URL mới (glossary §1).

## Được sửa
- `services/**/*.go`, `services/**/*.rs`, `services/**/testdata/**`, test Go/Rust trong `services/` (cả `*_test.go`, `*_tests.rs`, `services/payment/tests/`).
- `tests/e2e/**` (Go): chỉ assertion so khớp chữ/URL backend vừa đổi.
- `evals/assistant/**`: chỉ khi ca chấm so khớp chữ vừa đổi (không nới tiêu chí chấm).

## Cấm sửa
**`services/payment/**` (đợt này KHÔNG sửa: một phiên khác đang sửa migration payment và chạy test-db; phần payment — mock path
`/checkout/mock-zalopay` và chuỗi hiển thị — làm ở lượt sau. Liệt kê sẵn trong báo cáo các chỗ cần sửa ở payment: file:dòng, chữ cũ → mới).**
`web/**`, `tests/ui-flows/**`, `tests/e2e-web/**`, `tests/playwright/**`, `tools/**` (swarm S1 đang sửa song song), `proto/**`, `gen/**`,
`docs/**`, `*.md`, migration đã có (`**/migrations/**` — không sửa file cũ; không tạo migration sửa dữ liệu).

## Hợp đồng URL với web (S1 đang làm phía web)
- Link khách: `<site>/orders/<id>`, `<site>/orders`, `/register`, `<host>/reset-password?token=…`, `/account?tab=vouchers`.
- Link người bán: `/seller/orders`, `/seller/orders/<id>`, `/seller/products`, `/seller/products/<id>`; các path seller/admin khác theo glossary §1.
- (LƯỢT SAU, không làm đợt này) `services/payment/src/zalopay.rs`: mock order_url `/checkout/mock-zalopay?app_trans_id=…&…` (test tương ứng trong `zalopay_tests.rs`,
  `services/payment/tests/`). Nếu payment kiểm/allowlist path mock thì nhận cả path cũ `/thanh-toan/mock-zalopay` (giao dịch cũ trong DB).
- `services/user/internal/site/*` (mẫu website, `templates_catalog.go`, `schema_v2.go`): href mặc định dùng path mới (`/products`, `/about`…).
  Nếu schema có kiểm/allowlist href nội bộ thì nhận cả path mới lẫn path cũ (website đã lưu trong DB còn href cũ; web sẽ 308).

## Không được đổi (glossary §4 — nhắc lại vì backend dễ nhầm)
- Từ khóa/regex để **nhận diện đầu vào**: `services/assistant/internal/guardrail`, `services/assistant/internal/policy` phần so khớp,
  `services/product/internal/moderation`, `services/product/internal/store/search.go` (chuẩn hóa tìm kiếm), `pkg/common/textnorm`, parser lý do.
  Chỉ đổi chuỗi xuất ra. Không chắc một chuỗi là "nhận diện" hay "xuất ra" thì giữ và ghi vào báo cáo.
- Mã lỗi, enum, key JSON, tên field, log message tiếng Anh, chữ trong log (log không phải UI).
- Dữ liệu mẫu (tên cửa hàng/sản phẩm mẫu).
- Trợ lý AI: chỉnh system prompt để model dùng thuật ngữ glossary (cửa hàng, website cửa hàng, mã giảm giá, đơn vị vận chuyển…) và giọng
  trang trọng; không đổi luật an toàn, không đổi quyền tool, không nới guardrail.

## Lệnh kiểm phải xanh
- Go: chạy `go vet ./... && go test -race ./...` trong **từng** module bạn sửa (cd vào module; GOFLAGS đã `-p=4`). Chạy `gofmt -l .` = rỗng.
- Rust: nếu sửa `services/aiops`: `cd services/aiops && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`.
- `cd tests/e2e && go vet ./...` (chỉ biên dịch, không chạy e2e).
Dán dòng tổng kết thật vào báo cáo. Ghi `.runs/thuat-ngu/changes-b.tsv`.
