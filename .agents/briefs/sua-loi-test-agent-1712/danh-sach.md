# Danh sách lỗi từ đợt test_agent 17/12/2026 (NexusMart prod 1c1e8656, mã 32ca5883)

> **Trạng thái 22/12/2026:** đã sửa đủ 28 mục trên nhánh `fix/test-agent-1712`. 27 mục đã kiểm trên trình duyệt thật. M7 kiểm bằng test Go (`services/user/internal/site/validate_test.go`), vì môi trường thử không nối Cloudflare thật.

Nguồn:
- `_ledgers/2026-12-17-test-agent-nexusmart/loi-doc-ma.md`: 8 lỗi đọc mã, gồm 5 P2 và 3 P3.
- `_ledgers/2026-12-17-test-agent-nexusmart/loi-ux-tu-luot-chay.md` và `du-lieu/bao-cao-nexusmart-2055.json`: 68 mục UX từ 21 lượt chạy, 66/144 kịch bản xanh.
- Lượt chạy không tìm ra lỗi chức năng nào. Mọi ca đỏ hay mâu thuẫn đều do kịch bản sai.

Manager đã đối chiếu từng mục với mã ở 32ca5883. Mục «bỏ qua» có lý do ở cuối tệp.

## Lỗi đọc mã

| Mã | Lỗi | Mức | Swarm |
|---|---|---|---|
| M1 | Trần «Mức giảm tối thiểu» của Flash Sale: giao diện và BFF chặn ở 90%, backend `promotion.go:885` lại cho tới 99% | P2 | be-admin |
| M2 | `/help#bao-mat` không chọn thẻ «Bảo mật» mà nhảy về «Tất cả» vì trùng mã neo câu hỏi; `#thanh-toan-doi-soat` bị y hệt | P2 | site |
| M3 | `/track-order`: trình duyệt và BFF nhận số điện thoại từ 8 chữ số, backend đòi 10–11 số bắt đầu bằng 0, nên người dùng nhận nhầm câu «Không tìm thấy đơn hàng» | P2 | site |
| M4 | Ô kiểm tên miền phụ ở `/` báo «hợp lệ» cho tiền tố thương hiệu cấm và `xn--`; nhập `---` thì im lặng | P2 | site |
| M5 | Chọn ngày tạm nghỉ quá 90 ngày thì bị báo «phải nằm trong tương lai» | P2 | seller-b |
| M6 | Lý do từ chối hoàn tiền lớn đòi tối thiểu 3 ký tự ở `/admin/settings` nhưng 4 ký tự ở `/admin/reconciliation`; tối đa thì một màn cắt im ở 1000, màn kia báo lỗi khi quá 500 | P3 | be-admin |
| M7 | Tên miền riêng đuôi `.invalid` không bị chặn ở chế độ DNS thật: hệ thống gọi Cloudflare rồi trả 503 | P3 | be-admin |
| M8 | Nhãn lệch giữa các màn website cửa hàng: «Đánh giá cao» và «Đánh giá cao nhất»; «5★» và «5 ★»; «Lưu» và «Lưu mã» | P3 | site |

## Lỗi UI/UX từ lượt chạy

