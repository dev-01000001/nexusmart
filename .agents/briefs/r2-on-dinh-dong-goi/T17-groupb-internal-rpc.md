# T17 — Nhóm B: RPC nội bộ còn nhận JWT người dùng (v-07, v-14, v-16). Giai đoạn 1: chỉ đọc và đề xuất

Đọc `CHUNG.md` trước. **Giai đoạn này không sửa file nào.** Ghi kết quả vào báo cáo rồi dừng. Manager duyệt xong mới gửi tiếp trong cùng phiên.

## Phát hiện cần kiểm
Chi tiết ở `~/security-audit-skill/nexusmart/run-1/NEEDS-VALIDATION.md` (các mục `ProductService.ReserveStock…`, `PaymentService.CreatePayment and CancelPayment…`, `ShippingService.CreateShipment…`).
- v-07: `ProductService.ReserveStock` map `nil` trong `internalRPCs` (`pkg/common/auth/auth.go`), handler chỉ kiểm có user. JWT người dùng bất kỳ giữ tồn SKU của cửa hàng khác.
- v-14: `PaymentService.CreatePayment`, `CancelPayment` nhận JWT người mua (`services/payment/src/auth.rs` `SERVICE_METHOD_ALLOWLIST` và handler).
- v-16: `ShippingService.CreateShipment` nhận JWT người bán mà không kiểm đơn thuộc cửa hàng đó.

## Việc cần làm
1. Với từng RPC: liệt kê **mọi** nơi gọi (gateway handler, service khác, job, consumer, test e2e trong `tests/e2e`), mỗi nơi gửi token gì (JWT người dùng chuyển tiếp hay token service), và `file:dòng`.
2. Xác nhận hay bác từng phát hiện bằng đọc nguồn.
3. Đề xuất cách sửa nhỏ nhất cho từng RPC:
   - Nếu mọi nơi gọi hợp lệ đều là service: bắt token service (thêm vào `internalRPCs` / `SERVICE_METHOD_ALLOWLIST` đúng tên service gọi, đổi chỗ gọi sang token service), bỏ nhánh JWT người dùng.
   - Nếu có nơi gọi hợp lệ bằng JWT người dùng (ví dụ gateway cho người mua đổi phương thức thanh toán): giữ nhánh đó nhưng thêm kiểm quyền theo đối tượng, và nói rõ service lấy dữ liệu sở hữu từ đâu mà không đọc DB service khác.
4. Liệt kê test unit, test-db và e2e sẽ phải sửa theo, và test tái hiện sẽ viết trước cho từng RPC.
5. Ước lượng số file sửa mỗi RPC.

Mã việc cho báo cáo: `t17-groupb-internal-rpc`.
