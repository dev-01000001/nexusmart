"""
Cấu hình trung tâm cho Báo cáo Đồ án Tốt nghiệp NexusMart.
Chỉ cần chỉnh sửa file này để cập nhật thông tin trang bìa, danh sách thành viên,
giảng viên hướng dẫn hoặc cấu hình định dạng toàn quyển.
"""

from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
ASSETS_DIR = BASE_DIR / "assets"
COVER_FRAME_PNG = ASSETS_DIR / "cover_frame.png"
COVER_LOGO_PNG = ASSETS_DIR / "cover_logo_ptit.png"
DIAGRAMS_SVG_DIR = BASE_DIR / "diagrams" / "svg"
DIAGRAMS_PNG_DIR = BASE_DIR / "diagrams" / "png"
OUTPUT_DOCX = BASE_DIR / "Quyen_DATN_NexusMart_TS_Le_Van_Vinh.docx"

# --- Thông tin bìa (chuẩn PTIT - dễ dàng điền/sửa tại một chỗ) ---
UNIVERSITY_NAME = "HỌC VIỆN CÔNG NGHỆ BƯU CHÍNH VIỄN THÔNG"
FACULTY_NAME = "KHOA CÔNG NGHỆ THÔNG TIN 1"
REPORT_TYPE = "ĐỒ ÁN TỐT NGHIỆP ĐẠI HỌC"

THESIS_TITLE = (
    "XÂY DỰNG NỀN TẢNG THƯƠNG MẠI ĐIỆN TỬ ĐA CỬA HÀNG "
    "THEO KIẾN TRÚC MICROSERVICE, TÍCH HỢP TRỢ LÝ AI "
    "VÀ GIÁM SÁT THÔNG MINH (AIOPS)"
)

ADVISOR_NAME = "TS. Lê Văn Vịnh"
REVIEWER_NAME = "………………………………………"
COHORT_NAME = "2022-2027"
TRAINING_SYSTEM = "ĐẠI HỌC CHÍNH QUY"
MAJOR_NAME = "Công nghệ thông tin"
ACADEMIC_YEAR = "Hà Nội – 12/2026"
SHORT_GROUP_FOOTER = "Nhóm SV: Tiệp, Thái, Tuấn, Tài, Tân"

# Bảng phân công 5 thành viên (khớp đặc tả và phân công thực tế trong repo)
GROUP_MEMBERS = [
    {
        "stt": "1",
        "name": "Thân Văn Tiệp (Trưởng nhóm)",
        "student_id": "B22DCCN728",
        "role": "Giao diện web, product, search",
        "scope": (
            "Next.js 15 (67 trang): website 8 mẫu và trình thiết kế, Kênh Người Bán (cài đặt Trợ lý AI), "
            "Trang quản trị 6 vai trò; product (SKU, optimistic locking, CSV, từ cấm); "
            "search (Meilisearch + pgvector RRF); 1.617 unit web."
        ),
        "weight": "20%",
    },
    {
        "stt": "2",
        "name": "Bùi Thiên Thái",
        "student_id": "B22DCCN776",
        "role": "BFF, gateway, user",
        "scope": (
            "BFF Next.js (263 route /api/*, phân giải Host, cookie HttpOnly, refresh token xoay vòng, "
            "chống CSRF, ánh xạ lỗi; 97 E2E web); Gateway (rate limit, RBAC, OTel); "
            "user (Argon2id, Ed25519 JWT, 6 vai trò/56 quyền, Nhật ký, OTP, tên miền)."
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
        "role": "hạ tầng, giám sát & aiops",
        "scope": (
            "AIOps Rust (z-score/EWMA, RCA, dry-run); "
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
