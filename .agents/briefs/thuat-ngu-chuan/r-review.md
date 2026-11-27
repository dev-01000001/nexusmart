# Lượt biên tập sâu — rà soát (CHỈ ĐỌC) rồi đề xuất sửa

Chủ dự án yêu cầu "đẩy mạnh hơn, làm kĩ hơn". Lượt 1 đã thay thuật ngữ theo glossary. Lượt này là **biên tập viên chuyên nghiệp**: đọc TỪNG
chuỗi hiển thị trong phạm vi được giao và đánh giá như người viết UX copy của một nền tảng TMĐT Việt Nam hàng đầu (Shopee Kênh Người Bán,
Sapo, Haravan, Shopify bản tiếng Việt).

Đọc trước: `.agents/briefs/thuat-ngu-chuan/glossary.md` (cả mục "Bổ sung đã duyệt"), `common.md`. Code hiện tại đã qua lượt 1 (HEAD).

## GIAI ĐOẠN NÀY CHỈ ĐỌC
Một swarm QA đang build/test trên cùng working tree. **Không sửa bất kỳ file nào trong repo.** Chỉ ghi kết quả vào
`.runs/thuat-ngu/review/<tên-swarm>.tsv` và `.runs/thuat-ngu/review/<tên-swarm>.md`. Manager sẽ bảo bạn áp đề xuất ở lượt sau (cùng hội thoại).

## Tiêu chí (kiểm từng chuỗi)
1. **Thuật ngữ**: đúng glossary; khái niệm chưa có thì theo cách gọi chuẩn ngành; không trộn tiếng Anh ngoài danh sách cho phép (glossary đầu
   file): "Dashboard", "Template", "Gallery", "Lookbook", "Upload", "Checkout", "Preview", "Banner"… trên nhãn → tiếng Việt chuẩn (trừ tên riêng
   mẫu giao diện, tên thương hiệu, thuật ngữ được phép).
2. **Văn phong**: trang trọng, gọn; bỏ dịch sát từ tiếng Anh ("Đang xếp hàng", "thực hiện việc", "được tạo ra thành công"), bỏ từ thừa, bỏ
   khẩu ngữ; không "!" thừa; xưng hô: người mua/người bán = "bạn", quản trị = trung tính.
3. **Nhất quán trong phạm vi và với phần dùng chung**:
   - cùng hành động cùng động từ (Lưu / Lưu thay đổi / Cập nhật; Hủy / Hủy bỏ; Xóa / Gỡ) — chọn một, nêu quy ước;
   - mẫu câu: thành công "Đã <động từ> <đối tượng>." ; lỗi "Không thể <động từ> <đối tượng>. Vui lòng thử lại." ; đang xử lý "Đang <động từ>...";
     xác nhận "Bạn có chắc muốn <...>?";
   - viết hoa kiểu câu; dấu chấm cuối câu mô tả/toast nhất quán.
4. **Định dạng**: tiền luôn `10.000₫` qua `formatVnd`/`Money` (không "10000 VND", "10.000 đ", "10k"); ngày giờ `dd/MM/yyyy HH:mm`; số lượng có
   đơn vị rõ.
5. **Đúng sự thật**: chữ không hứa điều hệ thống không làm (vd SMS không có thật), không lộ thuật ngữ nội bộ với người mua.
6. **URL trong chữ/hướng dẫn**: không còn nhắc tên trang/đường dẫn cũ.

KHÔNG đề xuất: đổi dữ liệu mẫu (tên/mô tả sản phẩm, tên cửa hàng mẫu, trục phân loại mẫu), identifier/key/enum, chuỗi dùng để nhận diện đầu
vào, log. Không đề xuất đổi bố cục/cỡ chữ.

## Đầu ra
`.runs/thuat-ngu/review/<tên-swarm>.tsv` — mỗi dòng: `file<TAB>dòng<TAB>chữ hiện tại<TAB>chữ đề xuất<TAB>tiêu chí (1–6)<TAB>lý do ngắn`.
Chữ hiện tại phải khớp NGUYÊN VĂN chuỗi trong file (để áp máy móc được).
`.runs/thuat-ngu/review/<tên-swarm>.md` — tóm tắt: số chuỗi đã đọc, số đề xuất theo tiêu chí, quy ước bạn chốt (động từ, mẫu câu), vấn đề lớn
cần manager quyết.
Báo cáo cuối: đường dẫn 2 file + tóm tắt 10 dòng.
