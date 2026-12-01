# W2-*-be — luật chung cho 3 swarm backend đợt 2, giai đoạn P2 (CHỈ THÊM FILE MỚI)

Đọc trước: `.agents/briefs/shopify-e2e/common.md`, `AGENTS.md`, skill `add-rpc`, `add-migration`, `ponytail`, và **nguồn sự thật**
`.runs/shopify-e2e/wave2-contract-v2.md` (§2 proto đã sinh sẵn trong `gen/go`, §3 migration + truy vấn + trần, §5.4 schema khối an toàn, §7.1 tiêu chí
test, **§9 ghi đè mọi chỗ mâu thuẫn**). Chữ trả cho người dùng (thông điệp lỗi) theo `.agents/briefs/thuat-ngu-chuan/glossary.md`.

## Luật cứng của giai đoạn P2
- Một phiên khác đang sửa file có sẵn trong `services/**` (chuỗi hiển thị) trên CÙNG working tree. Bạn **chỉ được TẠO FILE MỚI** trong service của
  mình: migration mới (đúng tên ở §3), `queries/<tên>.sql` mới, file `.go` mới (cài RPC = method trên server struct sẵn có, đặt ở file riêng; test
  `*_w2_test.go`), và file sqlc sinh lại trong `internal/db` (`cd services/<svc> && sqlc generate`; không sửa tay file sinh).
- **Cấm sửa bất kỳ file có sẵn nào** (kể cả `server.go`, `store.go`, `pg_store.go`, `schema_v2.go`, `validate.go`, `main.go`, `sqlc.yaml`,
  `go.mod`, `go.sum`), cấm xóa/dời file. Cần nối vào interface/khởi tạo có sẵn: xem brief riêng của bạn (cầu nối chỉ cần ở `order`, `product`).
  Ghi DANH SÁCH sửa nối cần làm ở P3 (file:dòng + thay đổi 1–3 dòng) trong báo cáo.
- **Cấm công cụ ghi đè hàng loạt** trên file có sẵn: KHÔNG `gofmt -w .`, `goimports -w .`, `golangci-lint run --fix`, `go mod tidy`, `prettier --write`,
  `sed -i` trên thư mục. Chỉ format file MỚI của bạn bằng tên file cụ thể (`gofmt -w <file mới>`). Lint báo lỗi ở file có sẵn (không do bạn) ⇒ ghi
  vào báo cáo, không sửa. Manager so hash mọi file có sẵn trước/sau lượt chạy; hunk logic Go trong file có sẵn = vi phạm.
- `go test ./...` hoặc `go vet` vỡ ở file có sẵn vì thay đổi của bạn (vd fake trong test không cài method mới) ⇒ DỪNG, hoàn tác phần gây vỡ trong
  file mới của bạn, báo manager — không sửa file có sẵn.
- Module phải luôn build + test xanh sau mỗi bước (phiên kia chạy `make lint`/`make test` trên working tree).
- Không `git add/commit/stash/checkout/reset`. Không `make up`, `make e2e`, `make e2e-web`, `make test-db` đầy đủ, docker compose, không rebuild
  container. Không sửa `proto/`, `gen/go`, `pkg/common`, `services/gateway`, `web/`, `tests/`.
- **Không chạy lệnh dài** (quota model phụ của agy dùng cho tác vụ nền đã hết: lệnh nào bị đẩy xuống nền là phiên agy chết giữa chừng). Mỗi lệnh
  phải xong trong ~2 phút: test đúng gói/đúng tên (`go test -count=1 -run 'TestX' ./internal/service/`), không `-race` khi đang lặp, không
  `go test ./...` cả module nhiều lần. KHÔNG tự chạy test PG và gate đầy đủ: viết test PG (`t.Skip` khi thiếu `TEST_<SVC>_DB_URL`, đúng mẫu test PG
  có sẵn của service), manager tự chạy trên Postgres tạm rồi gửi lỗi lại cho bạn cùng phiên.
- Migration chỉ chạy được một chiều trên DB thật: viết cẩn thận ngay lần đầu, idempotent (`IF NOT EXISTS`), kiểm bằng test PG trước khi báo xong.
- Quyền: dữ liệu người bán lọc theo `shop_id` lấy từ claims đã xác minh (luật AGENTS.md 5); seller không được truyền `shop_id` của cửa hàng khác;
  RPC công khai không tin claims. Tiền `int64` VND. Log không lộ SĐT (dùng `logger.MaskPhone`).
- Mã lỗi domain: trả gRPC status đúng code ở §4.4 và đúng cách `services/gateway/internal/httpx/response.go` `extractDomainCode` đọc mã (đọc file
  đó để biết định dạng, KHÔNG sửa).

## Lệnh kiểm phải xanh trước khi báo xong (dán phần cuối output)
`cd services/<svc> && gofmt -l <file mới> && go build ./... && go vet ./...` và `go test -count=1` các gói bạn thêm file (không `-race`, không cả module).
Manager chạy sau: `golangci-lint`, `go test -race ./...` cả module, test PG trên Postgres tạm.

## Báo cáo cuối
File mới, RPC đã cài, test (unit + PG: số pass/skip), danh sách sửa nối cho P3, chỗ lệch hợp đồng (kèm lý do), câu hỏi cho manager.
