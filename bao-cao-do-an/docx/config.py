"""
Cấu hình trung tâm cho Báo cáo Đồ án Tốt nghiệp NexusMart.
Chỉ cần chỉnh sửa file này để cập nhật thông tin trang bìa, danh sách thành viên,
giảng viên hướng dẫn hoặc cấu hình định dạng toàn quyển.
"""

from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
DIAGRAMS_SVG_DIR = BASE_DIR / "diagrams" / "svg"
DIAGRAMS_PNG_DIR = BASE_DIR / "diagrams" / "png"
OUTPUT_DOCX = BASE_DIR / "Bao_cao_DATN_NexusMart.docx"

# --- Thông tin bìa (chuẩn PTIT - dễ dàng điền/sửa tại một chỗ) ---
UNIVERSITY_NAME = "HỌC VIỆN CÔNG NGHỆ BƯU CHÍNH VIỄN THÔNG"
FACULTY_NAME = "KHOA CÔNG NGHỆ THÔNG TIN 1"
REPORT_TYPE = "ĐỒ ÁN TỐT NGHIỆP ĐẠI HỌC"

THESIS_TITLE = (
    "XÂY DỰNG NỀN TẢNG THƯƠNG MẠI ĐIỆN TỬ ĐA CỬA HÀNG "
    "THEO KIẾN TRÚC MICROSERVICE, TÍCH HỢP TRỢ LÝ AI "
    "VÀ GIÁM SÁT THÔNG MINH (AIOPS)"
)
THESIS_SUBTITLE = (
    "Định hướng: Nền tảng thương mại điện tử đa cửa hàng với website (storefront) "
    "độc lập theo tên miền phụ/tên miền riêng"
)

ADVISOR_NAME = "[Điền học vị & Họ tên Giảng viên hướng dẫn]"
REVIEWER_NAME = "[Điền học vị & Họ tên Giảng viên phản biện]"
CLASS_NAME = "[Điền Lớp], Khóa 2022 – 2027"
MAJOR_NAME = "Công nghệ thông tin"
ACADEMIC_YEAR = "HÀ NỘI – 2026"
SHORT_GROUP_FOOTER = "Nhóm SV: Tiệp, Thái, Tuấn, Tài, Tân"

# Bảng phân công 5 thành viên (khớp đặc tả và phân công thực tế trong repo)
GROUP_MEMBERS = [
    {
        "stt": "1",
        "name": "Thân Văn Tiệp (Trưởng nhóm)",
        "student_id": "B22DCCN728",
        "role": "Frontend & BFF Đa cửa hàng (web/)",
        "scope": (
            "Thiết kế và cài đặt ứng dụng Next.js 15 App Router (65 trang, 254 BFF API route), "
            "cơ chế định tuyến đa cửa hàng theo Host (middleware.ts), cô lập phiên cookie HttpOnly, "
            "Site Studio 8 mẫu giao diện, Kênh Người Bán, Trang Quản Trị 6 vai trò và kiểm thử Web."
        ),
        "weight": "20%",
    },
    {
        "stt": "2",
        "name": "Bùi Thiên Thái",
        "student_id": "B22DCCN776",
        "role": "Định danh, Sản phẩm & Tìm kiếm (user, product, search)",
        "scope": (
            "Phát triển dịch vụ user (Argon2id, Ed25519 JWT, xoay vòng refresh token, RBAC 6 vai trò / 56 quyền, "
            "audit log, quản lý phiên & đổi email OTP, quản lý site/domain), dịch vụ product (SKU, optimistic locking, "
            "nhập CSV hàng loạt, kiểm duyệt từ khóa cấm) và dịch vụ search (hybrid Meilisearch + pgvector RRF)."
        ),
        "weight": "20%",
    },
    {
        "stt": "3",
        "name": "Đặng Anh Tuấn",
        "student_id": "B22DCCN752",
        "role": "Giao dịch, Khuyến mãi, Thanh toán Rust & Vận chuyển",
        "scope": (
            "Phát triển dịch vụ cart (Redis), promotion (voucher, xu, Flash Sale Lua script nguyên tử), "
            "order (Checkout Saga + bù trừ, máy trạng thái đơn & đổi trả, khiếu nại), "
            "payment bằng Rust (sổ cái ghi kép VND, COD/VietQR/ZaloPay, webhook HMAC/replay/idempotent, đối soát, chi trả) "
            "và shipping (adapter GHN/GHTK/Mock, circuit breaker, địa chỉ 34 tỉnh 2 cấp)."
        ),
        "weight": "20%",
    },
    {
        "stt": "4",
        "name": "Nguyễn Minh Tài",
        "student_id": "B22DCCN704",
        "role": "Trợ lý AI, Chat thời gian thực & Thông báo",
        "scope": (
            "Phát triển dịch vụ assistant (SSE streaming, RAG sản phẩm/chính sách cô lập theo shop_id, "
            "6 tool dùng JWT người dùng, 4 lớp Guardrail chống Prompt Injection, hàng đợi phiếu hỗ trợ CSKH, bộ Eval 100+36 ca), "
            "dịch vụ chat (WebSocket đa instance Redis Pub/Sub, vé ws-ticket, outbox thông báo offline) "
            "và dịch vụ notification (consumer idempotent, email OTP/đơn hàng, DLQ che PII)."
        ),
        "weight": "20%",
    },
    {
        "stt": "5",
        "name": "Phạm Ngọc Tân",
        "student_id": "B22DCCN716",
        "role": "API Gateway, Hạ tầng K8s/Helm, CI/CD, Observability & AIOps Rust",
        "scope": (
            "Phát triển API Gateway (rate limit Redis, RBAC biên, SSE/WS proxy, OTel propagation), "
            "dịch vụ AIOps bằng Rust (z-score + EWMA, RCA, tự khắc phục dry-run), "
            "stack giám sát (Prometheus, Loki, Tempo, Grafana, luật SLO và cảnh báo), 14 Helm chart, "
            "workflow CI/CD và quét bảo mật, kịch bản tải k6, 5 kịch bản chaos, sao lưu và diễn tập khôi phục."
        ),
        "weight": "20%",
    },
]

# --- Bảng màu & Typography chuẩn báo cáo ---
FONT_MAIN = "Times New Roman"
FONT_MONO = "Consolas"

# Mã màu trích xuất từ Demo quyển đồ án (1).docx (Visual Paradigm / UML 2.5)
COLOR_VP_BLUE = "#7ACFF5"
COLOR_VP_YELLOW = "#FEF3C7"
COLOR_ACT_BLUE = "#E0F2FE"
COLOR_PASTEL_BLUE = "#E1EFFB"
COLOR_PASTEL_GREEN = "#E8F4EB"
COLOR_PASTEL_YELLOW = "#FFF5D2"
COLOR_INK = "#152330"

# Màu nhấn nhã nhặn cho tiêu đề bảng trong Word (dễ đọc khi in trắng đen lẫn màu)
WORD_TBL_HEADER_FILL = "FFFFFF"
WORD_TBL_ALT_FILL = "FFFFFF"
WORD_CALLOUT_FILL = "FFFFFF"
WORD_CALLOUT_BORDER = "000000"
WORD_PLACEHOLDER_FILL = "FFFFFF"
WORD_PLACEHOLDER_BORDER = "000000"
