# T36 — timeline đơn hiện sai thứ tự khi store bắc cầu trạng thái trong cùng một transaction

- Nhánh `feat/r2-odg-l33`, worktree `/Users/Apple/Document/nexusmart-odg-l33`. Làm **sau T35**, trên kết quả của T35, vì cả hai cùng sửa `services/order/queries/orders.sql` và `internal/db/orders.sql.go`.
- Không commit, manager commit.

## Lỗi

Phiên 4 phát hiện, điều phối đã kiểm code.

- Store bắc cầu `PREPARING → SHIPPING → DELIVERED` (hoặc `RETURNED`) trong **cùng một transaction**, ở `services/order/internal/store/postgres.go` khoảng dòng 2793 và 2855.
- `order_timeline_events.created_at` có `DEFAULT NOW()` (`migrations/0001_init.sql:95`). `NOW()` là giờ bắt đầu transaction, nên hai dòng timeline trùng giờ tới từng micro giây.
- `ListOrderTimelineByOrderID` (`queries/orders.sql`) sắp theo `created_at ASC, id ASC`, mà `id` là UUID ngẫu nhiên, nên thứ tự hai dòng đúng hay sai như tung đồng xu.
- Bằng chứng trên audit, đơn `e69ac297`: dòng `DELIVERED` (from `SHIPPING`) và dòng `SHIPPING` cùng `21:18:50.214561`, và API trả `DELIVERED` đứng trước `SHIPPING`.
- Ảnh hưởng: timeline sai ở cả ba phía, người mua, người bán và quản trị.

## Sửa

- `InsertTimelineEvent` trong `services/order/queries/orders.sql` ghi thẳng `created_at = clock_timestamp()`. Giờ thực tăng dần trong transaction nên thứ tự theo đúng thứ tự INSERT.
- Kiểm lại: đây có phải đường INSERT runtime duy nhất vào `order_timeline_events` không. Điều phối đã grep; bạn grep lại cả `internal/` (trừ test) và báo kết quả.
- Không đổi tham số của query, không thêm migration, không đổi thứ tự `ORDER BY`.
- Dữ liệu cũ đã trùng giờ giữ nguyên.
- `cd services/order && sqlc generate`. Diff của file sinh chỉ được ở query này.
- Store bộ nhớ (`internal/store/memory*.go`), nếu có timeline: kiểm nó trả đúng thứ tự chèn. Đúng rồi thì không sửa.

## Test (PG thật, đỏ trước)

- Đi qua **đúng đường bắc cầu** trong store: đơn đang `PREPARING` nhận cập nhật `DELIVERED`, sinh 2 dòng timeline trong cùng một transaction. Gọi `ListOrderTimelineByOrderID`: `SHIPPING` phải đứng trước `DELIVERED`, và `created_at` của `SHIPPING` phải nhỏ hơn hẳn.
- Thêm một ca cho đường `RETURNED` nếu ở dòng 2855 đó là đường riêng.
- Trước khi sửa: chạy `-count=20` để thấy đỏ ít nhất một lần, hoặc chứng minh hai `created_at` bằng nhau. Ghi output.
- Sau khi sửa: `-count=20` xanh cả 20 lần.
- Grep `skipping` và `--- SKIP`: phải ra 0.

Postgres tạm: làm như T35 (container riêng, `--tmpfs`, `-d postgres` khi tạo DB, dọn sau khi xong, `DOCKER_CONFIG=$HOME/.docker-nocreds`).

## Phạm vi

- **Được sửa:** `services/order/queries/orders.sql` (chỉ `InsertTimelineEvent`), `services/order/internal/db/orders.sql.go` (chỉ qua `sqlc generate`), test trong `services/order/internal/store/`.
- **Cấm:** migration, `proto/`, `web/`, mọi service khác, và phần T35 đã sửa (không đổi logic REF-03).

## Lệnh phải xanh

```bash
cd services/order && sqlc generate && git diff --stat internal/db/
cd services/order && gofmt -l . && go vet ./... && golangci-lint run ./... && go test -race -count=1 ./...
cd services/order && TEST_ORDER_DB_URL=... go test -race -count=20 -v -run '<TênTest>' ./internal/store/ 2>&1 | grep -cE 'skipping|--- SKIP'   # 0
```

## Báo cáo

- Kết quả grep các đường INSERT.
- Output đỏ trước khi sửa, diff, output xanh của `-count=20`.
- Số lần skip (phải là 0).
