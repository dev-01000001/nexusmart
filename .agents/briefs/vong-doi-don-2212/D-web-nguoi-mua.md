# Luồng D: web phía người mua và phần dùng chung

Đọc `CHUNG.md`, `web/CLAUDE.md`, skill `design-system` trước.

1. **Hành trình đầy đủ hơn cho người mua.** `OrderTrackingCard` chỉ dùng `order.timeline`, nên thiếu "đang lấy hàng". `GET /api/v1/shipping/shipments/{id}` đã trả `events`, `orders.server.ts` đang bỏ đi. Truyền sự kiện chiều FORWARD xuống và gộp bằng hàm thuần (có test):
   - có sự kiện vận đơn thì bỏ các mốc của đơn sinh ra từ chính sự kiện đó (note có tiền tố `[trạng thái]`, mốc SHIPPING/DELIVERED do vận chuyển ghi), không hiện hai lần cùng một việc;
   - sắp theo thời gian; sự kiện lạ không làm hỏng trang; không có sự kiện hoặc gọi vận chuyển lỗi thì hiện như hiện tại;
   - giữ mốc đặt hàng, xác nhận, chuẩn bị, tạo vận đơn, hoàn tất, hủy, trả hàng;
   - không hiện `raw_status` hay ghi chú nội bộ.
2. **Sự cố kiện hàng** (hợp đồng 3): `canRequestRedelivery` trả false khi có `exception_kind`; thẻ theo dõi hiện nhãn đúng chữ hợp đồng, kèm một câu hướng dẫn liên hệ cửa hàng (dùng nút chat có sẵn nếu trang đang có). Cập nhật kiểu `GatewayShipment`.
3. **Tự cập nhật.** `OrderDetailClientView` hiện chỉ tải lại khi quay lại tab. Thêm tải lại mỗi 60 giây khi tab đang hiện và đơn ở CONFIRMED, PREPARING, SHIPPING. Bỏ qua lượt khi đang gửi thao tác hoặc đang mở hộp thoại/biểu mẫu, để không mất chữ đang nhập. Dọn timer khi rời trang. Vận đơn và hành trình cũng phải mới, không chỉ trạng thái đơn. Đừng gọi `router.refresh()` mỗi phút nếu gọi BFF có sẵn là đủ.
4. **Tiêu đề mốc COMPLETED** (`getTimelineEventTitle`, `orderMeta.ts:1608`), kiểu nhận thêm `actor_role`:
   - `from_status` là RETURN_REQUESTED → "Đã đóng yêu cầu trả hàng · Đơn hàng hoàn tất";
   - người thực hiện là `system` hoặc note tự hoàn tất → "Đơn hàng tự động hoàn tất";
   - còn lại → "Khách hàng đã xác nhận nhận hàng".
   Luồng E dùng hàm này và đã truyền cả object sự kiện, không cần sửa bên đó. Kiểm chỗ gọi ở admin.
5. **`seller_ship_timeout`**: `localizeTimelineNote` và chỗ dịch lý do hủy (`orderMeta.ts` gần dòng 478 và 858). Đơn hủy vì quá hạn của cửa hàng không được mô tả là "theo yêu cầu hoặc do quá hạn thanh toán". Thêm kind `ORDER_SHIP_TIMEOUT` ở mọi chỗ trong vùng của bạn đang dịch `ORDER_CONFIRM_TIMEOUT`.

Lệnh xanh trong `web/`: `npm run lint`, `npm run format:check`, `npm run test:unit`, `npm run check:data`, `NEXT_DIST_DIR=.next-vdD npm run build` (sau đó hoàn nguyên `tsconfig.json`, `next-env.d.ts` nếu bị đổi, xoá `.next-vdD`). Luồng E sửa `features/seller` cùng lúc: lỗi ở file của E thì ghi lại, đợi vài phút chạy lại, không sửa hộ.
