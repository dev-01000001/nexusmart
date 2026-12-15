# T41: tài liệu phát hành v1.0.1 (tàu 7)

Làm trong worktree `/Users/Apple/Document/nexusmart-t7docs` (detached tại `85ac4150` = `origin/release/r2-t7`). Chỉ sửa 2 file:
`RELEASE_NOTES.md` và `docs/TEST_REPORT.md`. Không sửa file nào khác, không commit, không chạy docker hay make.
Viết tiếng Việt, cùng giọng văn và định dạng số (`338.000`, `80,0%`) như phần đang có. Không ghi IP, mật khẩu, đường dẫn máy (`/Users/...`).

## 1. `RELEASE_NOTES.md`: thêm mục v1.0.1 ngắn ở ĐẦU file

Đặt ngay dưới dòng tiêu đề `# Ghi chú phát hành NexusMart v1.0.0` một mục mới. Đổi tiêu đề file thành `# Ghi chú phát hành NexusMart`; phần v1.0.0 giữ nguyên toàn bộ dưới tiêu đề cấp 2 `## v1.0.0 (13/12/2026)`. Hạ các tiêu đề con của v1.0.0 xuống một cấp chỉ khi cần cho mục lục đúng; nếu không cần thì giữ nguyên, đừng viết lại nội dung v1.0.0.

Mục v1.0.1 (khoảng 15–25 dòng):
- Phiên bản `v1.0.1`, ngày `14/12/2026`, mã nguồn `85ac4150` (nhánh `release/r2-t7`, tàu 7). Bản vá trên `v1.0.0`: không đổi migration, proto, compose hay `.env`.
- 4 sửa lỗi (lấy chi tiết từ `docs/research/on-dinh-dong-goi/loi.md` dòng L-38, L-39, L-40 và commit `41edd570`):
  - **L-38 (P2)** `fa5f374b`: trả hàng hoàn hết mà khách chịu phí gửi trả thì đơn và nhóm thanh toán chuyển "Đã hoàn tiền" (trước đó danh sách đơn ghi "Đang hoàn tiền" mãi). Áp dụng cho sự kiện hoàn tiền mới; không chạy lại cho đơn cũ (prod chưa có đơn trả hàng nào).
  - **L-39 (P3)** `fa5f374b`: admin hoàn tay vượt số còn có thể hoàn nhận 409 `REFUND_EXCEEDS_PAID` với câu báo rõ, thay cho câu chung "Thông tin đã tồn tại".
  - **L-40 (P3)** `fa5f374b`: trang đối soát chỉ hiện "Yêu cầu chuyển bù" cho mục VietQR, không hiện cho ZaloPay và COD (khớp luật server).
  - **Website cửa hàng** `41edd570` (phiên 4): khối Flash Sale trang chủ hiện đủ sản phẩm nằm ngoài 500 sản phẩm tải sẵn; trước đó cửa hàng lớn mất khối flash.
- Kiểm chứng: gate tàu 7 trên `85ac4150` — ghi đúng chuỗi giữ chỗ `{{GATE_T7}}` ở đây (một dòng), manager sẽ gửi số sau. Đi trình duyệt thật ở 390 px và 1440 px cho L-38, L-39, L-40: ĐẠT. Ca trả hàng một phần và ca sự kiện đến ngược thứ tự do test PostgreSQL thật phủ (`TestPostgres_T38_BuyerFeeRefundedStatus`).
- Lỗi đã biết mới: **L-41 (P3)**, danh sách đơn của người bán vẫn ghi "Thực nhận" cho đơn đã trả hàng và hoàn hết; để sau v1.0.1.

## 2. `docs/TEST_REPORT.md`: chỉ thêm MỘT dòng

Thêm đúng một dòng gạch đầu dòng ngay dưới dòng `- **Mã nguồn đối chiếu hiện tại:** ...` ở đầu file:
`- **Mốc tàu 7 (v1.0.1):** \`85ac4150\` (\`14/12/2026\`), {{GATE_T7}}; đi trình duyệt L-38, L-39, L-40 ĐẠT ở 390/1440. Các bảng bên dưới là số của \`v1.0.0\` (\`f3ffa54d\`).`
Không sửa bảng hay mục nào khác của TEST_REPORT.

## Tiêu chí nghiệm thu
- `git diff --name-only` chỉ ra `RELEASE_NOTES.md` và `docs/TEST_REPORT.md`.
- `git diff --stat docs/TEST_REPORT.md` là `1 insertion`, 0 deletion.
- Chuỗi `{{GATE_T7}}` xuất hiện đúng 1 lần trong mỗi file.
- Nội dung v1.0.0 trong RELEASE_NOTES không mất dòng nào (chỉ khác tiêu đề).
