# Brief B: cập nhật số liệu trong báo cáo đồ án và build lại docx

Bối cảnh: báo cáo `bao-cao-do-an/docx/Bao_cao_DATN_NexusMart.docx` được build ngày 08/12 (commit e0f4a403) từ `bao-cao-do-an/docx/content/*.py`. Sau đó code đã thêm trang, route, quyền và test, nên một số con số trong báo cáo không còn khớp code hiện tại. Buổi báo cáo là ngày 12/12.

## Số liệu đúng tại HEAD (manager đã đếm; đếm lại để xác nhận bằng đúng lệnh dưới)

| Mục | Báo cáo đang ghi | Đúng tại HEAD | Cách đếm |
| --- | --- | --- | --- |
| Trang web | 64 trang | 65 | `find web/src/app -name page.tsx \| wc -l` |
| Route BFF `/api/*` | 219 | 254 | `find web/src/app/api -name route.ts \| wc -l` |
| Quyền RBAC (capabilities) | 54 | 56 | số khoá trong `pkg/common/auth/capabilities.json` → `capabilities` |
| E2E Web BFF (`make e2e-web`) | 41 ca | 24 tệp, 94 ca | số tệp `tests/e2e-web/*.test.mjs`; số lời gọi `test(`/`it(` đầu dòng |
| E2E Backend Go (`make e2e`) | 20 bộ test Go | 71 tệp, 121 ca | số tệp `tests/e2e/*_test.go`; số hàm `func Test` |

## Việc phải làm

1. Grep toàn bộ `bao-cao-do-an/docx/content/*.py` tìm mọi chỗ ghi các con số trên (cả biến thể như "64 trang", "219 route", "219 tuyến BFF", "54 quyền", "54 capabilities", "41 ca", "20 bộ"). Sửa tất cả về số đúng tại HEAD.
2. Thống nhất một đơn vị đếm cho E2E: "N tệp kiểm thử, M ca kiểm thử". Áp dụng cùng một cách viết ở mọi chỗ, kể cả phụ lục lệnh (`make e2e  # ...`).
3. Không đổi các số liệu đo đạc (k6, độ trễ, 20.000/20.021 sản phẩm, 34,3 s, 583,5 SP/s, 13 dịch vụ...) vì chúng là kết quả đo, không phải số đếm code.
4. Build lại: `cd bao-cao-do-an/docx && python3 build_docx.py`. Đọc `build_docx.py --help` trước; nếu thiếu thư viện thì cài vào venv cục bộ trong `bao-cao-do-an/docx/.venv`, không cài toàn cục.
5. So bản mới với bản cũ (`git show e0f4a403:bao-cao-do-an/docx/Bao_cao_DATN_NexusMart.docx > /tmp/old.docx` hoặc thư mục tạm của bạn): số trang hoặc số đoạn, mục lục, và liệt kê đúng những đoạn văn đã đổi. Ngoài các con số trên không được thay đổi gì khác.

## Thư mục được sửa

Chỉ `bao-cao-do-an/docx/` (content `*.py` và file `.docx` build ra). Cấm sửa: `bao-cao-do-an/slides/`, mọi thư mục khác. Không chạy docker, không commit.

## Báo lại

Bảng: file:dòng, câu cũ, câu mới. Lệnh build và output. Kết quả so sánh bản cũ/mới. Mọi chỗ còn nghi ngờ.
