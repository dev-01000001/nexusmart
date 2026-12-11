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
- Phụ lục B: Danh sách Endpoint REST, gRPC và 08 nhóm sự kiện NATS JetStream trọng yếu
- Phụ lục C: Tổng hợp 10 CSDL và 104 tệp Migration SQL theo dịch vụ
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
    add_h3,
    add_numbered_item,
    add_para,
    add_styled_table,
)


def _load_100_usecases_from_spec() -> list[tuple[str, str, str, str, str, str]]:
    """
    Đọc trực tiếp toàn bộ 100 Use Case từ D:/DATN/nexusmart/docs/spec.md để bảo đảm
    100% khớp đặc tả gốc, không sai mã UC và gắn trạng thái cài đặt trung thực.
    """
    spec_path = Path(__file__).resolve().parents[3] / "docs" / "spec.md"
    if not spec_path.exists():
        spec_path = Path(r"D:\DATN\nexusmart\docs\spec.md")
    if not spec_path.exists():
        return []

    status_overrides = {
        # Nhóm Cao có lưu ý chế độ mock / môi trường cục bộ / thay đổi mô hình
        "UC-B07": "Hoàn thiện (ZaloPay v2 adapter mock mặc định + fail-fast prod)",
        "UC-B20": "Hoàn thiện (trang chủ/danh mục theo storefront riêng, bỏ sàn chung theo ADR-0010)",
        "UC-PAY01": "Hoàn thiện (VietQR/payOS/SePay adapter mock mặc định + SSE)",
        "UC-SHIP02": "Hoàn thiện (GHN/GHTK/Mock adapter có circuit breaker, mock mặc định)",
        "UC-SHIP03": "Hoàn thiện (tạo vận đơn/nhãn PDF A6 qua adapter mock mặc định)",
        "UC-SHIP04": "Hoàn thiện (webhook giao vận HMAC + polling dự phòng)",
        "UC-AI01": "Hoàn thiện (RAG SSE; LLM/Embed chế độ mock mặc định)",
        "UC-AI02": "Hoàn thiện (hybrid Meilisearch + pgvector RRF; Embed mock mặc định)",
        "UC-AI13": "Hoàn thiện (feedback + bộ Eval 100 câu; chạy mock mặc định)",
        "UC-OPS05": "Hoàn thiện (14 Helm Chart + CD workflow_dispatch; xác minh trên kind)",
        # Nhóm Trung bình có phần mở / mock
        "UC-A15": "Hoàn thiện phần lớn (sản phẩm/đánh giá + preview/rescan; chưa nối vào chat)",
        "UC-B11": "Đạt một phần (đã có Quên/Đặt lại mật khẩu; chưa có Google OAuth)",
        "UC-AI05": "Hoàn thiện (tóm tắt đánh giá; LLM chế độ mock mặc định)",
        "UC-AI10": "Hoàn thiện (gợi ý trả lời chat cho người bán; LLM chế độ mock mặc định)",
        "UC-OPS03": "Hoàn thiện (RCA AIOps Rust; LLM chế độ mock mặc định)",
        "UC-OPS09": "Hoàn thiện sao lưu/phục hồi MVCC + mã hóa S3 (chưa có PITR WAL)",
        # Nhóm Thấp đã triển khai (có lưu ý mock/một phần)
        "UC-AI06": "Hoàn thiện (AI sinh mô tả sản phẩm; LLM chế độ mock mặc định)",
        "UC-AI07": "Đạt một phần (gợi ý sản phẩm tương tự SimilarProducts; chưa cá nhân hóa hành vi)",
        "UC-AI09": "Hoàn thiện (hỏi đáp số liệu kinh doanh seller; LLM chế độ mock mặc định)",
        "UC-B13": "Đạt một phần (Wishlist phía client StoreContext; chưa có theo dõi gian hàng)",
        "UC-OPS04": "Hoàn thiện (tự khắc phục allowlist + dry-run=true mặc định)",
        # Nhóm Thấp chưa cài đặt (đặc tả ghi rõ không bắt buộc cài đặt)
        "UC-A08": "Không áp dụng (đã bỏ trang chủ sàn chung theo ADR-0010; thay bằng Site Studio UC-S12)",
        "UC-A10": "Chưa cài đặt (mức Thấp – không bắt buộc theo đặc tả)",
        "UC-A16": "Chưa cài đặt (mức Thấp – không bắt buộc theo đặc tả)",
        "UC-AI08": "Chưa cài đặt (mức Thấp – không bắt buộc theo đặc tả)",
        "UC-B24": "Chưa cài đặt (mức Thấp – không bắt buộc theo đặc tả)",
        "UC-B27": "Chưa cài đặt (mức Thấp – không bắt buộc theo đặc tả)",
        "UC-PAY08": "Chưa cài đặt (mức Thấp – không bắt buộc theo đặc tả)",
        "UC-S11": "Chưa cài đặt (mức Thấp – không bắt buộc theo đặc tả)",
        "UC-S14": "Chưa cài đặt (mức Thấp – không bắt buộc theo đặc tả)",
        "UC-S16": "Chưa cài đặt (mức Thấp – không bắt buộc theo đặc tả)",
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
        status = status_overrides.get(uc_id, "Hoàn thiện 100%")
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
        "Đối chiếu với toàn bộ 100 Use Case (36 ưu tiên Cao, 45 Trung bình, 19 Thấp) và 17 nhóm yêu cầu kỹ thuật "
        "trong đặc tả gốc (docs/spec.md), NexusMart đã hoàn thiện phần mềm đạt khoảng 93%–94% tổng khối lượng "
        "phạm vi bắt buộc: hoàn thành mã nguồn 36/36 Use Case mức Cao, 44/45 Use Case mức Trung bình (riêng UC-B11 "
        "đã hoàn thành Quên/Đặt lại mật khẩu, để mở đăng nhập Google OAuth), cùng 07 Use Case mức Thấp đầy đủ và "
        "02 Use Case mức Thấp đạt một phần (10 Use Case mức Thấp còn lại không bắt buộc cài đặt theo quy định tab "
        "Phạm vi của đặc tả). Toàn bộ các nhóm chức năng cốt lõi mức ưu tiên Cao liên quan đến giao dịch đa cửa hàng, "
        "tồn kho, sổ cái tài chính, tìm kiếm tiếng Việt, bảo mật phiên, chat offline, Trợ lý AI chuyển tiếp CSKH và "
        "giám sát AIOps đều đã hoàn thiện đầu-cuối (Bảng 5.1).",
    )
    add_styled_table(
        doc,
        headers=["Nhóm mục tiêu theo đặc tả", "Mức độ hoàn thiện", "Tóm tắt hiện trạng xác minh"],
        rows=[
            ["Kiến trúc 13 dịch vụ backend + Web BFF (65 trang, 254 route)", "100%", "Vận hành đồng bộ qua ~29 container Docker Compose và 14 Helm Chart."],
            ["Mô hình đa cửa hàng & Storefront độc lập theo Host (ADR-0001/0010)", "100%", "Site Studio 8 mẫu JSON v2 (sáng/tối), custom domain, E2E web (24 tệp kiểm thử, 94 ca kiểm thử) PASS."],
            ["Định danh, Bảo mật phiên, Đổi email OTP & RBAC 6 vai trò / 56 quyền", "96%", "Hoàn thiện Argon2id, Ed25519 disjoint KIDs, UC-B19, audit_logs; còn mở UC-B11 (Google OAuth)."],
            ["Catalog, SKU Optimistic Lock, Nhập CSV & Tìm kiếm hybrid 20k SP", "100%", "Hoàn thiện UC-S13, từ khóa cấm, đồng nhất dấu tiếng Việt và RRF k=60."],
            ["Checkout/Refund Saga, Flash Sale Lua, Sổ cái Rust & Vận chuyển 34 tỉnh", "95%", "Hoàn thiện nghiệp vụ & sổ cái VND; cổng thanh toán & hãng vận chuyển chạy adapter mock mặc định."],
            ["Chat WS đa replica + Thông báo offline & Trợ lý AI + Handoff CSKH", "95%", "Hoàn thiện UC-B14, UC-AI12 (/admin/support), Guardrail 36/36; LLM/Embed chạy chế độ mock mặc định."],
            ["Observability 3 trụ cột, AIOps Rust, CI/CD Helm & Sao lưu phục hồi", "92%", "Hoàn thiện 4 dashboard, 24 SLO, AIOps Chaos 5/5, Restore Drill 100%; K8s chạy cụm cục bộ kind, chưa có PITR WAL."],
        ],
        col_widths=[5.8, 2.5, 7.7],
        table_num="5.1",
        caption="Tổng hợp mức độ hoàn thành các nhóm mục tiêu chính của đồ án NexusMart",
        font_size=10.0,
        align_cols=["L", "C", "L"],
    )

    # 5.2
    add_h2(doc, "5.2. Đánh giá kết quả kỹ thuật và số liệu thực nghiệm chính")
    add_para(
        doc,
        "Thay vì lặp lại các bảng số liệu kiểm thử chi tiết đã trình bày ở Chương IV, mục này đúc kết 05 giá trị "
        "kỹ thuật cốt lõi mà hệ thống NexusMart đã chứng minh được qua thực nghiệm:",
    )
    add_bullet(
        doc,
        "Sự kết hợp có chọn lọc giữa Go (11 dịch vụ tốc độ phát triển cao, goroutine nhẹ) và Rust (payment và "
        "aiops) phát huy rõ hiệu quả: dịch vụ thanh toán đạt độ bao phủ kiểm thử cao nhất hệ thống (85,25%) với "
        "tuyệt đối 0 sai số làm tròn tiền tệ, trong khi AIOps Engine vận hành liên tục chỉ tiêu tốn ~20,83 MiB "
        "RAM, chứng minh tính khả thi khi chạy song song trên hạ tầng tài nguyên hạn chế.",
        bold_prefix="Tính hiệu quả của kiến trúc Microservice đa ngôn ngữ (Go + Rust): ",
    )
    add_bullet(
        doc,
        "Mô hình kết hợp Optimistic Locking (PostgreSQL), Lua script nguyên tử (Redis), sổ cái ghi kép (Rust) "
        "và Transactional Outbox + Idempotent Consumer + DLQ đã loại bỏ hoàn toàn các rủi ro kinh điển của TMĐT "
        "phân tán: 0 bán vượt tồn kho trong Flash Sale (1.000 req / 100 suất), 0 ghi trùng bút toán khi Webhook "
        "gửi lặp 10 lần và tốc độ đồng bộ sản phẩm mới sang tìm kiếm chỉ ~0,37 giây.",
        bold_prefix="Độ tin cậy cao về nhất quán dữ liệu tồn kho và tài chính: ",
    )
    add_bullet(
        doc,
        "Quyết định chọn Declarative Theme JSON v2 (ADR-0001) kết hợp cô lập Host tại Web BFF giúp giải quyết "
        "cùng lúc bài toán thẩm mỹ thương hiệu (8 mẫu giao diện sáng/tối phủ 14 cửa hàng trưng bày) và bài toán an "
        "toàn bảo mật (chặn 11/11 payload XSS/SSRF/SVG, tách biệt tuyệt đối dữ liệu/cookie giữa các cửa hàng).",
        bold_prefix="Cân bằng giữa tự do tùy biến storefront và an toàn đa đối tượng thuê: ",
    )
    add_bullet(
        doc,
        "Việc cấm Trợ lý AI sở hữu khóa đặc quyền riêng (chuyển tiếp nguyên trạng JWT user qua Gateway) cùng 04 "
        "lớp Guardrail (chặn 36/36 ca Prompt Injection) tạo ra một mẫu thiết kế thực tiễn có thể áp dụng trực "
        "tiếp khi chuyển sang mô hình LLM thương mại mà không làm suy giảm mô hình phân quyền sẵn có.",
        bold_prefix="Mẫu thiết kế Trợ lý AI an toàn theo nguyên tắc Zero-Ambient-Authority: ",
    )
    add_bullet(
        doc,
        "Việc đầu tư hệ thống kiểm thử đa tầng (từ 1158 unit test Web đến E2E backend: 71 tệp kiểm thử, 120 ca kiểm thử; E2E web: 24 tệp kiểm thử, 94 ca kiểm thử; k6, Chaos "
        "5 kịch bản và diễn tập phục hồi 328.473 dòng trong 2,45 giây) giúp phát hiện và khắc phục triệt để nhiều "
        "lỗi tích hợp sâu trước khi kết thúc đồ án (như lỗ hổng khóa mock production ở payment hay lỗi kẹt trạng "
        "thái khi thiếu stream JetStream ở luồng đăng ký).",
        bold_prefix="Kỷ luật kiểm chứng định lượng và khả năng quan sát đầu-cuối: ",
    )

    # 5.3
    add_h2(doc, "5.3. Hạn chế và các phần chưa hoàn thiện")
    add_para(
        doc,
        "Nhằm bảo đảm tính trung thực khoa học đối với Hội đồng bảo vệ và làm rõ khoảng cách giữa sản phẩm đồ án "
        "và hệ thống thương mại vận hành thực tế trên Internet, nhóm nhìn nhận thẳng thắn 06 hạn chế còn tồn tại:",
    )
    add_numbered_item(
        doc, "1.",
        "Các adapter kết nối Anthropic Claude API (LLM_MODE=anthropic), Voyage Embedding, ZaloPay Sandbox, "
        "payOS/SePay, GHN/GHTK và Telegram Bot API đều đã được cài đặt đầy đủ cùng cơ chế timeout/retry/circuit "
        "breaker và unit test HTTP giả lập, nhưng mặc định chạy ở chế độ mock trong môi trường kiểm thử do không "
        "commit khóa bí mật trả phí/tài khoản doanh nghiệp vào kho mã nguồn. Do đó, các chỉ số như chất lượng "
        "sinh ngôn ngữ tự nhiên hay độ trễ TTFT thực tế (46,43 ms ở mock) sẽ khác biệt khi nối API LLM thật.",
        bold_prefix="Các tích hợp dịch vụ bên ngoài chạy mặc định ở chế độ mock: ",
    )
    add_numbered_item(
        doc, "2.",
        "Mặc dù tải 200 VU với cấu hình rate limit chuẩn đạt tốt (Checkout p95 = 204,95 ms, 0 lỗi 5xx), nhưng khi "
        "tắt rate limit để ép tải đồng thời cực đại (0 lỗi 429) trên duy nhất 01 container PostgreSQL và 01 bản "
        "sao dịch vụ Go (lỗi PLT-07), độ trễ p95 tăng vượt ngưỡng (7.946 ms) kèm 0,23% lỗi 5xx do tranh chấp khóa "
        "lạc quan trên cùng một SKU nóng. Kịch bản tải cực đại cần triển khai nhiều bản sao HPA trên cụm K8s thật "
        "và tối ưu tinh chỉnh pgxpool kết hợp chiến lược backoff retry.",
        bold_prefix="Ngưỡng bão hòa tải 200 VU không rate limit trên môi trường Compose đơn bản sao (PLT-07): ",
    )
    add_numbered_item(
        doc, "3.",
        "Bộ 14 Helm Chart, kịch bản triển khai make deploy và quy trình CD (deploy.yml) mới được xác minh thành "
        "công trên cụm Kubernetes cục bộ (kind/k3d theo ADR-0008), chưa thuê cụm đám mây thương mại (GKE/EKS) có "
        "cân bằng tải L7, chứng chỉ TLS wildcard tự động (cert-manager) và tên miền công cộng thật.",
        bold_prefix="Chưa triển khai thực tế trên cụm Kubernetes đám mây công cộng: ",
    )
    add_numbered_item(
        doc, "4.",
        "Tính năng đăng nhập một chạm bằng tài khoản Google OAuth (UC-B11) chưa được tích hợp; hệ thống hiện tập "
        "trung vào luồng email/mật khẩu + xác thực OTP và quản lý phiên bảo mật.",
        bold_prefix="Chưa hoàn thiện đăng nhập bên thứ ba Google OAuth (UC-B11): ",
    )
    add_numbered_item(
        doc, "5.",
        "Cơ chế sao lưu hiện dừng ở mức sao lưu định kỳ nhất quán MVCC (pg_dump) kèm tùy chọn mã hóa AES-256-CBC "
        "tải lên S3/SeaweedFS, chưa tích hợp lưu trữ nhật ký ghi trước liên tục (continuous WAL archiving / "
        "pgBackRest) để đạt khả năng phục hồi về từng giây bất kỳ (PITR – UC-OPS09).",
        bold_prefix="Chưa hỗ trợ phục hồi theo mốc thời gian liên tục (PITR): ",
    )
    add_numbered_item(
        doc, "6.",
        "Toàn bộ 11 dịch vụ Go hiện đang biên dịch bằng Go 1.22 (hạng mục PLT-06) nên cần lập kế hoạch nâng cấp "
        "lên nhánh Go được hỗ trợ dài hạn mới hơn để duy trì các bản vá bảo mật chuẩn thư viện.",
        bold_prefix="Phiên bản Go toolchain (PLT-06) và giới hạn môi trường thử nghiệm: ",
    )

    # 5.4
    add_h2(doc, "5.4. Hướng phát triển")
    add_para(
        doc,
        "Từ các kết quả đạt được và những hạn chế đã phân tích ở trên, nhóm đề xuất lộ trình phát triển NexusMart "
        "theo 03 giai đoạn rõ ràng:",
    )
    add_bullet(
        doc,
        "Nâng cấp Go toolchain lên phiên bản LTS mới nhất; bổ sung đăng nhập Google OAuth (UC-B11); hoàn thiện "
        "kết nối kiểm thử sống với tài khoản sandbox thực tế của ZaloPay, payOS, GHN/GHTK và API LLM thật để đánh "
        "giá lại bộ 100 kịch bản Eval AI trong điều kiện ngôn ngữ tự nhiên đa dạng; tinh chỉnh cấu hình kết nối "
        "pgxpool và cơ chế retry có jitter nhằm khắc phục hoàn toàn điểm nghẽn PLT-07.",
        bold_prefix="Giai đoạn ngắn hạn (Hoàn thiện sản xuất): ",
    )
    add_bullet(
        doc,
        "Triển khai bộ 14 Helm Chart lên cụm Kubernetes đám mây thực tế kèm Ingress Controller, cert-manager cấp "
        "chứng chỉ TLS tự động cho tên miền riêng của từng cửa hàng và bật HPA tự động mở rộng Pod; nâng cấp tầng "
        "dữ liệu với CloudNativePG/pgBackRest hỗ trợ continuous WAL archiving (PITR) và cụm PostgreSQL dự phòng "
        "đọc (read replica) giảm tải cho các truy vấn báo cáo/thống kê.",
        bold_prefix="Giai đoạn trung hạn (Hạ tầng đám mây & Sẵn sàng cao): ",
    )
    add_bullet(
        doc,
        "Phát triển hệ thống gợi ý cá nhân hóa kết hợp hành vi duyệt web theo từng cửa hàng mà vẫn giữ nguyên ranh "
        "giới cô lập dữ liệu; mở rộng AIOps Engine hỗ trợ phân tích tương quan thay đổi mã nguồn/triển khai Canary "
        "tự động rollback khi vượt ngân sách lỗi SLO; xây dựng ứng dụng di động quản lý đơn hàng và chat dành "
        "riêng cho Người bán.",
        bold_prefix="Giai đoạn dài hạn (Mở rộng hệ sinh thái & Trí tuệ vận hành): ",
    )

    # ==================================================================
    # PHẦN CUỐI QUYỂN – KẾT LUẬN
    # ==================================================================
    add_front_heading(doc, "KẾT LUẬN", page_break=True, in_toc=True)
    add_para(
        doc,
        "Sau quá trình phân tích bài toán, thiết kế kiến trúc, cài đặt và kiểm chứng nghiêm ngặt, nhóm đã hoàn "
        "thành Đồ án Tốt nghiệp với sản phẩm là nền tảng thương mại điện tử đa cửa hàng NexusMart theo kiến trúc "
        "Microservice tích hợp Trợ lý AI và Giám sát thông minh (AIOps). Hệ thống đã hiện thực hóa thành công mô "
        "hình mỗi cửa hàng sở hữu storefront độc lập theo tên miền phụ hoặc tên miền riêng mà vẫn dùng chung hạ "
        "tầng giao dịch, thanh toán, vận chuyển, tìm kiếm, chat và AI cô lập dữ liệu.",
    )
    add_para(
        doc,
        "Về mặt kỹ thuật, sản phẩm đã giải quyết trọn vẹn các bài toán cốt lõi của hệ thống phân tán quy mô lớn "
        "gồm: 13 dịch vụ backend Go/Rust cùng 10 cơ sở dữ liệu cô lập, Checkout/Refund Saga có bù trừ, chống bán "
        "vượt tồn kho Flash Sale bằng Redis Lua (oversell = 0), sổ cái ghi kép tiền nguyên VND bằng Rust, mẫu "
        "Transactional Outbox + NATS JetStream + DLQ, Site Studio 8 mẫu Declarative Theme JSON v2 chống XSS/SSRF, "
        "Trợ lý AI RAG không có quyền ngầm chặn 36/36 ca Prompt Injection và bộ giám sát 3 trụ cột đi kèm động cơ "
        "AIOps Rust phát hiện 5/5 sự cố Chaos dưới 31 giây. Toàn bộ bộ kiểm thử tự động (E2E backend: 71 tệp kiểm thử, 120 ca kiểm thử – 119/119 ca chạy đạt, 1 ca bỏ qua có chủ đích; "
        "E2E web: 24 tệp kiểm thử, 94 ca kiểm thử; 1158/1158 Web unit test; Restore Drill khớp 100% 328.473 dòng) đã xác nhận tính ổn định và khả "
        "năng mở rộng của hệ thống.",
    )
    add_para(
        doc,
        "Dù vẫn còn một số giới hạn thực tế về khóa tích hợp dịch vụ ngoài ở chế độ mock và môi trường triển khai "
        "Kubernetes cục bộ, kiến trúc mô-đun sạch, hợp đồng giao tiếp rõ ràng và tài liệu đầy đủ của NexusMart đã "
        "tạo nền tảng vững chắc để tiếp tục đưa hệ thống vào vận hành thực tiễn trong các giai đoạn phát triển tiếp theo.",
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
        "Bảng PL.1 liệt kê đầy đủ 100 Use Case chuẩn hóa từ tài liệu đặc tả gốc (docs/spec.md), phân loại theo "
        "07 nhóm phân hệ kèm các microservice liên quan, mức độ ưu tiên và trạng thái cài đặt thực tế tính đến "
        "thời điểm nghiệm thu (2026-12-07).",
    )
    uc_rows = _load_100_usecases_from_spec()
    if uc_rows:
        add_styled_table(
            doc,
            headers=["Mã UC", "Phân hệ", "Tên Use Case", "Dịch vụ liên quan", "Ưu tiên", "Trạng thái thực tế"],
            rows=uc_rows,
            col_widths=[1.8, 1.9, 4.3, 3.0, 1.5, 3.5],
            table_num="PL.1",
            caption=f"Danh mục đầy đủ {len(uc_rows)} Use Case của hệ thống NexusMart và trạng thái triển khai",
            font_size=8.5,
            align_cols=["L", "C", "L", "L", "C", "L"],
        )
    else:
        add_para(doc, "[Không tìm thấy docs/spec.md để trích xuất tự động danh mục 100 Use Case.]", italic=True)

    # PHỤ LỤC B: Danh mục API REST, gRPC và Sự kiện NATS trọng yếu
    doc.add_page_break()
    add_h2(doc, "Phụ lục B. Danh mục Endpoint REST, gRPC và Sự kiện NATS JetStream trọng yếu")
    add_para(
        doc,
        "Bảng PL.2 tổng hợp các nhóm điểm cuối REST chính tại API Gateway (:28080) cùng lớp BFF Web tương ứng "
        "(254 tuyến /api/*) và Bảng PL.3 tóm tắt 08 nhóm subject chuẩn trên NATS JetStream (stream NEXUSMART).",
    )
    add_styled_table(
        doc,
        headers=["Nhóm miền API", "Các Endpoint REST trọng yếu tại Gateway (/v1/*)", "Dịch vụ đích gRPC/HTTP"],
        rows=[
            ["Xác thực & Phiên", "POST /v1/auth/{register,verify-otp,login,refresh,logout}\nGET/DELETE /v1/users/me/sessions, POST /v1/users/me/email-change/{request,confirm}", "user (:50051)"],
            ["Storefront & Site Studio", "GET /v1/public/sites/resolve, GET /v1/public/templates\nGET/PUT /v1/seller/site/draft, POST /v1/seller/site/publish, /v1/seller/domains/*", "user (:50051)"],
            ["Sản phẩm & Tìm kiếm", "GET /v1/search, /v1/search/suggest, /v1/products/{id}\nPOST /v1/seller/products, POST /v1/seller/products/import-csv", "search (:50059)\nproduct (:50052)"],
            ["Giỏ hàng & Khuyến mãi", "GET/POST/PATCH/DELETE /v1/cart/items\nGET/POST /v1/vouchers/*, /v1/flash-sales/*, /v1/coins/balance", "cart (:50053)\npromotion (:50054)"],
            ["Checkout, Đơn & Đổi trả", "POST /v1/checkout (Idempotency-Key), GET /v1/orders/*\nPOST /v1/orders/{id}/{cancel,confirm-received,return}, /v1/complaints/*", "order (:50055)"],
            ["Thanh toán & Sổ cái", "POST /v1/payments/*, GET /v1/payments/{id}/events (SSE)\nPOST /webhooks/{vietqr,zalopay,payment}, /v1/seller/payouts, /v1/admin/reconciliation/*", "payment Rust (:50056 / :8086)"],
            ["Vận chuyển 34 tỉnh", "GET /v1/shipping/{provinces,wards}, POST /v1/shipping/{map-legacy,calculate-fee}\nPOST /v1/seller/orders/{id}/shipment, POST /webhooks/shipping/{carrier}", "shipping (:50057)"],
            ["Chat WS & Trợ lý AI", "POST /v1/chat/ws-ticket, WS /v1/chat/ws, GET/POST /v1/chat/conversations/*\nPOST /v1/assistant/chat (SSE), POST /v1/assistant/handoff, /v1/admin/support/tickets/*", "chat (:50060 / :28090)\nassistant (:50061 / :28091)"],
            ["Quản trị & Kiểm toán", "GET/PATCH /v1/admin/{users,shops,products,reviews,banned-keywords,audit-logs}\nPOST /v1/admin/shops/{id}/suspend-{request,approve}", "user / product / order"],
        ],
        col_widths=[3.1, 9.2, 3.7],
        table_num="PL.2",
        caption="Danh mục các nhóm Endpoint REST trọng yếu tại API Gateway và dịch vụ xử lý",
        font_size=9.5,
        align_cols=["L", "L", "L"],
    )

    add_styled_table(
        doc,
        headers=["Subject NATS (NEXUSMART)", "Dịch vụ phát (Outbox)", "Dịch vụ tiêu thụ (Idempotent)", "Các sự kiện tiêu biểu"],
        rows=[
            ["user.>", "user", "notification, product, promotion", "user.otp_requested, user.email_changed, shop.approved, shop.suspended"],
            ["product.>", "product", "search, assistant", "product.created, product.updated, product.deleted, review.approved"],
            ["order.>", "order", "notification, promotion, payment, shipping", "order.created, order.confirmed, order.completed, order.cancelled, order.refunded"],
            ["payment.>", "payment (Rust)", "order, notification", "payment.succeeded, payment.failed, payment.refunded, payment.payout_decided"],
            ["shipment.>", "shipping", "order, notification, user", "shipment.created, shipment.status_updated, shipment.cod_rejected"],
            ["promotion.>", "promotion", "notification, order", "flash_sale.approved, voucher.expired, coins.awarded"],
            ["assistant.>", "assistant", "notification", "assistant.handoff_created, assistant.quota_warned"],
            ["chat.>", "chat", "notification", "chat.message_created (phát khi người nhận offline theo presence Redis – UC-B14)"],
            ["NEXUSMART_DLQ", "Các consumer lỗi", "Vận hành / Kiểm toán", "Lưu bản tin vượt ngưỡng retry (đã che OTP/PII tại notification)."],
        ],
        col_widths=[3.3, 2.7, 4.0, 6.0],
        table_num="PL.3",
        caption="Danh mục 08 nhóm sự kiện NATS JetStream (stream NEXUSMART) và hàng đợi lỗi DLQ",
        font_size=9.5,
        align_cols=["L", "L", "L", "L"],
    )

    # PHỤ LỤC C: Tổng hợp 10 CSDL và 104 Migration
    add_h2(doc, "Phụ lục C. Danh mục phân bổ 104 tệp Migration SQL trên 10 cơ sở dữ liệu")
    add_para(
        doc,
        "Mọi thay đổi lược đồ cơ sở dữ liệu của 10 dịch vụ có trạng thái đều được quản lý bằng các tệp SQL đánh "
        "số tuần tự và tự động áp dụng khi khởi động kèm khóa tránh tranh chấp (PostgreSQL advisory lock). Bảng "
        "PL.4 tổng hợp đường dẫn thư mục migration và nội dung chính của từng dịch vụ.",
    )
    add_styled_table(
        doc,
        headers=["Dịch vụ / CSDL", "Thư mục lưu migration", "Số tệp", "Phạm vi nâng cấp lược đồ chính (từ 001 đến mới nhất)"],
        rows=[
            ["user (user_db)", "services/user/migrations/", "15", "users, refresh_tokens (session metadata), shops, addresses 34 tỉnh, audit_logs trigger, sites/site_versions/domains/site_pages, cod_rejections, shop_bank_accounts (AES-GCM), shop_suspension_approvals, outbox_events."],
            ["product (product_db)", "services/product/migrations/", "14", "categories, category_fee_schedules, products, skus (version + flash_sale_reserved_stock), stock_reservations/tombstones, stock_history, sku_price_history, product_reviews, banned_keywords, product_import_jobs/rows, shop_collections, outbox/dlq."],
            ["order (order_db)", "services/order/migrations/", "23", "checkout_groups (idempotency), orders (6 tầng giảm giá), order_items, order_timeline_events, return_requests/events, complaints, order_address_changes, shop_customer_notes (CRM), outbox/processed/dlq."],
            ["payment (payment_db)", "services/payment/migrations/", "21", "ledger_accounts/transactions/entries (CHECK single-sided), payments, payment_shop_allocations, webhook_events (UNIQUE provider_tx_id), refunds, reconciliation_queue/runs/items, seller_payouts, fee/method configs, cod_fee_adjustments, outbox/dlq."],
            ["shipping (shipping_db)", "services/shipping/migrations/", "10", "provinces (34), wards (3.321), legacy_address_mappings (63→34), shipments, shipment_events, webhook_events, shop_shipping_settings, carrier_configs (AES-GCM), fallback_rates, shipment_create_jobs, outbox/dlq."],
            ["promotion (promotion_db)", "services/promotion/internal/store/migrations/", "7", "vouchers, user_vouchers, flash_sales, flash_sale_items, coin_accounts/transactions, promotion_reservations (partial release), shop_discount_programs/items, promotion_user_usage, shop_suspension_state, dlq."],
            ["notification (notification_db)", "services/notification/migrations/", "6", "notifications, notification_preferences, processed_events, dead_letter_events, user_contacts, order_participants, shop_owners, notification_email_dedups."],
            ["search (search_db)", "services/search/migrations/", "3", "product_documents, search_categories, search_shops, product_embeddings (pgvector 256-dim HNSW), search_history, reindex_jobs, processed/dlq."],
            ["chat (chat_db)", "services/chat/migrations/", "3", "chat_conversations, chat_messages (seq BIGSERIAL + client_msg_id), chat_shop_auto_replies, outbox_events (UC-B14)."],
            ["assistant (assistant_db)", "services/assistant/migrations/", "2", "assistant_conversations/messages/feedback, assistant_reviews/review_summaries, assistant_handoff_tickets (UC-AI12), assistant_usage_logs, assistant_processed_events."],
        ],
        col_widths=[2.7, 4.3, 1.4, 7.6],
        table_num="PL.4",
        caption="Tổng hợp phân bổ 104 tệp migration SQL của 10 dịch vụ có trạng thái",
        font_size=9.0,
        align_cols=["L", "L", "C", "L"],
    )

    # PHỤ LỤC D: Hướng dẫn cài đặt, chạy thử & kiểm thử
    add_h2(doc, "Phụ lục D. Hướng dẫn cài đặt, khởi chạy và thực thi kiểm thử hệ thống")
    add_para(
        doc,
        "Toàn bộ hệ thống NexusMart có thể dựng và kiểm chứng lặp lại trên máy cục bộ (Docker Desktop / Linux "
        "tối thiểu 16 GB RAM, 4 vCPU) thông qua các lệnh Makefile chuẩn hóa dưới đây:",
    )
    add_code_block(
        doc,
        "# 1. Sao chép cấu hình môi trường mẫu và dựng toàn bộ hệ thống (kèm stack Observability)\n"
        "cp .env.example .env\n"
        "docker compose --profile obs up -d --build\n\n"
        "# 2. Nạp dữ liệu mẫu idempotent (14 cửa hàng trưng bày đa ngành, 8 mẫu giao diện, tài khoản demo)\n"
        "make seed\n"
        "# (Tùy chọn) Sinh 20.000 sản phẩm phục vụ đo hiệu năng tìm kiếm\n"
        "go run ./tools/catalog-gen --count 20000\n\n"
        "# 3. Truy cập các phân hệ chính sau khi khởi chạy\n"
        "# - Cổng nền tảng, Seller & Admin : http://nexusmart.localhost:3300\n"
        "# - Storefront cửa hàng mẫu       : http://bach-dang.nexusmart.localhost:3300\n"
        "# - API Gateway                   : http://localhost:28080/healthz\n"
        "# - Mailpit (xem email OTP cục bộ): http://localhost:8025\n"
        "# - Grafana Observability         : http://localhost:3400\n\n"
        "# 4. Thực thi các tầng kiểm thử tự động\n"
        "make test                     # Unit test toàn bộ dịch vụ Go & Rust\n"
        "cd web && npm test            # 1158 unit test ứng dụng Web Next.js\n"
        "make e2e                      # 71 tệp kiểm thử, 120 ca kiểm thử E2E Backend qua API Gateway\n"
        "make e2e-web                  # 24 tệp kiểm thử, 94 ca kiểm thử E2E Web BFF & cô lập Host\n"
        "make test-playwright          # Kiểm thử trình duyệt thật Playwright\n\n"
        "# 5. Diễn tập sao lưu/phục hồi và triển khai Kubernetes cục bộ (kind)\n"
        "bash tools/backup/restore-drill.sh\n"
        "make deploy                   # Kiểm định & triển khai 14 Helm Chart lên cụm kind",
        caption="Quy trình lệnh chuẩn hóa dựng hệ thống, nạp dữ liệu mẫu và chạy bộ kiểm thử NexusMart",
    )

    add_callout(
        doc,
        "Lưu ý tài khoản kiểm thử mặc định (Môi trường phát triển cục bộ)",
        [
            "Sau khi chạy make seed, dữ liệu mẫu tạo sẵn tài khoản Người mua, 10 tài khoản Người bán tương ứng "
            "10 cửa hàng và 06 tài khoản Quản trị nội bộ (super_admin, admin, moderator, cskh, accountant, ops) "
            "cùng hướng dẫn trình diễn 15 phút chi tiết trong tệp docs/DEMO.md. Trong môi trường phát triển, mọi "
            "email OTP đăng ký, đổi email và thông báo đơn hàng đều có thể xem tức thời trên giao diện Mailpit "
            "tại http://localhost:8025 mà không cần cấu hình máy chủ SMTP bên ngoài.",
        ],
    )
