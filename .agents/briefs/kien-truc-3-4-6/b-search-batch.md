# B — search: gom lô khi index Meilisearch

Đọc `AGENTS.md`. 3 tiến trình agy khác chạy song song. KHÔNG commit. KHÔNG chạy docker, `make up/e2e`, `nm-mac`.

## Phạm vi
Chỉ `services/search/internal/{events,meili,indexer}/**` (+ test). KHÔNG sửa `services/search/cmd/**`, `services/search/internal/config/**`
(A1 đang sửa phần khoá JWT ở đó), không sửa `docs/contracts.md` (ghi ghi chú vào báo cáo).

## Vấn đề (đã đo)
Consumer xử lý từng event: `meili.Client.UpsertProducts(ctx, docs, wait=true)` (`internal/meili/client.go:563`) gửi 1 tài liệu rồi chờ task
Meilisearch xong mới tới event kế. Log Meili: mỗi lô 1 tài liệu; seed DB mới (~19.000 sản phẩm) mất ~15 phút mới index hết. Import CSV
lớn sẽ làm độ trễ index vượt 5 s của đặc tả.

## Yêu cầu
1. Gom tối đa ~100 event hoặc ~200 ms (tải thấp: flush ngay khi không còn message chờ, để 1 sản phẩm vẫn index < 5 s).
2. **Gộp theo product id trong lô, giữ event CUỐI (theo thứ tự stream)** rồi mới tách thành 1 lệnh upsert (`AddDocuments`) + 1 lệnh xoá.
   Ví dụ: `delete(P)` rồi `upsert(P)` → P còn; `upsert(P)` rồi `delete(P)` → P bị xoá. Không để thứ tự xử lý làm mất sản phẩm.
3. Chờ task Meili một lần cho lô; thành công → ghi `processed_events` **cho từng event** rồi ack từng message.
4. **Lô độc**: task Meili lỗi → xử lý lại lô đó từng event một như cũ, để event hỏng đi vào DLQ hiện có; không nak cả lô lặp mãi.
5. Giữ idempotent theo `event_id` (event đã có trong `processed_events` thì bỏ qua) và giữ mọi xử lý khác của indexer (embedding/pgvector,
   cập nhật DB search…) đúng như cũ — chỉ gom phần gọi Meili (và phần khác nếu gom an toàn).
6. **Ưu tiên giữ nguyên durable consumer hiện tại** (`search-product-events`, kiểu subscription, deliver policy). Nếu buộc đổi push → pull:
   nêu rõ tên durable mới, deliver policy, và cách gỡ consumer cũ trên prod (không bỏ sót event, không phát lại toàn stream) trong báo cáo.

## Test bắt buộc
Gộp theo id (2 ví dụ trên + nhiều event cùng id); flush theo kích thước và theo thời gian; lô lỗi → rơi về từng event, event hỏng vào DLQ;
`processed_events` ghi đủ mỗi event; event trùng `event_id` bị bỏ qua.

## Kiểm tra phải xanh (dán kết quả)
`cd services/search && gofmt -l . && go vet ./... && go test -race ./... && golangci-lint run ./...` (PATH có `~/.local/bin`).
Test tích hợp DB thật (`make test-db`) Claude chạy trên Mac sau.

## Báo cáo
File đã sửa, mô tả luồng mới (kích thước lô, thời gian chờ, chỗ ack), durable consumer có đổi không, ghi chú cần thêm vào `docs/contracts.md`, output kiểm.
