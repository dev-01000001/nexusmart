"""
CHƯƠNG V. ĐÁNH GIÁ KẾT QUẢ VÀ HƯỚNG PHÁT TRIỂN + PHẦN CUỐI QUYỂN (đúng khung templates.md):
5.1. Mức độ hoàn thành mục tiêu và chức năng
5.2. Đánh giá kết quả kỹ thuật và số liệu thực nghiệm chính
5.3. Hạn chế và các phần chưa hoàn thiện
5.4. Hướng phát triển
PHẦN CUỐI QUYỂN:
- Kết luận
- Tài liệu tham khảo
- Phụ lục A: Danh mục đầy đủ 100 Use Case và trạng thái cài đặt thực tế (trích trực tiếp từ docs/spec.md)
- Phụ lục B: Danh sách Endpoint REST, gRPC và 09 nhóm sự kiện NATS JetStream
- Phụ lục C: Tổng hợp 11 CSDL và 137 tệp Migration SQL theo dịch vụ
- Phụ lục D: Hướng dẫn cài đặt, chạy thử hệ thống và thực thi kiểm thử
"""

from __future__ import annotations

import re
from pathlib import Path

from docx import Document

from docx_helpers import (
    add_bullet,
    add_callout,
    add_chapter_heading,
    add_code_block,
    add_front_heading,
    add_h2,
    add_numbered_item,
    add_para,
    add_styled_table,
)


def _load_100_usecases_from_spec() -> list[tuple[str, str, str, str, str, str]]:
    """
    Đọc trực tiếp 100 Use Case từ docs/spec.md và gắn trạng thái 3 mức
    (Đủ / Một phần / Chưa có) theo docs/research/on-dinh-dong-goi/ma-tran-luong.md.
    """
    spec_path = Path(__file__).resolve().parents[3] / "docs" / "spec.md"
    if not spec_path.exists():
        return []

    status_overrides = {
        # --- 8 Use Case Chưa có (đều mức Thấp, không bắt buộc theo đặc tả) ---
        "UC-A08": "Chưa có (Thấp; đã bỏ sàn chung)",
        "UC-A16": "Chưa có (Thấp; chưa có chấm điểm rủi ro)",
        "UC-AI08": "Chưa có (Thấp; chưa tìm bằng ảnh)",
        "UC-B24": "Chưa có (Thấp; chưa có báo cáo từ người mua)",
        "UC-B27": "Chưa có (Thấp; chưa xóa TK/xuất dữ liệu)",
        "UC-PAY08": "Chưa có (Thấp; chưa xuất biên nhận)",
        "UC-S14": "Chưa có (Thấp; 1 tài khoản/cửa hàng)",
        "UC-S16": "Chưa có (Thấp; chỉ xem tóm tắt AI)",
        # --- 27 Use Case Một phần (9 Cao, 10 Trung bình, 8 Thấp) ---
        # Mức Cao (9)
        "UC-B06": "Một phần (thiếu VNPay/MoMo; mã lỗi hủy checkout)",
        "UC-B15": "Một phần (site chỉ dùng mã shop, không dùng mã/xu sàn)",
        "UC-B20": "Một phần (bỏ trang chủ sàn; gợi ý chưa cá nhân hóa)",
        "UC-PAY01": "Một phần (mock; chưa hủy link PayOS; SSE 1 tiến trình)",
        "UC-PAY06": "Một phần (watchdog order chưa hỏi lại VietQR/hủy PayOS)",
        "UC-SHIP01": "Một phần (chưa lưu mã hãng trên địa chỉ; seller thiếu quy đổi)",
        "UC-SHIP02": "Một phần (mock; chưa tính kích thước; UI chưa báo ngoài vùng)",
        "UC-OPS02": "Một phần (cục bộ; chưa tự bật bảo trì khi deploy)",
        "UC-OPS05": "Một phần (chỉ kind, workflow_dispatch; CI/CD tách rời)",
        # Mức Trung bình (10)
        "UC-A04": "Một phần (UI bảng phẳng, thiếu đổi danh mục cha)",
        "UC-AI11": "Một phần (thiếu chat FAQ trên seller và trang slug gốc)",
        "UC-AI12": "Một phần (chưa ép luật cứng chuyển người cho ca tiền ở LLM thật)",
        "UC-B23": "Một phần (UI tài khoản thiếu lọc theo nhóm thông báo)",
        "UC-PAY03": "Một phần (chỉ nhập CSV tay, chưa tự kéo API hãng)",
        "UC-PAY04": "Một phần (ZaloPay timeout chưa tự chuyển rà soát tay)",
        "UC-SHIP05": "Một phần (GHN bỏ ngày hẹn; quá 3 lần chưa tự hoàn)",
        "UC-SHIP06": "Một phần (kích thước mặc định chưa áp vào tính phí/vận đơn)",
        "UC-SHIP07": "Một phần (đã lấy chưa tự hoàn; hủy lỗi chưa báo admin)",
        "UC-OPS06": "Một phần (rollback không hồi phục chưa tự gọi RCA)",
        # Mức Thấp (8)
        "UC-A10": "Một phần (có lọc từ cấm & log; thiếu điểm phạt/khiếu nại)",
        "UC-AI07": "Một phần (gợi ý tĩnh; thiếu cá nhân hóa theo lịch sử)",
        "UC-AI09": "Một phần (4 nhóm gợi ý chính định tuyến xác định)",
        "UC-B13": "Một phần (yêu thích lưu trình duyệt; chưa báo giảm giá)",
        "UC-B18": "Một phần (chưa có UI xu, thưởng đánh giá và hạn dùng)",
        "UC-OPS04": "Một phần (dry-run; thiếu kiểm sau 5p; log lưu RAM)",
        "UC-S08": "Một phần (không khóa trước tồn Flash Sale lúc duyệt)",
        "UC-S11": "Một phần (thiếu trang tổng hợp, giao trễ, điểm phạt)",
        # --- Một số Use Case Đủ có lưu ý chế độ mock / môi trường ---
        "UC-B07": "Đủ (VietQR/ZaloPay chạy mock)",
        "UC-B11": "Đủ (Google OAuth tắt trên prod)",
        "UC-AI01": "Đủ (prod Anthropic; cục bộ & embed mock)",
        "UC-AI02": "Đủ (RRF; embedding chạy mock)",
        "UC-AI05": "Đủ (prod Anthropic; cục bộ mock)",
        "UC-AI06": "Đủ (prod Anthropic; cục bộ mock)",
        "UC-AI10": "Đủ (prod Anthropic; cục bộ mock)",
        "UC-AI13": "Đủ (eval 109+51 mới chấm mock)",
        "UC-OPS01": "Đủ (chạy cục bộ make obs-up)",
        "UC-OPS03": "Đủ (cục bộ make obs-up; RCA mock)",
        "UC-OPS07": "Đủ (cục bộ make obs-up)",
        "UC-OPS08": "Đủ (đo sống 5/5 trên Compose)",
        "UC-OPS09": "Đủ (pg_dump đã drill; PITR chưa drill)",
        "UC-PAY05": "Đủ (có số dư có thể rút; chi hộ mock)",
        "UC-PAY07": "Đủ (cổng thanh toán chạy mock)",
        "UC-SHIP03": "Đủ (đơn vị vận chuyển chạy mock)",
        "UC-SHIP04": "Đủ (HMAC 300s + polling dự phòng)",
    }

    rows: list[tuple[str, str, str, str, str, str]] = []
    text = spec_path.read_text(encoding="utf-8", errors="replace")
    for line in text.splitlines():
        if not re.match(r"^\|\s*UC-[A-Z]+\d+\s*\|", line):
            continue
        parts = [p.strip() for p in line.strip().strip("|").split("|")]
        if len(parts) < 11:
            continue
        uc_id = parts[0]
        group = parts[1]
        name = parts[2]
        services = parts[9]
        priority = parts[10]
        status = status_overrides.get(uc_id, "Đủ")
        rows.append((uc_id, group, name, services, priority, status))
    return rows


