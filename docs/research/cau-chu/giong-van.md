# Giọng văn NexusMart

Bản nháp ngày 12/12/2026, **chờ chủ dự án duyệt**. Thuật ngữ vẫn theo `.agents/briefs/thuat-ngu-chuan/glossary.md`. File này chỉ thêm cách viết câu. Mỗi luật có một ví dụ **Đúng** và một ví dụ **Sai**, đều lấy từ app (file:dòng tính ở commit `2670ec54`).

## 1. Ai nói với ai

| Đọc giả | Gọi họ là | Chủ thể khi nói về việc đã xảy ra |
|---|---|---|
| Người mua | **bạn** | Tên cửa hàng hoặc "cửa hàng". Không dùng "chúng tôi", vì không rõ đó là cửa hàng hay NexusMart |
| Người bán | Không dùng đại từ. Câu chỉ dẫn viết dạng mệnh lệnh ("Vui lòng chuẩn bị hàng") | **cửa hàng**. Người mua gọi là **khách hàng** |
| Quản trị viên | Không dùng đại từ | Gọi đúng tên vai trò: người bán, cửa hàng, khách hàng |

- **Đúng:** "Đơn hàng đang giữ chỗ sản phẩm, chờ bạn hoàn tất thanh toán." (`web/src/features/account/orderMeta.ts:47`)
- **Sai:** "…chúng tôi đã gửi liên kết đặt lại mật khẩu…" (`web/src/features/account/AuthForms.tsx:1166`). Sửa: "…hệ thống đã gửi liên kết…"
- **Đúng (người bán):** "Cửa hàng có đơn hàng mới %s (%s, tổng thanh toán %s). Vui lòng chuẩn bị hàng." (`services/notification/internal/service/notification.go:1626`)
- **Sai (người bán):** "Kiện hàng trả của đơn %s đã về kho của bạn." (`notification.go:2995`), ngay sau dòng 2991 viết "kho cửa hàng".
- **Sai (người mua thấy ngôi thứ ba):** "Khách hàng đã cập nhật địa chỉ nhận hàng (…)" hiện trên trang đơn của chính người mua (`orderMeta.ts:580`). Sửa: "Bạn đã cập nhật địa chỉ nhận hàng (…)."

Khách mua ở website của cửa hàng, nên thư và thông báo gửi người mua **nhắc tên cửa hàng, không nhắc tên nền tảng**. Thư về tài khoản (OTP, đổi mật khẩu) mới là việc của NexusMart. Phần này còn chờ chủ dự án chốt (câu hỏi 1 trong `de-xuat.md`).
- **Sai:** "Cảm ơn bạn đã đăng ký tài khoản tại NexusMart." gửi cho khách vừa đăng ký ở Xưởng Dệt Bạch Đằng (`services/notification/internal/mailer/mailer.go:134`). "Cảm ơn bạn đã mua sắm tại NexusMart." (`notification.go:1915`, `orderMeta.ts:73`).

## 2. Giọng

Trang trọng, trung tính, ngắn. Mỗi câu một ý. Không cảm thán, không xin lỗi, không "Bạn vui lòng", không "nhé/ạ". Lời đề nghị dùng "Vui lòng…", không dùng "Hãy…".
- **Đúng:** "Mất kết nối mạng. Vui lòng kiểm tra và thử lại." (`web/src/lib/api.ts:64`)
- **Sai:** "Xin lỗi, Trợ lý AI hiện đang bận… Bạn vui lòng thử tìm trực tiếp…" (`services/assistant/internal/service/chat.go:32`)

Văn giới thiệu nền tảng nói việc cụ thể (cái gì, ở đâu, bao lâu). Không viết cặp câu khẩu hiệu "X. Không cần Y.", không dùng chữ nội bộ.
- **Đúng:** "Chọn Thêm sản phẩm hoặc Nhập tệp CSV để đăng bán sản phẩm đầu tiên." (`web/src/features/seller/SellerProductsClient.tsx:1002`)
- **Sai:** "Tùy chỉnh giao diện. Không cần lập trình." (`web/src/features/platform/PlatformHome.tsx:742`). "…trừ suất tức thời khi đặt hàng" (`:971`).

Câu trả lời của Trợ lý AI ở mức "Trang trọng" (mặc định) cũng theo các luật trên. Mức "Thân thiện" do cửa hàng chọn thì được dùng "ạ", "nhé" ở cuối câu, tối đa một lần mỗi câu trả lời. Đây là ngoại lệ, **chờ chủ dự án duyệt** (câu hỏi 5 trong `de-xuat.md`).

## 3. Nút

Động từ + đối tượng, tối đa 4 chữ, viết hoa chữ đầu. Không kèm phím tắt, không chữ tiếng Anh.
- **Đúng:** "Tạo vận đơn" (`web/src/features/seller/sellerApiTypes.ts:739`)
- **Sai:** "In nhãn (Ctrl+P)" (`web/src/features/seller/SellerOrderDetailClient.tsx:446`), "Chat với cửa hàng" (`web/src/features/site/SitePdpView.tsx:1662`). Sửa: "In vận đơn", "Nhắn tin cho cửa hàng".

## 4. Câu báo lỗi

