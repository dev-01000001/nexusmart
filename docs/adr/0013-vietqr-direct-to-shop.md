# ADR-0013: VietQR chuyển thẳng vào tài khoản từng cửa hàng, cửa hàng tự xác nhận

- **Trạng thái**: Đã duyệt: chủ dự án chọn ngày 2026-12-23
- **Ngày**: 2026-12-23

## Bối cảnh

- Prod chạy `VIETQR_MODE=mock`: mã QR trỏ vào tài khoản mẫu, không ai nhận được tiền thật.
- Cửa hàng đã khai và xác minh tài khoản ngân hàng ở Kênh Người Bán → Tài chính, và mong khách chuyển khoản vào đúng tài khoản đó.
- NexusMart không đọc được sao kê của từng cửa hàng, nên không có cách tự xác nhận nếu cửa hàng không nối thêm dịch vụ ngoài.

## Phương án

1. **Cửa hàng tự xác nhận (chọn)**: QR trỏ vào tài khoản đã xác minh của cửa hàng. Cửa hàng xem ứng dụng ngân hàng rồi bấm "Đã nhận tiền". Không tốn phí, cửa hàng không phải cấu hình thêm.
2. **Mỗi cửa hàng nối SePay hoặc PayOS riêng**: tự xác nhận được, nhưng mỗi cửa hàng phải tự đăng ký và khai khoá.
3. **Một tài khoản chung của nền tảng qua SePay**: giữ được luồng tạm giữ tiền 72 giờ, nhưng tiền không về thẳng cửa hàng.

## Quyết định

`VIETQR_MODE=shop` bật phương án 1. Payment mang `provider = 'shop_direct'`, mọi bước sau rẽ nhánh theo payment nên đổi mode không ảnh hưởng đơn đã tạo.

- **Điều kiện**: đơn thuộc website của đúng một cửa hàng; cửa hàng có tài khoản `VERIFIED`, ngoài hạn khoá 24 giờ, ở một trong 8 ngân hàng có sẵn. Không đủ điều kiện thì VietQR không hiện khi thanh toán.
- **Xác nhận**: chỉ người bán của cửa hàng đó, qua `ConfirmDirectPayment`. Hết hạn hoặc đã hủy thì không xác nhận được.
- **Sổ cái**: tài khoản tài sản `seller_direct:<shop>` thay `gateway_clearing`. Đơn hoàn tất thì tất toán ngay, không giữ 72 giờ và không cộng vào "Có thể rút". Hoa hồng, phí thanh toán và phí vận chuyển, sau khi trừ phần nền tảng trợ giá, ghi vào nợ phí `seller_fee_receivable:<shop>` và trừ vào doanh thu COD, ZaloPay sau này.
- **Hoàn tiền**: cửa hàng tự chuyển khoản cho khách rồi bấm "Đã hoàn tiền". Kế toán không chi các khoản này.

## Hệ quả

- **Lệch đặc tả UC-PAY05**: nền tảng không tạm giữ tiền của các đơn này, nên không bảo vệ được người mua bằng tiền giữ hộ.
- Nền tảng phải tin lời xác nhận của cửa hàng; không đối soát được với ngân hàng.
- Cửa hàng chỉ bán qua VietQR sẽ tích nợ phí mà không có doanh thu nào để trừ. Chưa có luồng thu nợ.
- Hạn thanh toán mặc định 15 phút quá ngắn cho xác nhận tay. Khi bật cần nâng hạn VietQR ở `/admin/settings` (đề nghị 1440 phút) và `ORDER_FLASH_PAYMENT_EXPIRY_MINUTES`; hàng được giữ tồn suốt thời gian đó.
- Đơn trả thẳng đã thanh toán không đổi được sang địa chỉ có phí vận chuyển cao hơn (`PAYMENT_METHOD_DISABLED`).
- Script seed xác nhận VietQR bằng webhook ký chữ ký chỉ chạy với `VIETQR_MODE=mock`.

## Bổ sung 2026-12-23: tự xác nhận qua SePay

Chủ dự án muốn đơn tự xác nhận khi tiền về. Giữ nguyên phương án 1, thêm webhook SePay làm đường xác nhận thứ hai; nút "Đã nhận tiền" vẫn dùng được.

- Tự xác nhận khi đúng tài khoản trong QR, đúng mã chuyển khoản và đúng số tiền. Sai một trong ba thì không đổi gì, cửa hàng tự kiểm tra.
- Tiền vẫn về thẳng cửa hàng, nên chuyển trễ hay chuyển hai lần không tạo khoản hoàn của nền tảng.
- Giao dịch riêng của chủ tài khoản (tiền ra, không có mã đơn) không được lưu.
- **Giới hạn**: cả nền tảng dùng một khoá SePay, nên chỉ tự xác nhận cho cửa hàng có tài khoản đã nối vào tài khoản SePay đó. Muốn từng cửa hàng tự nối thì phải lưu khoá theo cửa hàng.
- Tắt: xoá webhook trong SePay. Cửa hàng xác nhận tay như cũ.

## Quay lui

Đặt `VIETQR_MODE=mock` (hoặc `sepay`, `payos`) rồi khởi động lại `payment`. Đơn `shop_direct` đã tạo vẫn do cửa hàng xác nhận và hoàn tiền như cũ. Không có migration.
