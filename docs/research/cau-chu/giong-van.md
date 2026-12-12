# Giọng văn NexusMart

Bản nháp ngày 12/12/2026, **chờ chủ dự án duyệt**. Thuật ngữ, cách viết hoa và chính tả vẫn theo `.agents/briefs/thuat-ngu-chuan/glossary.md`. File này chỉ thêm cách viết câu. Mỗi luật có đúng một ví dụ **Đúng** và một ví dụ **Sai**, đều lấy từ app (file:dòng tính ở commit `2670ec54`). Các trường hợp sai khác nằm ở `de-xuat.md`.

## 1. Ai nói với ai

| Người đọc | Gọi họ là | Chủ thể khi nói về việc đã xảy ra |
|---|---|---|
| Người mua | **bạn** | Tên cửa hàng hoặc "cửa hàng". Không dùng "chúng tôi" vì không rõ là cửa hàng hay NexusMart |
| Người bán | Không dùng đại từ; chỉ dẫn viết dạng mệnh lệnh ("Vui lòng chuẩn bị hàng") | **cửa hàng**; người mua là **khách hàng** |
| Quản trị viên | Không dùng đại từ | Tên vai trò: người bán, cửa hàng, khách hàng |

**1a. Người mua là "bạn", không có "chúng tôi".**
- Đúng: "Đơn hàng đang giữ chỗ sản phẩm, chờ bạn hoàn tất thanh toán." (`web/src/features/account/orderMeta.ts:47`)
- Sai: "…chúng tôi đã gửi liên kết đặt lại mật khẩu…" (`web/src/features/account/AuthForms.tsx:1166`). Sửa: "…hệ thống đã gửi…"

**1b. Với người bán, chủ thể là "cửa hàng", không dùng "bạn"/"của bạn".**
- Đúng: "Cửa hàng có đơn hàng mới %s (%s, tổng thanh toán %s). Vui lòng chuẩn bị hàng." (`services/notification/internal/service/notification.go:1626`)
- Sai: "Kiện hàng trả của đơn %s đã về kho của bạn." (`notification.go:2995`). Sửa: "…đã về kho cửa hàng."

**1c. Người mua mua ở website cửa hàng, nên chữ gửi người mua nhắc tên cửa hàng.** Thư về tài khoản (OTP, đổi mật khẩu) mới nhắc NexusMart. Phần thư còn chờ chốt (câu hỏi 1 trong `de-xuat.md`).
- Đúng: "Các đơn hàng đặt tại ${brandName} sẽ xuất hiện tại đây…" (`web/src/features/account/OrdersClientView.tsx:209`)
- Sai: "Cảm ơn bạn đã đăng ký tài khoản tại NexusMart." gửi cho người vừa đăng ký ở Xưởng Dệt Bạch Đằng (`services/notification/internal/mailer/mailer.go:134`)

## 2. Giọng

**2a. Trang trọng, trung tính, ngắn, mỗi câu một ý.** Không cảm thán, không xin lỗi, không "Bạn vui lòng", không "nhé/ạ". Lời đề nghị bắt đầu bằng "Vui lòng…".
- Đúng: "Mất kết nối mạng. Vui lòng kiểm tra và thử lại." (`web/src/lib/api.ts:64`)
- Sai: "Xin lỗi, Trợ lý AI hiện đang bận… Bạn vui lòng thử tìm trực tiếp…" (`services/assistant/internal/service/chat.go:32`)

**2b. Văn giới thiệu nền tảng nói việc cụ thể** (cái gì, ở đâu, khi nào). Không viết cặp câu khẩu hiệu "X. Không cần Y.", không dùng chữ nội bộ.
- Đúng: "Khách hàng thấy phí vận chuyển ngay khi nhập địa chỉ." (`web/src/features/platform/PlatformHome.tsx:524`)
- Sai: "Tùy chỉnh giao diện. Không cần lập trình." (`PlatformHome.tsx:742`)

Trợ lý AI: mức "Trang trọng" (mặc định) theo luật 2a. Mức "Thân thiện" do cửa hàng chọn được dùng "ạ" hoặc "nhé" ở cuối câu, tối đa một lần mỗi câu trả lời. Đây là ngoại lệ, **chờ duyệt** (câu hỏi 5).

## 3. Nút

**Động từ + đối tượng, tối đa 4 chữ, không có chữ tiếng Anh, không kèm phím tắt.**
- Đúng: "Tạo vận đơn" (`web/src/features/seller/sellerApiTypes.ts:739`)
- Sai: "Chat với cửa hàng" (`web/src/features/site/SitePdpView.tsx:1662`). Sửa: "Nhắn tin cho cửa hàng"

## 4. Câu báo lỗi

