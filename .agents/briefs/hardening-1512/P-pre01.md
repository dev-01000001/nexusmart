# P: sửa PRE-01 (F11 không tính leg 1..N của hoàn tiền trả hàng)

Đọc `CHUNG.md` và `services/payment/CLAUDE.md` trước.

## Vùng sở hữu
- Được sửa: `services/payment/**`, `services/order/internal/service/returns.go` và test của order, `docs/contracts.md` (mục CreateRefund).
- Cấm sửa: `services/assistant/**`, `evals/**`, `web/**`, `proto/**`, `gen/**`. Proto không đổi: trường `requested_by` đã có sẵn.

## Lỗi
Trả hàng hoàn qua nhiều thanh toán (thanh toán gốc cộng phụ phí đổi địa chỉ): order tạo leg 0 với `require_approval_if_large=true`, `requested_by=maker`, `operation_total_vnd` là tổng mọi leg. Các leg 1..N có `require_approval_if_large=false`. payment bỏ `requested_by` khi lời gọi service không bật cờ (`services/payment/src/grpc.rs:418-432`, `service.rs:3345-3360`), nên leg 1..N lưu `requested_by = NULL`. Truy vấn tổng 24 giờ F11 (`service.rs`, khoảng dòng 3636, lọc `requested_by IS NOT NULL`) vì thế bỏ sót chúng. Lệnh hoàn thủ công tiếp theo trên cùng đơn trong 24 giờ có thể vượt ngưỡng mà không cần duyệt 2 người.

## Hợp đồng chốt (manager)
1. **payment:** với lời gọi bằng token service mà `require_approval_if_large == false` và `requested_by` khác rỗng (sau trim), LƯU `requested_by` vào bản ghi `refunds`. Chỉ để ghi nhận người tạo và cộng vào tổng 24 giờ F11. KHÔNG dùng nó để quyết định duyệt: lệnh không bao giờ vào `pending_approval` vì cờ đã tắt.
   - Giữ nguyên: bắt buộc có `requested_by` khi `require_approval_if_large == true`; lời gọi bằng JWT người dùng vẫn lấy maker từ `sub`; lời gọi service không gửi `requested_by` thì vẫn lưu NULL.
   - Không thêm migration. Cột đã có, và prod có 0 dòng `return_requests` nên không cần backfill.
2. **order** (`returns.go`, khoảng dòng 1933-1955): mọi leg đều gửi `RequestedBy = strings.TrimSpace(curRR.RefundRequestedBy)` khi giá trị này khác rỗng. `RequireApprovalIfLarge` và `OperationTotalVnd` chỉ đặt ở leg 0, như hiện tại. Đây chính là phần đã thêm ở `f0f14bd5` rồi hoàn nguyên ở `77dbd1c4`.
3. **Các chỗ gọi CreateRefund khác** (đã rà, KHÔNG đổi):
   - `services/order/internal/service/handlers.go:271`: hoàn khi huỷ đơn, saga tự động, không có `requested_by`.
   - `services/order/internal/service/address_update.go:2012` và `:2560`: hoàn phụ phí đổi địa chỉ. Hãy xác nhận cả hai không gửi `requested_by`.
   - `services/gateway/internal/router/handlers_payment.go:1033`: lời gọi bằng JWT người dùng.
   - Những lệnh này vẫn KHÔNG tính vào F11. Nếu thấy chỗ nào gửi `requested_by` khi cờ tắt thì báo trong báo cáo, không tự đổi.
4. **Triển khai lệch phiên bản an toàn cả hai chiều:** payment cũ bỏ qua trường này; order cũ không gửi nó. Ghi điều này vào `docs/contracts.md`, mục CreateRefund, cùng ngữ nghĩa mới của `requested_by`.
5. **Giao diện** duyệt và đối soát trên web sẽ hiện người tạo cho leg 1..N. Leg 1..N không bao giờ vào `pending_approval`, nên phần kiểm "người duyệt khác người tạo" không bị ảnh hưởng. Đây là hành vi mong muốn, không sửa web.

## Test bắt buộc (đỏ trước, rồi xanh)
- **payment, test PG** (`TEST_PAYMENT_DB_URL`):
  - (a) service, cờ tắt, `requested_by="maker-1"`, số tiền trên ngưỡng: bản ghi lưu `requested_by="maker-1"`, KHÔNG ở `pending_approval`.
  - (b) kịch bản đầy đủ: leg 0 (cờ bật, tổng thao tác dưới ngưỡng) và leg 1 phụ phí (cờ tắt, `requested_by=maker`) trên thanh toán liên kết của cùng đơn, cả hai dưới ngưỡng. Sau đó một lệnh hoàn thủ công trong 24 giờ trên cùng đơn, cộng dồn vượt ngưỡng, phải vào `pending_approval`. Phải chứng minh trước bản sửa nó KHÔNG vào.
  - (c) hoàn huỷ đơn tự động (service, cờ tắt, không `requested_by`): `requested_by` NULL, không tính vào tổng, không cần duyệt.
- **order:** unit và PG test kiểm leg i ≥ 1 gửi `RequestedBy` bằng maker, `RequireApprovalIfLarge=false`, `OperationTotalVnd=0`; leg 0 giữ nguyên. Cập nhật hoặc gỡ test cũ đang kiểm "leg 1..N không có RequestedBy" (từ `77dbd1c4`) và ghi rõ trong báo cáo.

## Lệnh phải xanh và dán output
- `cd services/payment && cargo fmt --check && cargo clippy --all-targets -- -D warnings && TEST_PAYMENT_DB_URL=... cargo test -- --nocapture 2>&1 | tee /tmp/...`. `grep -iE 'skipping|not set'` trên log phải rỗng.
- `cd services/order && gofmt -l . && golangci-lint run ./... && go test -race -count=1 ./... && TEST_ORDER_DB_URL=... go test -race -count=1 -p 1 ./...`. Không có SKIP.
