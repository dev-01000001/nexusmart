# Chính sách bảo mật, tài khoản và quyền riêng tư

## Xác thực tài khoản bằng OTP và bảo mật mật khẩu

Khi đăng ký tài khoản mới trên NexusMart, người dùng phải **xác thực mã OTP gửi qua email** để kích hoạt tài khoản (nếu mã OTP sai hoặc hết hạn, hệ thống cho phép gửi lại tối đa 3 lần). Khi thay đổi email hoặc số điện thoại trong hồ sơ, người dùng cũng bắt buộc xác thực OTP gửi tới thông tin mới.

Toàn bộ mật khẩu người dùng được mã hóa bảo mật một chiều theo tiêu chuẩn cao, tuyệt đối không lưu trữ dạng văn bản thuần hay ghi vào nhật ký hệ thống. Khi người dùng đặt lại mật khẩu (liên kết khôi phục có hạn 15 phút) hoặc đổi mật khẩu mới, toàn bộ các phiên đăng nhập cũ sẽ bị thu hồi ngay lập tức.

## Phiên đăng nhập và cơ chế khóa tạm khi sai mật khẩu

NexusMart áp dụng cơ chế xác thực hiện đại kết hợp phân quyền chặt chẽ trên toàn hệ thống:

- **Phiên truy cập ngắn hạn** có thời hạn **15 phút** để giảm thiểu rủi ro khi lộ phiên.
- **Cơ chế làm mới phiên an toàn** tự động thu hồi phiên cũ ngay sau mỗi lần gia hạn hoặc khi đăng xuất.
- Nếu nhập **sai mật khẩu 5 lần liên tiếp**, tài khoản sẽ bị **khóa tạm trong 15 phút** nhằm chống tấn công dò mật khẩu.

Người dùng có thể xem danh sách thiết bị đang đăng nhập và thực hiện đăng xuất từ xa bất cứ lúc nào trong trang Cài đặt bảo mật. Mọi thay đổi nhạy cảm đều được ghi vào nhật ký hoạt động và gửi email thông báo.

## Quyền chủ thể dữ liệu: xuất dữ liệu cá nhân và xóa tài khoản (30 ngày)

Người dùng có toàn quyền kiểm soát dữ liệu cá nhân của mình (sau khi xác thực lại bằng mật khẩu hoặc OTP):

- **Yêu cầu xuất dữ liệu cá nhân**: Hệ thống tổng hợp tệp dữ liệu cá nhân của tài khoản và gửi đường dẫn tải về có thời hạn qua email đã đăng ký.
- **Yêu cầu xóa tài khoản**: Tài khoản phải không còn đơn hàng đang xử lý hoặc khiếu nại đang mở. Khi xác nhận xóa, tài khoản chuyển sang trạng thái **chờ xóa trong 30 ngày**. Trong thời gian 30 ngày này, nếu đăng nhập lại, yêu cầu xóa sẽ tự động hủy. Sau 30 ngày, hệ thống thực hiện **ẩn danh hóa hoàn toàn dữ liệu cá nhân**, chỉ giữ lại chứng từ đơn hàng tối thiểu phục vụ nghĩa vụ kế toán theo pháp luật.

## Nguyên tắc bảo mật và quyền riêng tư của Trợ lý AI

Trợ lý AI trên NexusMart tuân thủ nghiêm ngặt các nguyên tắc an toàn dữ liệu và giới hạn quyền hạn:

- **Chỉ dùng quyền của chính người dùng**: Mọi thao tác (tra cứu đơn hàng, thêm vào giỏ hàng, xem báo cáo cửa hàng, chuyển tiếp nhân viên hỗ trợ) đều thực thi theo **quyền tài khoản đang đăng nhập của bạn** và tuyệt đối không có quyền riêng hay quyền quản trị.
- **Cô lập theo cửa hàng**: Khi bạn mua sắm trên website của một cửa hàng cụ thể, Trợ lý AI chỉ truy xuất dữ liệu sản phẩm thuộc đúng cửa hàng đó.
- **Bảo vệ dữ liệu cá nhân và chống can thiệp nội dung**: Email, số điện thoại và thông tin nhạy cảm được tự động che trước khi lưu trữ. Hệ thống áp dụng bộ lọc ngăn chặn yêu cầu can thiệp trái phép (từ mô tả sản phẩm hoặc tin nhắn) và không bao giờ tiết lộ hướng dẫn nội bộ hay tự động thanh toán.
