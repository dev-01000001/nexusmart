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

ADVISOR_NAME = "………………………………………"
REVIEWER_NAME = "………………………………………"
CLASS_NAME = "………………… – Khóa 2022–2027"
MAJOR_NAME = "Công nghệ thông tin"
ACADEMIC_YEAR = "HÀ NỘI – 2026"
SHORT_GROUP_FOOTER = "Nhóm SV: Tiệp, Thái, Tuấn, Tài, Tân"

# Bảng phân công 5 thành viên (khớp đặc tả và phân công thực tế trong repo)
GROUP_MEMBERS = [
    {
        "stt": "1",
        "name": "Thân Văn Tiệp (Trưởng nhóm)",
        "student_id": "B22DCCN728",
        "role": "Frontend & BFF (web/)",
        "scope": (
            "Next.js 15 (67 trang, 263 BFF), tách Host/cookie; "
            "thiết kế website 8 mẫu, Kênh Người Bán (cài đặt Trợ lý AI), Quản trị 6 vai trò; "
            "1.617 unit, 97 E2E web."
        ),
        "weight": "20%",
    },
    {
        "stt": "2",
        "name": "Bùi Thiên Thái",
        "student_id": "B22DCCN776",
        "role": "user, product, search",
        "scope": (
            "user (Argon2id, Ed25519 JWT, 6 vai trò/56 quyền, Nhật ký, OTP, tên miền); "
            "product (SKU, optimistic locking, CSV, từ cấm); search (Meilisearch + pgvector RRF)."
        ),
        "weight": "20%",
    },
    {
        "stt": "3",
        "name": "Đặng Anh Tuấn",
        "student_id": "B22DCCN752",
        "role": "cart, promo, order, payment, shipping",
        "scope": (
            "cart, promotion (Flash Sale Lua), order (Checkout Saga, hoàn từng khoản); "
            "payment Rust (sổ cái VND, COD/VietQR/ZaloPay mock, HMAC, số dư rút); shipping (34 tỉnh)."
        ),
        "weight": "20%",
    },
    {
        "stt": "4",
        "name": "Nguyễn Minh Tài",
        "student_id": "B22DCCN704",
        "role": "assistant, chat, notification",
        "scope": (
            "assistant (SSE, RAG shop_id, cài đặt AI riêng, 7 công cụ JWT, 4 lớp guardrail, Báo cáo AI, "
            "eval 109 & 51 injection mock); chat (WebSocket Redis); notification (email, Web Push, DLQ)."
        ),
        "weight": "20%",
    },
    {
        "stt": "5",
        "name": "Phạm Ngọc Tân",
        "student_id": "B22DCCN716",
        "role": "gateway, hạ tầng, giám sát & aiops",
        "scope": (
            "Gateway (rate limit, RBAC, OTel); AIOps Rust (z-score/EWMA, RCA, dry-run); "
            "Prometheus/Loki/Tempo/Grafana (5 dashboard); 14 Helm (kind), prod Compose, make demo, k6, 5 chaos."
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
