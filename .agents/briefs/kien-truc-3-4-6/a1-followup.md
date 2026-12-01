# A1 — việc tiếp (review của Claude, 2026-12-01)

Review: thiết kế và bảng allowlist đúng (Claude đã soát call site; 5 RPC siết về nil không có caller token service ở prod). B (search) và C
(gateway seller shell) đã XONG, nên giờ bạn được sửa thêm mọi `*_test.go` trong `services/**`, gói mới `pkg/common/auth/authtest/`, và
`docs/contracts.md`. KHÔNG sửa code không phải test của B/C (`services/search/internal/{events,indexer,meili}`, `services/gateway/internal/router/handlers_seller_shell.go`, web). KHÔNG commit, không docker/nm-mac/cargo.

## Việc
1. **Gỡ nhánh test-compat khỏi package auth chạy thật**: xoá `NewManager`, `managerKindTestCompat`, `deriveTestUserKey` (và mọi nhánh liên quan)
   khỏi `pkg/common/auth`. Tạo `pkg/common/auth/authtest` (chỉ test import) với helper giữ được cách gọi hiện có của test (ví dụ
   `authtest.NewManager(label, ttl)` dựng `*auth.Manager` bằng constructor EdDSA thật, khoá suy từ label). Thay lời gọi trong ~80 file test
   (`rg -l 'NewManager\(' --glob '*_test.go'`). Code không phải test KHÔNG được import `authtest`.
2. `services/search/internal/grpcserver/server_test.go`: `HybridSearch` bằng token service giờ phải `PermissionDenied` (allowlist nil) — sửa assertion.
3. `services/gateway/internal/middleware/w2a_middleware_test.go`: đang ký HS256 → dùng authtest/khoá dev.
4. `gofmt -w services/search/internal/config/config.go`.
5. `docs/contracts.md`: áp đúng 3 đoạn (a) RBAC & Auth dòng ~130, (b) §4.10 internalRPCs, (c) §7 biến môi trường — như bạn đề xuất trong báo cáo
   trước — và thay chú thích "(gateway does not hold SERVICE_JWT_SECRET)" thành "(gateway does not hold a service signing key)". Áp thêm ghi chú
   §5 của search (B) dưới đây vào dòng `search` của §5 Event Consumer Rules:

### 4. Ghi chú cần thêm vào `docs/contracts.md`

Tại mục **§5 Event Consumer Rules** ([docs/contracts.md](file:///home/tai/Document/nexusmart/docs/contracts.md#L747)), bổ sung cho dòng `search`:
- `search-product-events` (`product.>`) giữ nguyên push durable queue consumer (`search-product-workers`, `DeliverAll`, `AckWait=120s`, `MaxDeliver=21`) và nâng tại chỗ `MaxAckPending` lên `100` qua `UpdateConsumer` (riêng `search-user-events` giữ `MaxAckPending=4`).
- `product.upserted` và `product.deleted` được gom theo lô tối đa `100` event hoặc `200ms`, lọc `event_id` đã có trong `processed_events` trước rồi gộp theo `product_id` (giữ event cuối theo thứ tự stream) trước khi đồng bộ Meilisearch bằng 1 lệnh `AddDocuments` + 1 lệnh `DeleteDocuments` và chờ task trong cùng DB transaction; chỉ ghi `processed_events` (cho từng event trong lô) và `AckSync` từng message sau khi Meilisearch thành công.
- Khi lô lỗi (poison batch), DB transaction rollback hoàn toàn và consumer tự rơi về xử lý từng event một theo luồng chuẩn để cách ly event hỏng sang `dead_letter_events` + `NEXUSMART_DLQ`. `product.category_updated` hoạt động như barrier (flush lô sản phẩm trước khi xử lý).

---

## Kiểm tra phải xanh (dán kết quả)
Tuần tự từng module Go có file đổi: `gofmt -l`, `go vet ./...`, `go test -race ./...`, `golangci-lint run ./...`.
`rg -n 'NewManager\(|managerKindTestCompat|deriveTestUserKey' --glob '*.go' --glob '!**/*_test.go'` → chỉ còn trong `pkg/common/auth/authtest`.
`rg -ln 'auth/authtest' --glob '*.go' --glob '!**/*_test.go' --glob '!pkg/common/auth/authtest/**'` → rỗng.
Báo cáo: file đổi, output kiểm.

