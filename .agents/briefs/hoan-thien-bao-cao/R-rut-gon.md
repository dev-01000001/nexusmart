# Vòng R: rút gọn về chỉ tiêu trang

Đọc lại `00-chung.md`. Bản dựng thử toàn quyển sau vòng trước dài **185 trang**, bản 12/12 dài **109 trang**. Chữ tăng 33% nhưng trang tăng 70%, chủ yếu vì ô bảng dài ra khoảng 40% (bảng cột hẹp nên mỗi câu thêm vào kéo dài cả hàng). `templates.md` yêu cầu khung rút gọn. Vòng này cắt về chỉ tiêu dưới đây mà **không mất sự thật mới** (số liệu v1.0.2, tính năng sau 12/12, hạn chế, mock/thật).

## Chỉ tiêu (đo bằng LibreOffice, khổ A4 của bộ sinh)

| Luồng | Phần | Hiện tại | Chỉ tiêu |
|---|---|---:|---:|
| W1 | Phần đầu quyển (bìa → hết danh mục viết tắt và lời mở đầu) | 30 | ≤ 22 |
| W1 | Chương I | 12 | ≤ 8 |
| W2 | Chương II | 48 | ≤ 32 |
| W3 | Chương III | 48 | ≤ 33 |
| W4 | Chương IV | 21 | ≤ 19 |
| W4 | Chương V | 7 | ≤ 5 |
| W4 | Kết luận + TLTK + Phụ lục | 19 | ≤ 15 |

## Cách cắt

- **Ô bảng:** một ý ngắn mỗi ô. Bỏ liệt kê từng ca con, đường dẫn tệp, mã commit, tên hàm nội bộ khi không cần để hiểu thiết kế. Bỏ chi tiết đã có ở bảng/chương khác (nói một lần, chỗ khác tham chiếu). Ưu tiên cắt các bảng phình nhiều nhất: PL.1, 1.2, 2.3, 3.25, 2.5, 4.1, 2.11, 2.16, 4.2, 3.2, 1.3, 4.4.
- **Đoạn văn:** bỏ câu nhắc lại nội dung bảng/hình ngay bên cạnh, bỏ câu dẫn dài. Khung "Tóm lược Chương" giữ tối đa 3 câu.
- **Không** đổi số hình/bảng, không bỏ mục trong `templates.md`, không bỏ số liệu chuẩn hay hạn chế đã thêm. Có thể bỏ hàng bảng trùng ý.
- Không đổi `docx_helpers.py`.

## Việc riêng

- **W1:** Danh mục từ viết tắt chuyển sang 2 cột (Từ viết tắt | Nghĩa đầy đủ, kèm nghĩa tiếng Việt ngắn trong cùng ô khi cần), bỏ cột "Giải thích". Bỏ các viết tắt phổ thông (CPU, RAM, GPU, ASIC, JPG, PNG, WebP, PDF, UI, IP, IPv4/IPv6, TCP, DB, MP, SĐT, URL nếu có) và các viết tắt chỉ xuất hiện trong nhãn sơ đồ (PK, UK, TX, ACK, XFF…). Giữ thứ tự ABC. Lời mở đầu và Phiếu giao nhiệm vụ: gọn, không dồn số.
- **W4:** Hình Grafana: thay `add_screenshot_placeholder` bằng `add_screenshot(doc, "o_grafana", …)` (ảnh đã có ở `screenshots/o_grafana.jpg`: dashboard "Service RED & SLO Overview" trên stack chạy cục bộ, profile `obs`, ngày 15/12/2026, 14 dịch vụ up, 0 down, ngân sách lỗi SLO 100%, đồ thị tốc độ yêu cầu, tỷ lệ 5xx, độ trễ p95). Chú thích đúng nội dung ảnh, ví dụ "Dashboard Grafana RED & SLO trên môi trường cục bộ (profile obs)". `source_url` ghi môi trường cục bộ, ví dụ `http://127.0.0.1:3400 (make obs-up, môi trường cục bộ)`, không ghi prod. Không còn lời gọi `add_screenshot_placeholder` nào trong `content/`.

## Đo trang

Dựng riêng phần của bạn ra docx như `00-chung.md`, rồi đếm trang:
```bash
L=<tên luồng, ví dụ W2>; mkdir -p /private/tmp/claude-501/$L
/Applications/LibreOffice.app/Contents/MacOS/soffice --headless --norestore -env:UserInstallation=file:///private/tmp/claude-501/lo-$L --convert-to pdf --outdir /private/tmp/claude-501/$L /private/tmp/claude-501/$L.docx
/private/tmp/claude-501/s/901871329492/scratchpad/pdfvenv/bin/python -c "import pymupdf,sys; print(pymupdf.open(sys.argv[1]).page_count)" /private/tmp/claude-501/$L/$L.pdf
```
Mỗi luồng dùng `UserInstallation` riêng như trên (không dùng hồ sơ LibreOffice mặc định, vì các luồng chạy song song).

## Báo lại

Số trang trước/sau của từng phần, danh sách bảng/đoạn đã cắt (tóm tắt), xác nhận không mất số liệu chuẩn, output kiểm cú pháp.