def build_chapter_5_and_ending(doc: Document) -> None:
    # ==================================================================
    # CHƯƠNG V. ĐÁNH GIÁ KẾT QUẢ VÀ HƯỚNG PHÁT TRIỂN
    # ==================================================================
    add_chapter_heading(doc, "CHƯƠNG V. ĐÁNH GIÁ KẾT QUẢ VÀ HƯỚNG PHÁT TRIỂN", page_break=True)

    # 5.1
    add_h2(doc, "5.1. Mức độ hoàn thành mục tiêu và chức năng")
    add_para(
        doc,
        "Đối chiếu 100 Use Case đặc tả (36 Cao, 45 Trung bình, 19 Thấp) với bản phát hành v1.0.2 đạt "
        "65 Đủ, 27 Một phần và 8 Chưa có. Mức Cao gồm 27 Đủ / 9 Một phần (0 Chưa có); Trung bình gồm "
        "35 Đủ / 10 Một phần (0 Chưa có); Thấp gồm 3 Đủ (UC-AI06, UC-PAY05, UC-S12), 8 Một phần và "
        "8 Chưa có (đặc tả không bắt buộc mức Thấp). Bảng 5.1 tổng hợp theo 07 nhóm (khớp Bảng 1.2 "
        "và Phụ lục A).",
    )
    add_styled_table(
        doc,
        headers=["Nhóm phân hệ", "Tổng", "Đủ", "Một phần", "Chưa có", "Hiện trạng chính"],
        rows=[
            ["Người mua (UC-B)", "27", "19", "6", "2", "23 trang site, tìm kiếm, đặt/trả hàng, hoàn phụ phí; thiếu B24, B27."],
            ["Người bán (UC-S)", "18", "14", "2", "2", "25 trang seller, 8 mẫu site, Tài chính, cài AI; thiếu S14, S16."],
            ["Quản trị (UC-A)", "16", "12", "2", "2", "11 trang admin, 6 vai trò/56 quyền, duyệt 2 người; thiếu A08, A16."],
            ["Thanh toán (UC-PAY)", "8", "3", "4", "1", "Sổ cái kép Rust VND, hoàn phụ phí, rút trừ nợ; mock; thiếu PAY08."],
            ["Vận chuyển (UC-SHIP)", "8", "3", "5", "0", "34 tỉnh/3.321 xã, quy đổi 63 tỉnh, Carrier mock; thiếu kích thước."],
            ["Trợ lý AI (UC-AI)", "14", "9", "4", "1", "RAG theo shop, 7 công cụ JWT, guardrail 51/51; thiếu AI08."],
            ["Vận hành (UC-OPS)", "9", "5", "4", "0", "OTel, 5 dashboard, 14 Helm (kind), AIOps dry-run; cục bộ."],
            ["Tổng cộng", "100", "65", "27", "8", "65 Đủ, 27 Một phần, 8 Chưa có (cả 8 mức Thấp, không bắt buộc)."],
        ],
        col_widths=[3.4, 0.9, 0.9, 1.4, 1.3, 8.1],
        table_num="5.1",
        caption="Tổng hợp mức độ hoàn thành 100 Use Case theo 07 nhóm phân hệ",
        font_size=10.0,
        align_cols=["L", "C", "C", "C", "C", "L"],
    )

    # 5.2
    add_h2(doc, "5.2. Đánh giá kết quả kỹ thuật và số liệu thực nghiệm chính")
    add_para(
        doc,
        "Từ các kết quả kiểm thử ở Chương IV, nhóm rút ra 05 nhận xét kỹ thuật chính:",
    )
    add_bullet(
        doc,
        "11 dịch vụ Go thuận lợi phát triển nghiệp vụ, còn 02 dịch vụ Rust đảm nhận tài chính và giám sát: "
        "payment tính tiền bằng số nguyên int64 VND (coverage 87,54% trên PG thật) và aiops dùng 20,83 MiB "
        "RAM khi chạy nền (đo 21/11/2026).",
        bold_prefix="Kết hợp Go và Rust: ",
    )
    add_bullet(
        doc,
        "Khóa lạc quan, Redis Lua, sổ cái ghi kép và Outbox/DLQ giữ nhất quán trong các phép thử: "
        "100/100 suất Flash Sale không bán vượt, lặp 10 lần webhook chỉ ghi 01 bút toán, hoàn đúng từng "
        "khoản phụ phí, chặn duyệt rút tiền khi nợ phí vượt khả dụng và đồng bộ tìm kiếm ~0,37 s (21/11).",
        bold_prefix="Nhất quán tồn kho và tài chính: ",
    )
    add_bullet(
        doc,
        "Declarative Theme JSON v2 cùng BFF tách theo Host cho phép 14 cửa hàng dùng 08 mẫu giao diện "
        "riêng, chặn 11/11 payload XSS/SSRF/SVG và đạt 97/97 ca E2E web về cô lập cookie và dữ liệu.",
        bold_prefix="Tùy biến và cô lập đa cửa hàng: ",
    )
    add_bullet(
        doc,
        "07 công cụ Trợ lý AI chuyển tiếp JWT người dùng (không có khóa đặc quyền), bộ lọc chặn 51/51 "
        "ca prompt injection (mock), tách hỏi thử khỏi thống kê và áp hạn mức ngày; ranh giới phân quyền "
        "giữ nguyên khi chạy mô hình Anthropic thật trên môi trường vận hành.",
        bold_prefix="Trợ lý AI chạy bằng JWT người dùng: ",
    )
    add_bullet(
        doc,
        "Bộ kiểm thử nhiều tầng bản v1.0.2 đạt nhất quán (11/11 test-db 0 skip, 481 E2E, 97/97 E2E web, "
        "1.617 unit web, 90/90 ui-flows, coverage 78,6%–87,54%, 0 P0/P1 mở) và dự án dựng lại được từ "
        "kho mã sạch bằng make demo trong 10 phút 49 giây (có cache).",
        bold_prefix="Kiểm chứng nhiều tầng và dựng lại độc lập: ",
    )

    # 5.3
    add_h2(doc, "5.3. Hạn chế và các phần chưa hoàn thiện")
    add_para(
        doc,
        "Ở bản phát hành v1.0.2 còn 06 hạn chế chính cần nêu rõ:",
    )
    add_numbered_item(
        doc,
        "1.",
        "Trên cả cục bộ lẫn prod (https://nexusmartai.store), VietQR, Ví ZaloPay, GHN/GHTK, chi hộ ngân "
        "hàng, Cloudflare DNS và embedding đều chạy mock; Google OAuth đang tắt (chưa thử tài khoản thật, "
        "chưa có gỡ liên kết). Prod chỉ dùng Anthropic thật và SMTP Resend thật. Trước khi bật tích hợp "
        "thật cần đóng các điều kiện bảo mật mở (đối khớp webhook theo mã đơn đã ký, chuẩn hóa mã giao "
        "dịch, tách khóa HMAC theo từng đơn vị vận chuyển, loại trừ đặt lại mật khẩu và mã chuyển phiên "
        "khỏi tên miền riêng).",
        bold_prefix="Tích hợp bên ngoài còn mock và Google OAuth tắt: ",
    )
    add_numbered_item(
        doc,
        "2.",
        "109/109 ca eval RAG, 51/51 ca prompt injection và TTFT 46,43 ms mới chấm ở LLM_MODE=mock và "
        "EMBEDDING_MODE=mock, chưa chấm trên mô hình Anthropic thật nên chưa đo được chất lượng diễn đạt "
        "hay độ trễ thực tế của LLM.",
        bold_prefix="Bộ eval Trợ lý AI chưa chấm trên mô hình thật: ",
    )
    add_numbered_item(
        doc,
        "3.",
        "Prod chạy Docker Compose trên một máy chủ sau Cloudflare Tunnel; stack giám sát và aiops (mặc "
        "định dry-run) chỉ chạy cục bộ qua make obs-up. 14 Helm chart mới kiểm trên kind, chưa triển khai "
        "K8s đám mây có TLS wildcard tự động hay diễn tập PITR. Ở tải đặt hàng 200 VU tắt rate limit trên "
        "01 bản sao, checkout p95 đạt 7.946 ms và 0,23% lỗi 5xx do tranh chấp khóa lạc quan trên SKU nóng.",
        bold_prefix="Vận hành một máy chủ, K8s chưa chạy prod và giới hạn tải 200 VU: ",
    )
    add_numbered_item(
        doc,
        "4.",
        "8 Use Case mức Thấp chưa cài đặt (UC-A08 đã bỏ sàn chung, UC-A16, UC-AI08, UC-B24, UC-B27, "
        "UC-PAY08, UC-S14, UC-S16) và 27 Use Case đạt một phần (xem phần thiếu ở Phụ lục A, như phí vận "
        "chuyển chưa xét kích thước, chưa gọi hủy liên kết PayOS khi hết hạn, danh mục dạng bảng phẳng).",
        bold_prefix="8 Use Case Thấp chưa cài và 27 Use Case một phần: ",
    )
    add_numbered_item(
        doc,
        "5.",
        "(a) Nội bộ dùng chung tài khoản PostgreSQL, NATS chưa bật xác thực/TLS/ACL, gRPC nội bộ và SSE "
        "thanh toán chưa kiểm thu hồi jti, /metrics ở Gateway chưa xác thực; (b) trả hàng kẹt đang hoàn "
        "quá 24 giờ mới ghi cảnh báo, còn cửa sổ tranh chấp đồng thời lúc chốt hoàn nếu chạy đa bản sao "
        "order hoặc hoàn thủ công chen ngang, cùng ca biên chi hộ thất bại/đối soát COD đơn hủy/xác nhận "
        "chuyển bù đồng thời; (c) bộ lọc luồng AI có thể tách giá trị sau biến môi trường (lọc toàn văn "
        "vẫn che), cửa hàng > 500 SP dùng danh sách cắt gọn tra thuộc tính phụ và tab Trả hàng/Hoàn tiền "
        "ở Kênh Người Bán còn lỗi đè chữ nhỏ ở khổ 1440 px.",
        bold_prefix="Tồn đọng kỹ thuật ở hạ tầng nội bộ, biên hoàn tiền và giao diện: ",
    )
    add_numbered_item(
        doc,
        "6.",
        "11 dịch vụ Go đang dùng Go 1.22 (đã hết thời gian hỗ trợ bảo mật), cần nâng lên bản còn duy trì.",
        bold_prefix="Phiên bản Go 1.22 hết vòng đời hỗ trợ: ",
    )

    # 5.4
    add_h2(doc, "5.4. Hướng phát triển")
    add_para(
        doc,
        "Từ 06 hạn chế trên, hướng phát triển tiếp theo chia thành 03 giai đoạn:",
    )
    add_bullet(
        doc,
        "Nâng Go lên bản còn hỗ trợ; chạy lại 109 ca eval và 51 ca prompt injection trên Anthropic thật; "
        "thêm lease chốt hoàn tiền, leo thang kẹt quá 24 giờ và sửa các ca biên sổ cái/giao diện; đóng "
        "điều kiện bảo mật chặn bật tích hợp thật (PayOS, ZaloPay, GHN/GHTK, Cloudflare DNS, Google OAuth); "
        "chỉnh pgxpool, thêm backoff rồi đo lại kịch bản đặt hàng 200 VU.",
        bold_prefix="Ngắn hạn: ",
    )
    add_bullet(
        doc,
        "Tách 11 tài khoản PostgreSQL quyền tối thiểu (không SUPERUSER); bật xác thực/TLS/ACL trên NATS; "
        "kiểm thu hồi jti ở gRPC nội bộ, SSE thanh toán và bảo vệ /metrics; triển khai 14 Helm chart kèm "
        "giám sát/aiops lên K8s đám mây với TLS tự động (cert-manager), HPA và diễn tập PITR.",
        bold_prefix="Trung hạn: ",
    )
    add_bullet(
        doc,
        "Bổ sung các Use Case chưa cài (nhân viên cửa hàng, trả lời đánh giá, báo cáo vi phạm, phát hiện "
        "gian lận, xóa tài khoản/xuất dữ liệu, tìm bằng ảnh, xuất biên nhận); cá nhân hóa gợi ý trong "
        "phạm vi từng cửa hàng; mở rộng AIOps gắn sự cố với bản phát hành và rollback có kiểm soát.",
        bold_prefix="Dài hạn: ",
    )

    # ==================================================================
    # PHẦN CUỐI QUYỂN – KẾT LUẬN
    # ==================================================================
    add_front_heading(doc, "KẾT LUẬN", page_break=True, in_toc=True)
    add_para(
        doc,
        "Nhóm đã hoàn thành đồ án tốt nghiệp NexusMart — nền tảng thương mại điện tử đa cửa hàng theo kiến "
        "trúc microservice tích hợp Trợ lý AI và giám sát AIOps. Mỗi cửa hàng vận hành trên website riêng "
        "theo tên miền phụ hoặc tên miền riêng, dùng chung hạ tầng giao dịch nhưng tách biệt dữ liệu theo "
        "cửa hàng.",
    )
    add_para(
        doc,
        "Tại bản phát hành v1.0.2, hệ thống gồm 13 dịch vụ backend (11 Go, 2 Rust), 11 CSDL PostgreSQL "
        "(137 tệp migration), 11 tệp Protobuf (293 RPC) và ứng dụng web Next.js 15 (67 trang, 263 BFF "
        "route), đạt 65/100 Use Case Đủ, 27 Một phần và 8 Chưa có (đều mức Thấp). Trên mã nguồn 593ec39a "
        "(15/12/2026), các bộ kiểm thử đều đạt: make up/lint rc=0, make test (122 gói Go, 399 Rust), "
        "make test-db 11/11 dịch vụ 0 skip, make e2e (73 tệp, 122 bài cấp trên + 359 kiểm thử con: 481 "
        "đạt, 0 lỗi, 1 bỏ qua có chủ đích), make e2e-web 25 tệp 97/97, unit web 1.617/1.617, ui-flows "
        "90/90, eval AI 109/109 và prompt injection 51/51 (mock), coverage 78,6%–87,54% ở 03 dịch vụ lõi "
        "và 0 lỗ hổng P0/P1 mở; dựng lại độc lập bằng make demo.",
    )
    add_para(
        doc,
        "Các giới hạn đã nêu ở Mục 5.3 (tích hợp thanh toán/vận chuyển/DNS/embedding còn mock, eval chưa "
        "chấm trên mô hình thật, prod chạy Docker Compose một máy chủ, K8s mới kiểm cục bộ, đặt hàng 200 "
        "VU tắt rate limit trên 01 bản sao chưa đạt) là cơ sở phát triển tiếp theo Mục 5.4 trên nền hợp "
        "đồng gRPC, 13 ADR và bộ kiểm thử tự động hiện có.",
    )

    # ==================================================================
    # TÀI LIỆU THAM KHẢO
    # ==================================================================
    add_front_heading(doc, "TÀI LIỆU THAM KHẢO", page_break=True, in_toc=True)
    refs = [
        "Chris Richardson (2018), Microservices Patterns: With examples in Java, Manning Publications (tham khảo mẫu kiến trúc Database-per-Service, Orchestration Saga và Transactional Outbox).",
        "Martin Kleppmann (2017), Designing Data-Intensive Applications: The Big Ideas Behind Reliable, Scalable, and Maintainable Systems, O'Reilly Media.",
        "Sam Newman (2021), Building Microservices: Designing Fine-Grained Systems (2nd Edition), O'Reilly Media.",
        "Gordon V. Cormack, Charles L. A. Clarke, Stefan Buettcher (2009), \"Reciprocal Rank Fusion outperforms Condorcet and individual Rank Learning Methods\", Proceedings of the 32nd International ACM SIGIR Conference.",
        "OWASP Foundation (2023), OWASP API Security Top 10 – 2023 (BOLA/IDOR, Broken Authentication, SSRF) và OWASP Top 10 for Large Language Model Applications (LLM01 Prompt Injection, LLM06 Excessive Agency).",
        "IETF RFC 9106 (2021), Argon2 Memory-Hard Function for Password Hashing and Proof-of-Work Applications.",
        "IETF RFC 8032 (2017) & RFC 7519 (2015), Edwards-Curve Digital Signature Algorithm (EdDSA / Ed25519) và JSON Web Token (JWT).",
        "W3C Recommendation (2023), Web Content Accessibility Guidelines (WCAG) 2.1 / 2.2 (tỷ lệ tương phản AA >= 4,5:1) và W3C Trace Context (traceparent).",
        "Thủ tướng Chính phủ (2025), Quyết định số 19/2025/QĐ-TTg về ban hành Bảng danh mục và mã số các đơn vị hành chính Việt Nam (cấu trúc 34 tỉnh/thành phố và 3.321 đơn vị hành chính cấp xã).",
        "Go Team, Go 1.22 Documentation & gRPC-Go Official Guide, https://go.dev/doc/ và https://grpc.io/docs/languages/go/.",
        "Rust Foundation, Tokio Asynchronous Runtime, Axum Web Framework, Tonic gRPC & SQLx Documentation, https://docs.rs/.",
        "Vercel, Next.js 15 App Router & Middleware Documentation, https://nextjs.org/docs.",
        "PostgreSQL Global Development Group, PostgreSQL 16 Documentation & pgvector HNSW Index Guide, https://www.postgresql.org/docs/16/ và https://github.com/pgvector/pgvector.",
        "Meilisearch, Meilisearch Documentation (Vietnamese Tokenization, Filtering & Faceted Search), https://www.meilisearch.com/docs.",
        "Synadia / CNCF, NATS JetStream Documentation (Streams, Consumers, Deduplication & Dead-Letter Patterns), https://docs.nats.io/.",
        "Redis Ltd., Redis 7 Documentation (Scripting with Lua, Pub/Sub & Rate Limiting Patterns), https://redis.io/docs/.",
        "CNCF OpenTelemetry, Prometheus, Grafana Loki & Grafana Tempo Documentation, https://opentelemetry.io/docs/ và https://grafana.com/docs/.",
        "CNCF Kubernetes & Helm Documentation, HorizontalPodAutoscaler, RollingUpdate Strategy & Chart Best Practices, https://kubernetes.io/docs/ và https://helm.sh/docs/.",
    ]
    for idx, ref in enumerate(refs, start=1):
        add_numbered_item(doc, f"[{idx}]", ref)

    # ==================================================================
    # PHỤ LỤC
    # ==================================================================
    add_front_heading(doc, "PHỤ LỤC", page_break=True, in_toc=True)

    # PHỤ LỤC A: 100 Use Cases trích thẳng từ docs/spec.md
    add_h2(doc, "Phụ lục A. Ma trận tổng hợp 100 Use Case và trạng thái cài đặt thực tế")
    add_para(
        doc,
        "Bảng PL.1 liệt kê 100 Use Case từ docs/spec.md đối chiếu mã nguồn bản v1.0.2 (15/12/2026): "
        "65 Đủ, 27 Một phần (ghi ngắn phần thiếu) và 8 Chưa có (đều mức Thấp).",
    )
    uc_rows = _load_100_usecases_from_spec()
    if uc_rows:
        add_styled_table(
            doc,
            headers=["Mã UC", "Phân hệ", "Tên Use Case", "Dịch vụ liên quan", "Ưu tiên", "Trạng thái thực tế"],
            rows=uc_rows,
            col_widths=[1.75, 1.85, 4.15, 2.55, 1.35, 4.35],
            table_num="PL.1",
            caption=f"Danh mục đầy đủ {len(uc_rows)} Use Case của hệ thống NexusMart và trạng thái triển khai",
            font_size=9.5,
            align_cols=["L", "C", "L", "L", "C", "L"],
        )
    else:
        add_para(doc, "Không tìm thấy tệp docs/spec.md để trích xuất danh mục 100 Use Case.", italic=True)

    # PHỤ LỤC B: Danh mục API REST, gRPC và Sự kiện NATS trọng yếu
    doc.add_page_break()
    add_h2(doc, "Phụ lục B. Danh mục Endpoint REST, gRPC và sự kiện NATS JetStream")
    add_para(
        doc,
        "Bảng PL.2 tóm tắt các nhóm REST tại API Gateway (:8080, tiền tố /api/v1/* và /webhooks/*), phía "
        "trước là 263 BFF route; nội bộ dùng 11 tệp .proto với 293 RPC (user 84, product 42, order 32, "
        "payment 28, promotion 28, assistant 26, chat 17, shipping 15, search 8, notification 7, cart 6). "
        "Bảng PL.3 liệt kê 09 nhóm subject stream NEXUSMART và NEXUSMART_DLQ.",
    )
    add_styled_table(
        doc,
        headers=["Nhóm miền API", "Endpoint REST trọng yếu tại Gateway", "Dịch vụ gRPC/HTTP"],
        rows=[
            [
                "Xác thực & Phiên",
                "POST /api/v1/auth/{register,verify-otp,login,refresh,logout,google,forgot-password,reset-password}; /users/me/sessions; /users/me/{email,phone}/{otp,verify}",
                "user (:50051)",
            ],
            [
                "Website & Thiết kế",
                "GET /api/v1/sites/by-host, /site-templates; GET/PUT /seller/site/draft; POST /seller/site/{apply-template,publish,rollback}; /seller/site/{domains,pages}",
                "user (:50051)",
            ],
            [
                "Sản phẩm & Tìm kiếm",
                "GET /api/v1/search, /search/suggest, /products/{id}; GET/POST /seller/products; POST /seller/products/import; /seller/collections",
                "search (:50059)\nproduct (:50052)",
            ],
            [
                "Giỏ & Khuyến mãi",
                "GET/POST/PATCH/DELETE /api/v1/cart/items, /cart/selection; GET /vouchers, /flash-sales; POST /promotions/preview; /seller/discount-programs",
                "cart (:50053)\npromotion (:50054)",
            ],
            [
                "Đặt hàng & Trả hàng",
                "POST /api/v1/checkout (Idempotency-Key); GET/PATCH /orders/{id}/address; POST /orders/{id}/{cancel,confirm-received,return}; /returns/{id}/escalate; /seller/orders/batch-ship",
                "order (:50055)",
            ],
            [
                "Thanh toán & Sổ cái",
                "GET/POST /api/v1/payments/{id}[/retry], /payments/{id}/events (SSE); POST /webhooks/{vietqr,zalopay,payment}; /seller/{balance,ledger,payouts}; /admin/reconciliation/*",
                "payment Rust\n(:50056 / :8086)",
            ],
            [
                "Vận chuyển 34 tỉnh",
                "GET /api/v1/shipping/provinces[/{code}/wards]; POST /shipping/{addresses/map-legacy,calculate-fee}; POST /seller/orders/{id}/ship; /shipping/labels/{tracking_code}; POST /webhooks/shipping/{carrier}",
                "shipping (:50057)",
            ],
            [
                "Tin nhắn & Trợ lý AI",
                "POST /api/v1/chat/ws-ticket, WS /chat/ws, /chat/conversations; POST /assistant/chat (SSE), /assistant/{handoff,feedback}; /seller/assistant/profile; /admin/support-tickets",
                "chat (:50060/:8090)\nassistant (:50061/:8091)",
            ],
            [
                "Thông báo & Quản trị",
                "GET /api/v1/notifications[/preferences,/push/subscriptions]; /admin/{users,shops,products,banned-keywords,audit-logs}; /admin/shops/{id}/suspend; /admin/approvals/{shop,refund}/{id}/decide",
                "notification (:50058)\nuser / product / order",
            ],
        ],
        col_widths=[2.9, 9.6, 3.5],
        table_num="PL.2",
        caption="Danh mục các nhóm Endpoint REST trọng yếu tại API Gateway và dịch vụ xử lý",
        font_size=9.5,
        align_cols=["L", "L", "L"],
    )

    add_styled_table(
        doc,
        headers=["Subject NATS", "Phát (Outbox/TT)", "Tiêu thụ (Idempotent)", "Sự kiện tiêu biểu"],
        rows=[
            ["user.>", "user (outbox + TT OTP)", "notification, product, promotion, search", "user.registered, password_reset_requested, password_changed, email_changed, shop_reviewed, shop_status_changed"],
            ["product.>", "product (outbox)", "search, notification", "product.upserted, product.deleted, product.category_updated, product.reviewed, product.stock_changed"],
            ["order.>", "order (outbox)", "notification, promotion, payment, shipping", "order.created, confirmed, preparing, shipped, delivered, completed, cancelled, returned, return_updated, address_updated"],
            ["payment.>", "payment Rust (outbox)", "order, notification", "payment.succeeded, failed, expired, refunded, refund_settled, refund_rejected, reconciliation.resolved, payout_decided"],
            ["shipment.>", "shipping (outbox)", "order, notification", "shipment.updated (FORWARD/RETURN), shipment.create_failed"],
            ["promotion.>", "promotion (outbox/job)", "search, notification", "promotion.shop_discount_changed (search), promotion.voucher_expiring (notification)"],
            ["assistant.>", "assistant (outbox)", "notification", "assistant.handoff.created, assistant.handoff.assigned, assistant.handoff.closed"],
            ["review.>", "product (outbox)", "assistant", "review.created (tóm tắt đánh giá AI, UC-AI05)"],
            ["chat.>", "chat (outbox)", "notification", "chat.message_created (khi người nhận ngoại tuyến, UC-B14)"],
            ["NEXUSMART_DLQ (dlq.>)", "Consumer lỗi", "Vận hành / Kiểm toán", "Thông điệp quá lượt thử/sai định dạng (kèm dead_letter_events); notification che OTP/SĐT."],
        ],
        col_widths=[2.9, 2.9, 3.6, 6.6],
        table_num="PL.3",
        caption="09 nhóm subject NATS JetStream (stream NEXUSMART) và hàng đợi lỗi NEXUSMART_DLQ",
        font_size=9.5,
        align_cols=["L", "L", "L", "L"],
    )

    # PHỤ LỤC C: Tổng hợp 11 CSDL và 137 Migration
    add_h2(doc, "Phụ lục C. Phân bổ 137 tệp migration SQL trên 11 cơ sở dữ liệu")
    add_para(
        doc,
        "11 dịch vụ có trạng thái (10 CSDL trên postgres và search_db trên search-postgres/pgvector) dùng "
        "137 tệp SQL forward-only tự áp dụng khi khởi động (Bảng PL.4).",
    )
    add_styled_table(
        doc,
        headers=["Dịch vụ / CSDL", "Thư mục migration", "Số tệp", "Các bảng và cột chính"],
        rows=[
            ["user (user_db)", "services/user/migrations/", "21", "users, refresh_tokens (expires_cap_at), shops, addresses 34 tỉnh, audit_logs, sites/versions/domains/pages, bank_accounts, violations, followers, outbox."],
            ["product (product_db)", "services/product/migrations/", "17", "categories, fee_schedules, products, skus, stock_reservations/history, reviews, banned_keywords, product_import_jobs/rows, shop_collections, outbox/dlq."],
            ["order (order_db)", "services/order/migrations/", "28", "checkout_groups, orders (compensation_refund_legs_json), order_items, timeline, return_requests (buyer_fee_withheld_vnd, refund_legs_json), address_changes (surcharge_refund_done), rollups, outbox/dlq."],
            ["payment (payment_db)", "services/payment/migrations/", "25", "ledger_accounts/transactions/entries, payments, allocations, webhook_events, refunds, reconciliation_queue/runs/items (topup), seller_payouts, fee/method configs, outbox/dlq."],
            ["shipping (shipping_db)", "services/shipping/migrations/", "12", "provinces (34), wards (3.321), legacy_address_mappings, shipments/events, webhook_events, shop_shipping_settings, carrier_configs, fallback_rates, create_jobs, outbox/dlq."],
            ["promotion (promotion_db)", "services/promotion/internal/store/migrations/", "8", "vouchers, user_vouchers, flash_sales/items, coin_accounts/transactions, reservations, shop_discount_programs/items, user_usage, shop_suspension_state, dlq."],
            ["notification (notification_db)", "services/notification/migrations/", "7", "notifications, preferences, push_subscriptions, processed_events, dead_letter_events, user_contacts, order_participants, shop_owners, email_dedups."],
            ["search (search_db)", "services/search/migrations/", "7", "product_documents (giá giảm shop), search_categories, search_shops, product_embeddings (pgvector 1536, HNSW), search_history, reindex_jobs, pg_trgm, dlq."],
            ["chat (chat_db)", "services/chat/migrations/", "5", "chat_conversations (last_greeting_at), chat_messages, auto_replies, quick_replies, blocked_buyers, outbox_events."],
            ["assistant (assistant_db)", "services/assistant/migrations/", "6", "conversations (is_preview), messages/feedback, review_summaries, handoff_tickets (first_response_at), policy_docs, usage_logs (cache tokens), shop_profiles, shop_knowledge."],
            ["aiops (aiops_db)", "services/aiops/migrations/", "1", "incidents, rca_reports, deploy_events, maintenance_windows."],
        ],
        col_widths=[2.7, 4.1, 1.2, 8.0],
        table_num="PL.4",
        caption="Phân bổ 137 tệp migration SQL của 11 dịch vụ có trạng thái",
        font_size=9.5,
        align_cols=["L", "L", "C", "L"],
    )

    # PHỤ LỤC D: Hướng dẫn cài đặt, chạy thử & kiểm thử
    add_h2(doc, "Phụ lục D. Hướng dẫn cài đặt, khởi chạy và thực thi kiểm thử hệ thống")
    add_para(
        doc,
        "Yêu cầu máy cục bộ (docs/INSTALL.md): Git >= 2.20, Docker >= 24.0 + Compose v2 >= 2.1.1, Make, "
        "Bash, Node.js >= 22.18 (khuyến nghị 24 LTS), Docker VM >= 6 GB RAM, 15–20 GB đĩa trống.",
    )
    add_code_block(
        doc,
        "# 1. Dựng nhanh một lệnh và nạp dữ liệu mẫu (docs/INSTALL.md)\n"
        "# Tạo .env, dựng 21 container (--wait), chạy make seed\n"
        "make demo\n"
        "# Tùy chọn bỏ nạp 20.000 SP; make demo-reset để dựng lại sạch\n"
        "SEED_CATALOG_COUNT=0 make demo\n"
        "# Tùy chọn bật 9 container giám sát & AIOps (tắt: make obs-down)\n"
        "make obs-up\n"
        "cp .env.example .env && make up && make seed  # hoặc chạy tách từng bước\n\n"
        "# 2. Cổng mặc định (đổi *_PORT trong .env nếu trùng;\n"
        "#    0 cổng gRPC 50051-50061 mở ra host)\n"
        "# Web (nền tảng/seller/admin): http://nexusmart.localhost:3300\n"
        "# Site mẫu: http://bach-dang.nexusmart.localhost:3300\n"
        "# Gateway: http://127.0.0.1:8080/healthz | Mailpit: :8025\n"
        "# Hồ sơ obs (Grafana/Prom/Alert/AIOps): :3400/:9090/:9093/:8092\n\n"
        "# 3. Kiểm tĩnh, kiểm thử và đánh giá\n"
        "make lint && make test        # buf, Go (-race), Rust, Python unittest\n"
        "# 11/11 dịch vụ trên PG/Redis/NATS/pgvector thật & coverage\n"
        "make test-db && make coverage\n"
        "cd web && npm run lint && npm run format:check \\\n"
        "  && npm run check:data && npm run test:unit\n"
        "# E2E backend (73 tệp) và web BFF (25 tệp, 97 ca)\n"
        "make e2e && make e2e-web\n"
        "cd tests/playwright && npm test  # Playwright (4 kịch bản)\n"
        "# ui-flows: node tests/ui-flows/run.mjs --port 3300 --area site\n"
        "make eval-assistant  # 109 ca eval + 51 ca prompt injection (mock mặc định)\n\n"
        "# 4. Chaos, sao lưu/khôi phục và Kubernetes cục bộ (kind)\n"
        "make chaos && make backup && make restore-drill \\\n"
        "  && make helm-lint && make deploy",
        caption="Lệnh dựng hệ thống, nạp dữ liệu mẫu và chạy kiểm thử",
    )

    add_callout(
        doc,
        "Tài khoản mẫu và chế độ cục bộ",
        [
            "make demo / make seed tạo tài khoản người mua mẫu, 14 tài khoản người bán trưng bày và dùng "
            "tài khoản quản trị khởi tạo (xem docs/DEMO.md mục 2 và tools/seed/README.md). Cục bộ chạy "
            "mock toàn bộ tích hợp ngoài; email OTP và thông báo đơn xem trên Mailpit (http://127.0.0.1:8025).",
        ],
    )