**Mỗi câu nói (1) chuyện gì đã xảy ra, đúng nguyên nhân thật mà service trả về; (2) người dùng làm gì tiếp.** Không đổ lỗi cho người dùng, không đưa mã hay chữ kỹ thuật, không thay lỗi cụ thể bằng câu chung.
- Đúng: "Đơn hàng có sản phẩm Flash Sale không hỗ trợ COD. Vui lòng chọn chuyển khoản VietQR hoặc ví ZaloPay." (`web/src/lib/server/error-map.ts:615`)
- Sai: người dùng gửi mã OTP đổi email quá số lần lại nhận câu "Bạn đã gửi yêu cầu OTP tài khoản ngân hàng quá số lần cho phép…" (`error-map.ts:483-488`)

## 5. Trạng thái trống

**Tiêu đề "Chưa có …", một câu nói cái gì sẽ hiện ở đây hoặc cách bắt đầu, tối đa một nút.**
- Đúng: "Cửa hàng chưa có sản phẩm nào" / "Chọn Thêm sản phẩm hoặc Nhập tệp CSV để đăng bán sản phẩm đầu tiên." (`web/src/features/seller/SellerProductsClient.tsx:1001-1002`)
- Sai: "Các yêu cầu chuyển tiếp từ Trợ lý AI sẽ hiển thị tại đây để nhân viên CSKH tiếp nhận." (`web/src/features/admin/AdminSupportTicketsClient.tsx:483`): viết tắt "CSKH", không có cách bắt đầu.

## 6. Hộp xác nhận

**Tiêu đề "Động từ + đối tượng?". Thân nói hậu quả, kể cả khi không hoàn tác được. Nút chính lặp lại động từ ("Xóa"), nút phụ "Hủy".** Không viết "Bạn có chắc…".
- Đúng: "Xóa trang "…"?" / "Trang nội dung và toàn bộ khối bên trong sẽ bị xóa vĩnh viễn khỏi website." (`web/src/features/seller/site/pages/SellerSitePagesListClient.tsx:587-589`)
- Sai: "Bạn có chắc muốn xóa sản phẩm "…"?" (`SellerProductsClient.tsx:2565`). Sửa: "Xóa sản phẩm "…"?"

## 7. Thông báo nhanh (toast)

**"Đã + động từ + đối tượng."**
- Đúng: "Đã sao chép mã ${code}." (`web/src/app/(site)/s/[host]/vouchers/VoucherClient.tsx:123`)
- Sai: "Đã lưu ghi chú và tag khách hàng." (`web/src/features/seller/customers/SellerCustomerDetailClient.tsx:230`). Sửa: "…và nhãn khách hàng."

## 8. Số, tiền, ngày giờ

**8a. Tiền viết `199.000₫`** (dấu chấm ngăn nghìn, `₫` liền sau số) ở cả web và email. Nhãn ô nhập ghi `(₫)`. Không viết `k₫`, không viết `VNĐ`.
- Đúng: `formatVnd(299000)` → "299.000₫" (`web/src/lib/format.ts:23-31`)
- Sai: "450k₫" (`format.ts:128`)

**8b. Ngày giờ viết `14:35, 12/12/2026` ở cả web và email.**
- Đúng: `formatDateTimeVi` (`format.ts:325`)
- Sai: email viết "17/12/2026 21:34 (GMT+7)" (`notification.go:3776`)

**8c. Không viết tắt trên nhãn.**
- Đúng: "Hạn sử dụng: …" (`web/src/features/account/AccountClientView.tsx:2317`)
- Sai: "HSD: …" (`web/src/app/(seller)/seller/chat/SellerChatClient.tsx:1911`)

## 9. Email và thông báo

**9a. Một sự việc, một thư.**
- Đúng: hủy đơn gửi mỗi bên 1 thư: "Hủy đơn hàng X" cho người mua, "Đơn hàng X đã hủy" cho người bán (`notification.go:1724`, đã chạy thật ngày 12/12)
- Sai: đặt COD, người mua nhận cùng giây 2 thư: "Đã đặt đơn hàng X…" và "Xác nhận đơn hàng X" (`notification.go:1543` và `:1603`)

**9b. Mỗi thư có một liên kết tuyệt đối tới đúng chỗ xử lý.**
- Đúng: thư người mua có "Xem chi tiết đơn hàng: http://bach-dang…/orders/<id>" (`services/notification/internal/service/sitelink.go:175`, `resolveOrderURL`)
- Sai: thư "Đơn hàng mới X" gửi người bán không có liên kết nào (`notification.go:1626`)

**9c. "Lý do:" chỉ dùng khi có lý do thật.**
- Đúng: "Lý do: Không còn nhu cầu mua" trong thư hủy đơn (`notification.go:1740`)
- Sai: "Lý do: Đã tạo phiếu vận đơn trả hàng." trong thư trả hàng (`notification.go:3246`, chuỗi lấy từ `services/order/internal/store/postgres_returns.go:677`)