| Mã | Lỗi | Nơi gặp | Swarm |
|---|---|---|---|
| U1 | Thanh «… chưa lưu» (`SaveBar` `sticky top-2`) đè header cao 56px (`AppShell` `sticky top-0 h-14`) | 7 màn Kênh Người Bán, gặp 10 lần | seller-a |
| U2 | Thẻ chỉ số Tổng quan ghi khoảng ngày đang gõ, chưa áp dụng (`SellerOverviewClient.tsx:852,881`), trong khi số liệu là của kỳ cũ | /seller | seller-a |
| U3 | Biểu đồ khi số nhỏ: trục tung lặp mốc «0, 0, 0, 1, 1»; nhãn «1₫», «0₫» đè trục | /seller | seller-a |
| U4 | Tồn kho «-1» chỉ báo bằng thông báo thoáng qua, không có dòng lỗi cạnh ô; ô vẫn -1 mà lỗi đã tắt | /seller/products | seller-a |
| U5 | «Gợi ý mô tả AI» vẫn giữ dòng lỗi đỏ sau khi đã nhập đủ | /seller/products/new | seller-a |
| U6 | Bấm «Hủy» khi đã nhập thì rời trang ngay, không hỏi lại | /seller/products/new | seller-a |
| U7 | Hộp nhập CSV ghi «Chỉ hỗ trợ tạo mới sản phẩm.» trong khi có hai chế độ CREATE/UPSERT | /seller/products | seller-a |
| U8 | Bộ sưu tập tự động không cuộn tới lỗi «Điều kiện tự động»; chữ gợi ý «Tìm theo tên hoặc đường…» bị cắt | /seller/products/collections | seller-a |
| U9 | Thanh lỗi lộ đường dẫn kỹ thuật «[theme.accent_color]» (`siteEditorUtils.ts:1688`) | /seller/site | seller-a |
| U10 | «Tiêu đề trang» vẫn báo lỗi sau khi nhập đúng; chữ gợi ý ô tìm bị cắt | /seller/site/pages | seller-a |
| U11 | Xem trước khổ 390px không có nút menu (chưa kiểm mã: kiểm trước, sửa nếu là lỗi thật) | /seller/site/preview | seller-a |
| U12 | Hiện «Mã đơn vị: mock_express» (`SellerProfileClient.tsx:1291`); lỗi tắt vận chuyển hiện trong khối «Miễn phí vận chuyển», xa các công tắc | /seller/profile | seller-b |
| U13 | Ngăn kéo mã giảm giá và chương trình giảm giá: lỗi hiện ở đầu ngăn kéo, xa ô; «Hủy» khi đã nhập đóng ngay không hỏi; chữ gợi ý «Tên hiển thị (tùy chọn)» mất «₫»; thẻ lọc ghi «Đã tắt» còn cột ghi «Tạm dừng» | /seller/promotions | seller-b |
| U14 | Câu trả lời nhanh: chỉ có một lỗi chung, không báo cạnh ô «Tiêu đề ngắn»; bấm xoá là xoá ngay | /seller/chat | seller-b |
| U15 | Chữ gợi ý bị cắt: «mã vận đơ», «số điện tho» | /seller/orders, /seller/customers | seller-b |
| U16 | Header che tiêu đề khối «Hỏi thử» khi cuộn tới | Cấu hình Trợ lý AI | seller-b |
| U17 | Chữ bị cắt trên site: «Tên sản phẩm, danh mụ» và cột lọc dính cắt ô ở đáy màn; «Chọn tỉnh/thành p»; thẻ «Áo Thun Cotto» | danh mục, trang sản phẩm, /about | site |
| U18 | Khối «Mở cửa hàng» che câu hỏi cuối của FAQ và chữ thẻ «Kho Basic Sài Gòn» (kiểm trước) | / | site |
| U19 | Khung Trợ lý AI: tên cửa hàng ở đầu khung bị cắt mà không có chú thích; liên kết «Đăng nhập» chỉ 65×16 | website cửa hàng | site |
| U20 | Header dính che đích cuộn: tiêu đề câu hỏi ở `/help#…`, ô «Họ và tên» ở `/register` | host gốc | site |

## Bỏ qua (kèm lý do)

- Ô ngày «mm/dd/yyyy», «Choose File No file chosen», «Từ» hiện 12/11: đây là điều khiển gốc của trình duyệt theo ngôn ngữ máy chạy (Chrome en-US), không phải chữ của NexusMart.
- Địa chỉ không giữ bộ lọc, thẻ hay từ tìm (khoảng 12 màn): là góp ý, không phải lỗi, cần chủ dự án quyết.
- «Not Found» chữ thuần khi mở `/seller`, `/admin`, `/s/*` trên host cửa hàng: `middleware.ts:239` cố ý làm vậy, cần chủ dự án quyết.
- «Ao thun», «Ao polo» không dấu: prod `product_db.categories` lưu có dấu và form in thẳng `node.name`, nên không tái hiện được từ mã.
- «Ẩn trang» không hỏi lại: thao tác này đảo ngược được bằng «Xuất bản».
