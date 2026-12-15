# W1b: bìa để trống điền tay + bổ sung viết tắt

Tiếp phiên W1. Chủ dự án chọn **để dòng chấm điền tay** cho thông tin GVHD, GVPB, lớp và ngày. Không còn chữ `[Điền …]` ở bất kỳ đâu.

## Việc

1. `config.py`: đặt `ADVISOR_NAME`, `REVIEWER_NAME` thành một dòng chấm đủ dài để viết tay (ví dụ `"…………………………………………………"`), `CLASS_NAME = "……………………, Khóa 2022 – 2027"`. Không đổi hằng số khác.
2. `content/ch0_front.py`:
   - Phiếu giao nhiệm vụ, dòng "5. Thời gian thực hiện": thay `[Điền ngày giao] – [Điền ngày nộp]` bằng `từ ngày …/…/20…… đến ngày …/…/20……`.
   - Lời cảm ơn: câu đang chèn `{ADVISOR_NAME}` sẽ thành dòng chấm giữa câu. Viết lại câu không cần tên riêng, ví dụ "Nhóm xin chân thành cảm ơn giảng viên hướng dẫn đã …". Rà mọi chỗ khác chèn `ADVISOR_NAME`/`REVIEWER_NAME`/`CLASS_NAME` vào giữa câu văn (không phải ô bảng hay dòng ký tên) và viết lại tương tự. Ô bảng bìa và dòng ký tên giữ biến (để dòng chấm).
   - Trang nhận xét GVHD/GVPB: dòng ký tên giữ dòng chấm, không thêm chữ.
3. Danh mục từ viết tắt: bổ sung những viết tắt W2–W4 báo là đang dùng nhưng chưa có (kiểm lại bằng `rg` rằng chúng thật sự xuất hiện trong `content/*.py`, `config.py` hoặc `diagrams*.py`; không có thì bỏ qua): `HTTPS`, `TX`, `XFF`, `ACK`, `JPG`, `WebP`, `OTLP`, `PBKDF2`, `NAT64`, `AES-CBC`, `MAC`, `DSL`, `MDX`. Đồng thời quét lại toàn bộ chữ in hoa trong các file đó (W2–W4 đã sửa xong) để thêm viết tắt còn thiếu và bỏ mục không còn dùng. Giữ thứ tự ABC, không trùng.

Chỉ sửa `config.py` (3 hằng số trên) và `content/ch0_front.py`. Kiểm cú pháp và dựng thử phần đầu quyển như `00-chung.md`. Báo lại: diff tóm tắt, danh sách viết tắt thêm/bỏ, output lệnh kiểm.
