# Vòng R2: độ rộng cột bảng, cỡ chữ bảng, dòng chấm ở bìa

Đọc lại `00-chung.md`. Manager xuất PDF toàn quyển bằng LibreOffice (118 trang) và thấy 3 lỗi:

1. **Mọi bảng có các cột rộng bằng nhau.** `w:tblGrid` do python-docx sinh chia đều `gridCol`; độ rộng thật chỉ ghi ở `w:tcW` từng ô (`_set_cell_width`). Word theo `tcW`, LibreOffice theo `gridCol`. Hậu quả: cột STT rộng bằng cột mô tả, bảng cao hơn, bảng lồng "Tài khoản sổ cái | Nợ (VND) | Có (VND)" trong Bảng 2.10 tràn ra mép trái ô và mất chữ.
2. **Chữ trong bảng quá nhỏ.** Vòng R hạ cỡ chữ bảng xuống 8.5–9.5 pt, đo trên bố cục sai ở (1).
3. **Dòng chấm ở bìa xuống dòng.** Ở bìa ngoài và bìa trong, dòng chấm của "Giảng viên hướng dẫn" và "Giảng viên phản biện" tràn thành 2 dòng; "Lớp / Khóa: ……………………, Khóa 2022 – 2027" cũng tràn.

## W1: `docx_helpers.py`, `build_docx.py`, `config.py`, `content/ch0_front.py`, `content/ch1_overview.py`

- Sửa gốc ở một chỗ: trước `doc.save`, đồng bộ `gridCol` của mọi `w:tbl` (kể cả bảng lồng trong ô) bằng `tcW` của hàng đầu. Trong quyển không có ô gộp (`gridSpan`). Nếu gặp hàng có `gridSpan` thì lấy hàng khác không gộp. Không đổi độ rộng đang khai báo.
- Bìa: mỗi dòng chấm phải vừa một dòng trong cột giá trị, rút bớt dấu chấm nếu cần. "Lớp / Khóa" cũng vừa một dòng, ví dụ "……………… – Khóa 2022–2027" hoặc tách thành hai nhãn "Lớp:" và "Khóa:". Áp dụng cho cả bìa ngoài và bìa trong.
- Cỡ chữ bảng trong ch0/ch1: theo quy tắc chung bên dưới.
- Kiểm: viết một script nhỏ (để ở `/private/tmp/claude-501/W1/`, không đưa vào repo). Script dựng docx bằng `.venv/bin/python build_docx.py --no-word-update`, đọc `word/document.xml`, rồi assert với mọi `w:tbl`: số `gridCol` bằng số ô hàng đầu, và từng `gridCol/@w:w` bằng `tcW/@w:w` tương ứng. In ra số bảng đã kiểm.

## W2: `content/ch2_analysis.py` · W3: `content/ch3_design.py` · W4: `content/ch4_impl_test.py`, `content/ch5_eval_appendix.py`

- Chỉ đổi cỡ chữ bảng trong file của mình theo quy tắc chung. Không sửa nội dung chữ.

## Quy tắc chung về cỡ chữ bảng

- Không bảng nào dưới **9.5 pt**, kể cả PL.1.
- Nếu bản HEAD (`git show HEAD:bao-cao-do-an/docx/content/<file>`) dùng cỡ lớn hơn cho cùng bảng thì trả về cỡ của HEAD, tối đa 10.5 pt.
- Bảng nào không truyền `font_size` mà dùng mặc định của helper thì giữ nguyên.

## Ràng buộc

- Không chạy LibreOffice, không xuất PDF, không chạy docker. Manager tự dựng bản cuối, đo trang và xuất PDF.
- W2–W4 không chạy `build_docx.py`, vì nó ghi chung một file `.docx`. Chỉ kiểm cú pháp bằng `.venv/bin/python -m py_compile <file>`.
- Chỉ sửa file thuộc luồng của mình. Không commit.

## Báo lại

- Danh sách bảng đã đổi cỡ chữ (từ → tới).
- W1 báo thêm: đoạn code đồng bộ `gridCol`, output của script kiểm, và cách xử lý dòng chấm ở bìa.
