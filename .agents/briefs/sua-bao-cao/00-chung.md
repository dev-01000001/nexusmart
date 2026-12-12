# Sửa báo cáo đồ án NexusMart: luật chung cho 4 luồng song song

Báo cáo Word `bao-cao-do-an/docx/Bao_cao_DATN_NexusMart.docx` được sinh từ Python: `build_docx.py` gọi `content/ch*.py`, style nằm ở `docx_helpers.py`, sơ đồ vẽ bằng `diagrams_ch1_ch2.py`, `diagrams_ch3.py` (thư viện `diagram_lib.py`, kiểu Visual Paradigm). Khung mục lục: `templates.md`.

Mục tiêu đợt này: sửa nội dung cho đúng code hiện tại (HEAD `72e79e80`, ngày 2026-12-12) và viết gọn lại, giữ nguyên khung, style và kiểu sơ đồ. Ảnh chụp giao diện sẽ chèn sau, nên giữ mọi khung chờ ảnh (`add_screenshot_placeholder` hoặc tương đương).

## Ba việc trong file được giao

1. **Số liệu và sự thật kỹ thuật.** Mọi con số, tên bảng/cột, tên RPC, route, subject NATS, tên mẫu giao diện, cổng, phiên bản phải khớp code. Tự kiểm bằng `rg`/`find`/đọc code, không tin báo cáo cũ và không tin `AGENTS.md`/`CLAUDE.md` khi chúng lệch code (ví dụ `AGENTS.md` ghi aiops không có DB, nhưng code đã có `aiops_db`). Gặp chỗ không xác minh được thì giữ nguyên câu và ghi vào báo lại.
2. **Không nói quá.** Không mô tả là "hoàn thành"/"thật" cái đang là mock, sandbox hay chế độ dry-run. Bỏ từ phóng đại và khẩu hiệu: "triệt để", "tuyệt đối", "hoàn hảo", "trọn vẹn", "trực diện", "0 quyền ngầm", "chặt chẽ", "mạnh mẽ", "vượt trội", "đột phá"... Thay bằng mô tả cơ chế cụ thể hoặc bỏ.
3. **Viết gọn.** Văn khoa học tiếng Việt, câu ngắn, một ý một câu. Cắt câu lặp ý, cắt chuỗi liệt kê thuật ngữ dồn trong một câu dài, cắt chữ "Cụ thể," "Đáng chú ý," vô nghĩa. Không thêm mục mới, không bỏ mục, không đổi số thứ tự hình/bảng, không đổi tên hàm helper hay tham số style (`font_size`, `col_widths`, `align_cols`...). Giữ thuật ngữ theo `.agents/briefs/thuat-ngu-chuan/glossary.md` khi nói về chữ trên giao diện.

Chữ viết tắt lần đầu dùng phải có trong Danh mục từ viết tắt (`content/ch0_front.py`); nếu bạn không sở hữu file đó, ghi vào báo lại để luồng W1 thêm.

## Số liệu chuẩn tại HEAD (manager đã đếm; dùng đúng các số này để cả 4 luồng khớp nhau)

| Mục | Giá trị | Cách đếm |
|---|---|---|
| Dịch vụ backend | 13: 11 Go (gateway, user, product, cart, promotion, order, shipping, notification, search, chat, assistant), 2 Rust (payment, aiops) | `ls services` |
| CSDL PostgreSQL | 11: 10 DB trên `postgres` (user, product, promotion, order, payment, shipping, notification, chat, assistant, aiops `_db`) + `search_db` trên `search-postgres` (pgvector) | `infra/postgres/init-dbs.sql`, `docker-compose.yml` |
| Tệp migration SQL | 131 tệp / 11 dịch vụ: user 20, product 17, order 26, payment 25, shipping 12, promotion 8, notification 7, search 7, chat 4, assistant 4, aiops 1 | `find services -path '*migrations*' -name '*.sql'` |
| Protobuf | 11 tệp `.proto`, 284 RPC: user 83, product 42, order 32, payment 28, promotion 28, assistant 18, chat 17, shipping 15, search 8, notification 7, cart 6 | `grep -c '^\s*rpc ' proto/**/*.proto` |
| Web | 65 trang (`page.tsx`), 254 BFF route (`web/src/app/api/**/route.ts`) | `find` |
| RBAC | 6 vai trò quản trị, 56 capabilities | `pkg/common/auth/capabilities.json` |
| Mẫu giao diện site (`web/src/features/site/templateCatalog.ts`) | 8: minimal-fashion, editorial, dense-grid, craft-atelier, sport-active, luxury-maison, one-page-launch, multi-sku-catalog. Đọc file để lấy tên tiếng Việt, nền sáng/tối và đặc điểm. Đợt ui-unify (commit `5572901e`, `4f5bef76`) chỉ để mẫu tuỳ biến màu nhấn, font và sáng/tối: đọc diff để mô tả đúng phần người bán chỉnh được. | |
| E2E Go (`make e2e`) | 71 tệp, 120 ca; lần chạy 2026-12-11 commit 65df36be: 119 đạt, 1 bỏ qua có chủ đích, 0 lỗi, 427,5 s | |
| E2E web (`make e2e-web`) | 24 tệp, 94 ca; 2026-12-11: 94/94 đạt, 73,5 s | |
| Web unit | 2026-12-11: 1158/1158 đạt, 192 tệp (HEAD hiện có 195 tệp `*.test.mjs`; giữ số đo kèm ngày chạy) | |

Các số đo (k6, độ trễ, coverage, chaos, restore drill, eval AI, Rust 64/64...) là kết quả đo, không tự đổi. Nếu câu chữ quanh số đo nói quá (vd "100% đạt" trong khi có ca bỏ qua) thì sửa câu, giữ số.

## Ràng buộc

- Chỉ sửa đúng file được giao trong brief riêng. Không sửa `docx_helpers.py`, `build_docx.py`, `config.py` (trừ W1), file của luồng khác, code sản phẩm.
- Không build docx, không render sơ đồ, không commit, không chạy docker. Manager build và render.
- Máy hiện là Windows, chạy Git Bash. Python: `python`. Kiểm cú pháp: `cd bao-cao-do-an/docx && python -m py_compile <file>` và `python -c "import sys; sys.path.insert(0,'.'); import content.<module>"` (hoặc `import diagrams_ch3`).
- Không nhắc tên công ty ngoài dự án, không ghi ai viết báo cáo.

## Báo lại (cuối phiên)

1. Danh sách số liệu/sự thật đã sửa: file:dòng, cũ → mới, bằng chứng (file code hoặc lệnh).
2. Những đoạn viết lại lớn (tên mục, tóm tắt một dòng).
3. Chỗ còn nghi ngờ hoặc không xác minh được.
4. Chữ viết tắt mới cần thêm vào danh mục (nếu không thuộc W1).
5. Output lệnh kiểm cú pháp.
