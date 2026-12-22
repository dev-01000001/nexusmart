# Luồng E: web phía người bán

Đọc `CHUNG.md`, `web/CLAUDE.md`, skill `design-system` trước.

1. **Hạn xử lý** (`action_deadline_at`, hợp đồng 1; khai báo trong kiểu đơn hàng của `features/seller`). Hàm thuần có test, nhận `nowMs`:
   - CONFIRMED: "Còn 5 giờ để chuẩn bị hàng"; PREPARING: "Còn 2 ngày để tạo vận đơn"; dưới 1 giờ thì theo phút; quá hạn: "Quá hạn xử lý".
   - Tông: còn dưới 12 giờ hoặc quá hạn là cảnh báo, còn lại trung tính. Rỗng thì không hiện gì.
   - Hiện ở danh sách đơn (cạnh trạng thái), ngăn xem nhanh, và chi tiết đơn. Ở chi tiết thêm một câu: quá hạn đơn sẽ tự động hủy và cửa hàng bị ghi nhận vi phạm, kèm thời điểm cụ thể theo giờ Việt Nam.
   - Tránh lệch hydrate: phần phụ thuộc giờ hiện tại không được khác nhau giữa server và client.
2. **Bộ lọc** "Hạn giao trước" → "Hạn xử lý trước", `aria-label` tương ứng (`SellerOrdersClient.tsx:1514`).
3. **Tự cập nhật** danh sách và chi tiết đơn: tải lại im lặng mỗi 60 giây và khi quay lại tab, chỉ khi tab đang hiện; dùng `loadOrders({silent:true})` và `reloadDetail({silent:true})` có sẵn. Bỏ qua lượt khi đang tải/thao tác, đang mở hộp thoại hoặc biểu mẫu hủy, hoặc đang chọn đơn hàng loạt. Chi tiết: chỉ khi đơn chưa kết thúc. Không phá vòng 3 giây lúc chờ tạo vận đơn, không gọi trùng. Tải im lặng lỗi thì giữ dữ liệu cũ.
4. **Sự cố kiện hàng** (`exception_kind`, hợp đồng 3): thẻ Vận chuyển ở chi tiết đơn hiện chữ hợp đồng bằng tông cảnh báo thay cho "giao thất bại".
5. **Vi phạm** `ORDER_SHIP_TIMEOUT`: thêm nhãn cạnh `ORDER_CONFIRM_TIMEOUT` (`sellerKycHelpers.ts:201`), chữ theo hợp đồng 2.

Không sửa `features/account/*` (luồng D đang sửa); cần gì ở đó thì ghi vào báo cáo.

Lệnh xanh trong `web/`: `npm run lint`, `npm run format:check`, `npm run test:unit`, `npm run check:data`, `NEXT_DIST_DIR=.next-vdE npm run build` (sau đó hoàn nguyên `tsconfig.json`, `next-env.d.ts` nếu bị đổi, xoá `.next-vdE`). Lỗi ở file của D thì ghi lại, đợi vài phút chạy lại, không sửa hộ.