Gồm hai phần: **(1) chuyện gì đã xảy ra, đúng nguyên nhân thật mà service trả về; (2) người dùng làm gì tiếp.** Không đổ lỗi cho người dùng. Không lộ mã hay chữ kỹ thuật. Không thay một lỗi cụ thể bằng câu chung.
- **Đúng:** "Đơn hàng có sản phẩm Flash Sale không hỗ trợ COD. Vui lòng chọn chuyển khoản VietQR hoặc ví ZaloPay." (`web/src/lib/server/error-map.ts:615`)
- **Sai (nói sai nguyên nhân):** khi dính 429, trang quản trị hiện tiêu đề "Không thể xác minh phiên quản trị" (`web/src/app/(admin)/layout.tsx:39`). Khi gửi mã OTP đổi email quá số lần, người dùng lại nhận câu về "OTP tài khoản ngân hàng" (`error-map.ts:483-488`).
- **Sai (che lỗi, thiếu việc cần làm):** "Yêu cầu xung đột với trạng thái hiện tại." (`error-map.ts:1119`)
- **Sai (lộ chữ kỹ thuật):** "URL ảnh trỏ tới địa chỉ nội bộ/IP không được phép (chống SSRF)." (`web/src/features/site/safeImageUrl.ts:128`). Sửa: "Đường dẫn ảnh không hợp lệ. Vui lòng tải ảnh lên hoặc dùng liên kết công khai."

## 5. Trạng thái trống

Một tiêu đề "Chưa có …", một câu nói cái gì sẽ hiện ở đây hoặc cách bắt đầu, và tối đa một nút.
- **Đúng:** "Cửa hàng chưa có sản phẩm nào" + "Chọn Thêm sản phẩm hoặc Nhập tệp CSV để đăng bán sản phẩm đầu tiên." (`SellerProductsClient.tsx:1001-1002`)
- **Sai:** "Các yêu cầu chuyển tiếp từ Trợ lý AI sẽ hiển thị tại đây để nhân viên CSKH tiếp nhận." (`web/src/features/admin/AdminSupportTicketsClient.tsx:483`), dùng chữ viết tắt "CSKH".

## 6. Hộp xác nhận

Tiêu đề là "Động từ + đối tượng?". Thân hộp thoại nói hậu quả, kể cả khi không hoàn tác được. Nút chính lặp lại động từ ("Xóa"), nút phụ là "Hủy". Không viết "Bạn có chắc…".
- **Đúng:** "Xóa trang "…"?" + "Trang nội dung và toàn bộ khối bên trong sẽ bị xóa vĩnh viễn khỏi website." (`web/src/features/seller/site/pages/SellerSitePagesListClient.tsx:587-589`)
- **Sai:** "Bạn có chắc muốn xóa sản phẩm "…"?" (`SellerProductsClient.tsx:2565`). Sửa: "Xóa sản phẩm "…"?"

## 7. Thông báo nhanh (toast)

Viết "Đã + động từ + đối tượng." Không thêm lời khen, không dùng chữ tiếng Anh.
- **Đúng:** "Đã sao chép mã ${code}." (`web/src/app/(site)/s/[host]/vouchers/VoucherClient.tsx:123`)
- **Sai:** "Đã lưu ghi chú và tag khách hàng." (`web/src/features/seller/customers/SellerCustomerDetailClient.tsx:230`). Sửa: "…và nhãn khách hàng."

## 8. Số, tiền, ngày giờ, mã

- **Tiền:** viết `199.000₫`: dấu chấm ngăn hàng nghìn, `₫` viết liền sau số, ở web cũng như email (`web/src/lib/format.ts:23-31`, `notification.go:3767`). Không viết `450k₫` (`format.ts:128`), không viết `VNĐ`. Nhãn ô nhập ghi đơn vị là `(₫)`.
- **Ngày giờ:** viết `14:35, 12/12/2026` (`formatDateTimeVi`, `format.ts:325`). Email hiện đang ngược thứ tự và thêm múi giờ: `12/12/2026 14:35 (GMT+7)` (`notification.go:3776`, `mailer.go:310`). Đề xuất dùng một kiểu cho cả hai. Hạn chót ghi rõ ngày và giờ, không viết "trong 24h".
- **Viết tắt:** không viết tắt trên nhãn: "Hạn sử dụng", không "HSD" (`web/src/app/(seller)/seller/chat/SellerChatClient.tsx:1911`). Tên phường viết đủ ("Phường Bến Nghé", không "P. Bến Nghé", `PlatformHome.tsx:61-64`).
- **Mã đơn:** lần đầu viết "đơn hàng NM-20261212-B2CA4F0A", các lần sau viết "đơn" + mã.
- **Chữ hoa:** viết hoa chữ đầu câu. Muốn chữ in hoa thì dùng CSS, không gõ cứng "34 TỈNH THÀNH" (`web/src/features/platform/PlatformGlobe.tsx:135`).

## 9. Email và thông báo

- **Một sự việc, một thư.** Đặt hàng COD hiện gửi 2 thư cùng giây ("Đã đặt đơn hàng…" và "Xác nhận đơn hàng…", `notification.go:1543,1603`). Shopify chỉ gửi một thư "Đã xác nhận đơn hàng #…" (`shopify-tan-mat.md`).
- **Tiêu đề thư** nêu sự việc và mã đơn, tối đa khoảng 60 ký tự. Không bắt đầu bằng chữ "Lý do:" khi đó không phải lý do (thực tế đã gặp: "Lý do: Đã tạo phiếu vận đơn trả hàng").
- **Mỗi thư có một liên kết hành động** tới đúng nơi xử lý (đơn của khách trên website cửa hàng; đơn trong Kênh Người Bán). Email gửi người bán hiện không có liên kết nào.
- **Thư hoàn tiền** nêu số tiền và lúc tiền về. Chỉ viết "Đã hoàn tiền" khi tiền đã chuyển xong; trước đó viết "Đang hoàn tiền".
