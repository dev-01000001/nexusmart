# Chính sách vận chuyển và địa chỉ

## Đơn vị vận chuyển tích hợp (GHN và GHTK)

NexusMart hợp tác với hai đơn vị vận chuyển tiêu chuẩn:

- **GHN (Giao Hàng Nhanh)**: đơn vị vận chuyển chính hỗ trợ tính phí, tạo vận đơn tự động, thu hộ COD và cập nhật trạng thái hành trình theo thời gian thực.
- **GHTK (Giao Hàng Tiết Kiệm)**: đơn vị vận chuyển thứ hai mang lại thêm lựa chọn chi phí và thời gian giao hàng phù hợp cho từng khu vực.

Các cửa hàng cần bật ít nhất một đơn vị vận chuyển và khai báo địa chỉ kho lấy hàng hợp lệ. Trạng thái vận đơn được chuẩn hóa thành các mốc: đang lấy hàng, đang giao hàng, đã giao hàng, giao thất bại, đang hoàn về kho và đã hoàn về kho.

## Sổ địa chỉ 2 cấp 34 tỉnh thành và chuyển đổi địa chỉ cũ

Sổ địa chỉ trên NexusMart tuân thủ danh mục hành chính **2 cấp gồm 34 tỉnh thành và phường/xã** mới nhất. Khi thêm địa chỉ nhận hàng hoặc địa chỉ kho, người dùng chỉ cần chọn tỉnh/thành phố, chọn phường/xã, nhập số nhà/tên đường và thông tin người nhận.

Đối với người dùng quen nhập **địa chỉ kiểu cũ (có quận/huyện)**, hệ thống tích hợp **bảng chuyển đổi địa chỉ cũ sang mới** để tự động gợi ý đơn vị hành chính tương ứng. Hệ thống đồng thời lưu cả mã địa chỉ mới và mã chuyển đổi của từng đơn vị vận chuyển để bảo đảm tạo vận đơn chính xác ngay cả khi đối tác chưa đồng bộ hoàn toàn danh mục mới.

## Tính phí vận chuyển và chính sách miễn phí vận chuyển

Tại bước thanh toán, hệ thống tự động tính phí vận chuyển riêng cho từng cửa hàng qua các đơn vị vận chuyển đang hoạt động dựa trên:

- Tuyến giao hàng (từ địa chỉ kho cửa hàng đến địa chỉ nhận của bạn).
- Tổng cân nặng và kích thước ước tính của các sản phẩm trong đơn.
- Gói dịch vụ giao hàng tiêu chuẩn mà người mua lựa chọn.

Nếu một đơn vị vận chuyển tạm thời gián đoạn, hệ thống sẽ tự động bỏ qua đơn vị đó; trường hợp toàn bộ đơn vị gặp sự cố, nền tảng áp dụng mức phí vận chuyển tiêu chuẩn tạm tính theo khu vực và khối lượng. Bạn có thể giảm hoặc miễn phí vận chuyển bằng **mã miễn phí vận chuyển của nền tảng** hoặc hưởng **chính sách miễn phí vận chuyển theo giá trị đơn tối thiểu** của từng cửa hàng.

## Sửa địa chỉ nhận hàng sau khi đặt hàng

Bạn được phép **sửa địa chỉ nhận hàng hoặc số điện thoại người nhận khi đơn hàng chưa chuyển sang trạng thái đang giao hàng** (chưa bàn giao cho đơn vị vận chuyển lấy hàng). Khi thay đổi địa chỉ:

- Hệ thống tự động tính lại phí vận chuyển theo tuyến mới. Nếu phí mới cao hơn, người mua cần xác nhận phần chênh lệch hoặc giữ nguyên địa chỉ cũ.
- Nếu đơn hàng đã có vận đơn, hệ thống sẽ cập nhật địa chỉ sang đơn vị vận chuyển (hoặc hủy vận đơn cũ và tạo vận đơn mới nếu đơn vị vận chuyển không hỗ trợ cập nhật trực tiếp).

Khi đơn hàng đã ở trạng thái đang giao hàng, hệ thống không hỗ trợ sửa địa chỉ trực tiếp; bạn cần liên hệ đơn vị vận chuyển theo mã vận đơn để được hỗ trợ.

## Xử lý giao hàng thất bại và hoàn về kho

Khi giao hàng không thành công, hệ thống gửi thông báo ngay cho cả bạn và cửa hàng để hẹn lịch giao lại. Nếu vượt quá số lần giao lại tối đa theo quy định của đơn vị vận chuyển, kiện hàng sẽ được **hoàn về kho cửa hàng**.

Khi hàng hoàn về kho thành công, tồn kho SKU được cộng lại tự động. Với đơn hàng đã thanh toán trực tuyến, hệ thống khởi tạo quy trình hoàn tiền cho bạn. Với đơn hàng COD bị từ chối nhận không có lý do hợp lệ, hệ thống ghi nhận lịch sử từ chối nhận hàng vào tài khoản.
