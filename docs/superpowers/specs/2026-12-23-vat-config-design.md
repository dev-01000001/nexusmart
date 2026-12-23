# Cấu hình thuế GTGT ở trang quản trị

Chủ dự án duyệt ngày 23/12/2026 (phương án A).

**Mục tiêu:** quản trị viên đặt mức thuế GTGT chung toàn sàn. Trang thanh toán, chi tiết đơn và hóa đơn PDF cho biết phần thuế đã nằm trong tổng thanh toán.

## Phương án

| | Cách tính | Đánh đổi |
|---|---|---|
| **A (chọn)** | Giá đã gồm VAT, tách phần thuế để hiển thị, một mức chung | Tổng tiền, VietQR, COD, hoàn tiền, đối soát giữ nguyên |
| B | Như A, mỗi danh mục một mức | Phải chia giảm giá và phí vận chuyển theo từng món |
| C | Cộng VAT vào tổng tiền | Sửa thanh toán, sổ cái, hoàn tiền; khách trả hơn giá niêm yết |

## Quyết định

- Lịch thuế nằm ở `order_db`, chỉ thêm dòng. Mức đang áp dụng: `effective_from <= now`, sắp `effective_from DESC, seq DESC`. Chưa có dòng nào thì là 0%.
- Mức hợp lệ: 0–2000 bps (0%–20%). Admin nhập theo phần trăm.
- Đơn hàng chụp `vat_bps` lúc đặt; đơn đã có trước tính năng này là 0. Không lưu số tiền thuế, vì tổng tiền còn đổi khi đổi địa chỉ COD.
- `vat_vnd = (total*bps + (10000+bps)/2) / (10000+bps)`, chia nguyên (làm tròn nửa lên). 540.000₫ ở 8% ra 40.000₫.
- Dòng hiển thị: `Đã gồm thuế GTGT (8%)`, ngay dưới "Tổng thanh toán". Ẩn khi mức thuế hoặc số thuế bằng 0.
- Quyền dùng lại `fees.payment.read` / `fees.payment.write`.
- Không tính được mức thuế (lỗi DB) lúc đặt hàng thì báo lỗi, không coi là 0. Trang thanh toán không đọc được mức thuế thì ẩn dòng, không chặn đặt hàng.

## Giới hạn

Thuế được tách từ toàn bộ tổng thanh toán, gồm cả phí vận chuyển. Đây là số để hiển thị, không phải số kê khai thuế.

Không làm: mã số thuế của cửa hàng, hóa đơn điện tử, khấu trừ hay nộp thuế thay người bán. Hóa đơn PDF giữ câu "không thay thế hóa đơn điện tử theo quy định về thuế".
