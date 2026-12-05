TEMPLATE MỤC LỤC BÁO CÁO ĐỒ ÁN TỐT NGHIỆP – NEXUSMART
Tên đề tài: [Điền đúng tên đã được GVHD/Khoa xác nhận]
Định hướng: Nền tảng thương mại điện tử đa cửa hàng, storefront riêng theo subdomain/tên miền, tích hợp trợ lý AI.
Đây là khung rút gọn cho đồ án phần mềm quy mô lớn. Chỉ giữ mục có sản phẩm, thiết kế hoặc minh chứng thực tế. Không tạo mục riêng cho nội dung chỉ nhắc qua hoặc chưa triển khai.

PHẦN ĐẦU QUYỂN
1. Bìa đồ án (theo mẫu PTIT/Khoa)
2. Phiếu giao nhiệm vụ / đề tài (nếu Khoa yêu cầu)
3. Nhận xét của GVHD và giảng viên phản biện (theo mẫu được cấp, nếu có)
4. Lời cảm ơn
5. Mục lục
6. Danh mục hình ảnh
7. Danh mục bảng biểu
8. Danh mục từ viết tắt (giữ vì đồ án có nhiều thuật ngữ kỹ thuật)
9. Bảng phân công / tỷ lệ đóng góp thành viên (chỉ áp dụng đồ án nhóm, nếu GVHD yêu cầu)
10. Lời mở đầu
MỤC LỤC CHÍNH
I. TỔNG QUAN HỆ THỐNG NEXUSMART
1.1. Giới thiệu đề tài và bài toán
1.2. Mục tiêu và phạm vi đồ án
1.3. Tổng quan nền tảng NexusMart
1.4. Mô hình đa cửa hàng và storefront độc lập
1.5. Đối tượng sử dụng và các phân hệ chính
1.6. Quy trình hoạt động tổng quát
II. PHÂN TÍCH HỆ THỐNG
2.1. Các tác nhân và quyền sử dụng
2.2. Quy trình nghiệp vụ chính
2.3. Yêu cầu chức năng
2.4. Yêu cầu phi chức năng và quy tắc nghiệp vụ chính
2.5. Biểu đồ Use Case tổng quát
2.6. Các Use Case chính theo vai trò
2.7. Biểu đồ hoạt động và tuần tự của các luồng trọng yếu
III. THIẾT KẾ HỆ THỐNG
3.1. Công nghệ và công cụ sử dụng
3.2. Kiến trúc tổng thể và phân rã microservice
3.3. Thiết kế cơ sở dữ liệu và mô hình dữ liệu
3.4. Thiết kế API và cơ chế giao tiếp giữa các dịch vụ
3.5. Thiết kế các luồng nghiệp vụ/kỹ thuật trọng yếu
- Checkout, điều phối Saga và xử lý bù trừ.
- Tồn kho, SKU và Flash Sale.
- Thanh toán, webhook và sổ cái giao dịch.
- Transactional Outbox, idempotency và xử lý message lỗi.
3.6. Thiết kế đa cửa hàng, storefront và cô lập dữ liệu
3.7. Thiết kế trợ lý AI/RAG và kiểm soát quyền công cụ
3.8. Thiết kế bảo mật, triển khai và giám sát hệ thống
3.9. Thiết kế giao diện các phân hệ chính
IV. CÀI ĐẶT VÀ KIỂM THỬ
4.1. Môi trường và công cụ triển khai
4.2. Kết quả cài đặt các phân hệ chính
- Storefront và chức năng người mua.
- Phân hệ người bán.
- Phân hệ quản trị nền tảng.
- Các dịch vụ đơn hàng, thanh toán, vận chuyển và tìm kiếm.
- Chat, trợ lý AI và giám sát vận hành.
4.3. Phạm vi và phương pháp kiểm thử
4.4. Kết quả kiểm thử chức năng và tích hợp
4.5. Kiểm thử hiệu năng, tải và độ tin cậy
4.6. Kiểm thử phân quyền, cô lập cửa hàng và trợ lý AI (nếu có minh chứng)
V. ĐÁNH GIÁ KẾT QUẢ VÀ HƯỚNG PHÁT TRIỂN
5.1. Mức độ hoàn thành mục tiêu và chức năng
5.2. Đánh giá kết quả kỹ thuật và số liệu thực nghiệm chính
5.3. Hạn chế và các phần chưa hoàn thiện
5.4. Hướng phát triển
PHẦN CUỐI QUYỂN
1. Kết luận
2. Tài liệu tham khảo
3. Phụ lục (chỉ đưa tài liệu dài/chi tiết, cần tra cứu):
   - Đặc tả Use Case đầy đủ (nếu không trình bày hết trong Chương II).
   - Danh sách API, gRPC và sự kiện chính (nếu quá dài).
   - Từ điển dữ liệu / mô tả bảng chi tiết (nếu quá dài).
   - Bộ test case và log kết quả kiểm thử chi tiết.
   - Hướng dẫn cài đặt, cấu hình và minh chứng bổ sung.
CÁC MỤC ĐÃ CHỦ ĐỘNG LƯỢC BỎ
- Lời cam đoan: không đưa vào khung mặc định; chỉ bổ sung nếu biểu mẫu hoặc GVHD/Khoa yêu cầu.
- Khảo sát các hệ thống/nền tảng tương tự: bỏ mục riêng để tránh kéo dài Chương I; chỉ nhắc ngắn trong phần mở đầu khi thật sự cần làm rõ bài toán.
- Giới thiệu lý thuyết chung về thương mại điện tử: không cần một mục dài; tập trung vào mô hình và nghiệp vụ NexusMart.
- Giới thiệu từng công nghệ thành nhiều mục con: gộp vào mục 3.1, chỉ trình bày công nghệ có vai trò trực tiếp trong hệ thống.
- Liệt kê mọi màn hình, API, bảng dữ liệu và test case trong thân báo cáo: chỉ chọn nội dung đại diện; phần chi tiết chuyển phụ lục.
- Kết luận chương sau từng chương: không đặt thành mục riêng trong khung rút gọn; thêm đoạn tổng kết ngắn ở cuối chương nếu cần.
- Lặp lại kết quả kiểm thử ở Chương V: Chương IV trình bày minh chứng và số liệu chi tiết; Chương V chỉ tổng hợp, đánh giá và nêu hạn chế.
NGUYÊN TẮC GIỮ / BỎ MỤC
- Giữ mục nếu đó là phần cốt lõi để hiểu bài toán, kiến trúc, nghiệp vụ đặc thù hoặc kết quả của NexusMart.
- Gộp mục nếu nội dung ngắn hoặc trùng với mục khác.
- Chuyển phụ lục nếu nội dung quá dài nhưng vẫn cần lưu để đối chiếu.
- Bỏ mục nếu chỉ là kiến thức phổ thông, không được sử dụng trong hệ thống, không có minh chứng hoặc không thuộc phạm vi đã xác nhận.
- Không mô tả tích hợp AI, thanh toán, vận chuyển, cloud hay CI/CD là đã hoàn thành nếu thực tế mới mock, mới thử nghiệm hoặc chưa triển khai.
- Thống nhất tên đề tài và mô hình “nền tảng đa cửa hàng với storefront độc lập” với GVHD/Khoa trước khi chốt bìa và Chương I.
