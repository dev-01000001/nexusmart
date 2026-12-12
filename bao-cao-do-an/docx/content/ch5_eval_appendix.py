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
- Phụ lục C: Tổng hợp 11 CSDL và 131 tệp Migration SQL theo dịch vụ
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
        "UC-B11": "Hoàn thiện (Quên/Đặt lại mật khẩu, đăng nhập Google; cần GOOGLE_OAUTH_CLIENT_ID, chưa thử với tài khoản Google thật)",
        "UC-AI05": "Hoàn thiện (tóm tắt đánh giá; LLM chế độ mock mặc định)",
        "UC-AI10": "Hoàn thiện (gợi ý trả lời chat cho người bán; LLM chế độ mock mặc định)",
        "UC-OPS03": "Hoàn thiện (RCA AIOps Rust; LLM chế độ mock mặc định)",
        "UC-OPS09": "Hoàn thiện sao lưu pg_dump + diễn tập khôi phục; PITR có cấu hình CloudNativePG và pitr-drill.sh, chưa ghi nhận lần diễn tập",
        # Nhóm Thấp đã triển khai (có lưu ý mock/một phần)
        "UC-AI06": "Hoàn thiện (AI sinh mô tả sản phẩm; LLM chế độ mock mặc định)",
        "UC-AI07": "Đạt một phần (gợi ý sản phẩm tương tự SimilarProducts; chưa cá nhân hóa hành vi)",
        "UC-AI09": "Hoàn thiện (hỏi đáp số liệu kinh doanh seller; LLM chế độ mock mặc định)",
        "UC-B13": "Đạt một phần (Wishlist phía client StoreContext; chưa có theo dõi gian hàng)",
        "UC-OPS04": "Hoàn thiện (tự khắc phục theo allowlist, mặc định dry_run = true)",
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
        status = status_overrides.get(uc_id, "Hoàn thiện")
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
        "Đối chiếu với 100 Use Case trong đặc tả (docs/spec.md: 36 ưu tiên Cao, 45 Trung bình, 19 Thấp), nhóm đã "
        "cài đặt 36/36 Use Case mức Cao và 45/45 Use Case mức Trung bình. Ở mức Thấp, 07 Use Case hoàn thiện, 02 "
        "đạt một phần, UC-A08 không còn áp dụng sau khi bỏ trang chủ sàn chung, và 09 Use Case chưa cài đặt (đặc "
        "tả không bắt buộc mức Thấp). Một số Use Case chạy với adapter mock cho dịch vụ bên ngoài (cổng thanh "
        "toán, hãng vận chuyển, LLM); trạng thái từng Use Case nằm ở Phụ lục A. Bảng 5.1 đánh giá theo nhóm mục "
        "tiêu; cột phần trăm là ước lượng của nhóm, không phải số đo.",
    )
    add_styled_table(
        doc,
        headers=["Nhóm mục tiêu theo đặc tả", "Mức độ hoàn thiện", "Tóm tắt hiện trạng xác minh"],
        rows=[
            ["Kiến trúc 13 dịch vụ backend, web BFF (65 trang, 254 route)", "100%", "Chạy bằng Docker Compose (21 container mặc định) và 14 Helm chart."],
            ["Đa cửa hàng, storefront theo Host (ADR-0001)", "100%", "Site Studio 8 mẫu JSON v2, tên miền riêng; E2E web 94/94 đạt."],
            ["Định danh, phiên, RBAC 6 vai trò / 56 capability", "100%", "Argon2id, Ed25519, quản lý phiên và đổi email (UC-B19), đăng nhập Google (UC-B11), audit_logs."],
            ["Catalog, SKU, nhập CSV, tìm kiếm lai", "100%", "UC-S13, từ khóa cấm, tìm kiếm có/không dấu, RRF k = 60."],
            ["Checkout/Refund Saga, Flash Sale, sổ cái, vận chuyển 34 tỉnh", "95%", "Nghiệp vụ và sổ cái đã cài đặt; cổng thanh toán và hãng vận chuyển mặc định dùng adapter mock."],
            ["Chat, thông báo offline, trợ lý AI và chuyển hỗ trợ", "95%", "UC-B14, UC-AI12 (/admin/support), guardrail 36/36; LLM và embedding mặc định chạy mock."],
            ["Giám sát, AIOps, CI/CD, sao lưu", "90%", "5 dashboard, luật SLO, chaos 5/5, diễn tập khôi phục; K8s mới chạy trên kind; PITR chưa diễn tập."],
        ],
        col_widths=[5.8, 2.5, 7.7],
        table_num="5.1",
        caption="Mức độ hoàn thành các nhóm mục tiêu chính (ước lượng của nhóm)",
        font_size=10.0,
        align_cols=["L", "C", "L"],
    )

    # 5.2
    add_h2(doc, "5.2. Đánh giá kết quả kỹ thuật và số liệu thực nghiệm chính")
    add_para(
        doc,
        "Mục này không lặp lại số liệu của Chương IV mà rút ra 05 nhận xét về kỹ thuật:",
    )
    add_bullet(
        doc,
        "Go dùng cho 11 dịch vụ cần phát triển nhanh; Rust dùng cho payment và aiops. Payment có độ bao phủ "
        "kiểm thử 85,25%, cao nhất trong 04 dịch vụ giao dịch, và tính tiền bằng số nguyên nên không có sai số "
        "làm tròn. AIOps đo được 20,83 MiB RAM khi chạy nền, đủ nhẹ để chạy cạnh các dịch vụ khác.",
        bold_prefix="Kết hợp Go và Rust: ",
    )
    add_bullet(
        doc,
        "Khóa lạc quan trên PostgreSQL, Lua script trên Redis, sổ cái ghi kép và Outbox + consumer idempotent + "
        "DLQ xử lý được các lỗi thường gặp trong các phép thử: không bán vượt khi 1.000 yêu cầu tranh 100 suất, "
        "không ghi trùng bút toán khi webhook gửi lặp 10 lần, sản phẩm mới xuất hiện trong tìm kiếm sau khoảng "
        "0,37 giây.",
        bold_prefix="Nhất quán dữ liệu tồn kho và tài chính: ",
    )
    add_bullet(
        doc,
        "JSON v2 (ADR-0001) cùng việc tách theo Host ở BFF cho phép mỗi cửa hàng có giao diện riêng (8 mẫu, 14 "
        "cửa hàng mẫu) mà vẫn chặn được 11/11 payload XSS/SSRF/SVG trong kiểm thử và không dùng chung cookie, dữ "
        "liệu giữa các cửa hàng.",
        bold_prefix="Tùy biến storefront và an toàn giữa các cửa hàng: ",
    )
    add_bullet(
        doc,
        "Trợ lý AI không có khóa đặc quyền riêng mà chuyển tiếp JWT của người dùng, kèm 04 lớp guardrail (chặn "
        "36/36 ca prompt injection trong bộ thử). Khi thay mô hình mock bằng LLM thật, phân quyền không đổi vì "
        "nằm ở Gateway và các dịch vụ, không nằm ở mô hình.",
        bold_prefix="Trợ lý AI không có quyền ngầm định: ",
    )
    add_bullet(
        doc,
        "Kiểm thử nhiều tầng (1158 unit test web, E2E backend 71 tệp / 120 ca, E2E web 24 tệp / 94 ca, k6, 5 "
        "kịch bản chaos, diễn tập khôi phục 328.473 dòng) giúp phát hiện nhiều lỗi tích hợp trước khi kết thúc "
        "đồ án, ví dụ payment chấp nhận khóa mẫu ở production hay luồng đăng ký kẹt trạng thái khi thiếu stream "
        "JetStream.",
        bold_prefix="Kiểm chứng bằng số liệu: ",
    )

    # 5.3
    add_h2(doc, "5.3. Hạn chế và các phần chưa hoàn thiện")
    add_para(
        doc,
        "Dưới đây là 06 hạn chế còn tồn tại, cho thấy khoảng cách giữa sản phẩm đồ án và một hệ thống thương "
        "mại chạy thật trên Internet:",
    )
    add_numbered_item(
        doc, "1.",
        "Adapter cho Anthropic Claude (LLM_MODE=anthropic), mô hình embedding, ZaloPay sandbox, payOS/SePay, "
        "GHN/GHTK và Telegram Bot API đã được viết kèm timeout, retry, circuit breaker và unit test với HTTP giả "
        "lập, nhưng mặc định chạy mock vì kho mã không chứa khóa trả phí hay tài khoản doanh nghiệp. Chất lượng "
        "câu trả lời và độ trễ TTFT (46,43 ms ở mock) sẽ khác khi nối LLM thật.",
        bold_prefix="Dịch vụ bên ngoài mặc định chạy mock: ",
    )
    add_numbered_item(
        doc, "2.",
        "Với rate limit mặc định, 200 VU đạt chỉ tiêu (checkout p95 = 204,95 ms, 0 lỗi 5xx). Khi tắt rate limit "
        "và dồn tải vào 01 container PostgreSQL, 01 bản sao mỗi dịch vụ (PLT-07), checkout p95 lên 7.946 ms và "
        "có 0,23% lỗi 5xx do tranh chấp khóa lạc quan trên SKU nóng. Cần chạy nhiều bản sao trên cụm K8s, chỉnh "
        "pgxpool và thêm retry có backoff rồi đo lại.",
        bold_prefix="Checkout 200 VU khi tắt rate limit trên một bản sao chưa đạt (PLT-07): ",
    )
    add_numbered_item(
        doc, "3.",
        "14 Helm chart, make deploy và workflow deploy.yml mới chạy trên cụm Kubernetes cục bộ (kind/k3d theo "
        "ADR-0008), chưa triển khai lên cụm đám mây có cân bằng tải L7, chứng chỉ TLS wildcard tự động "
        "(cert-manager) và tên miền công khai.",
        bold_prefix="Chưa triển khai trên cụm Kubernetes đám mây: ",
    )
    add_numbered_item(
        doc, "4.",
        "Đăng nhập Google (UC-B11) đã có route /api/auth/google/{start,callback,config} ở web và xử lý ở dịch "
        "vụ user, nhưng cần cấu hình GOOGLE_OAUTH_CLIENT_ID và chưa được thử với tài khoản Google thật.",
        bold_prefix="Đăng nhập Google chưa thử với tài khoản thật (UC-B11): ",
    )
    add_numbered_item(
        doc, "5.",
        "Trên Docker Compose, sao lưu là pg_dump định kỳ (nhất quán MVCC), tùy chọn mã hóa AES-256-CBC và tải "
        "lên S3/SeaweedFS. Cho Kubernetes, nhóm đã thêm cấu hình CloudNativePG với WAL archiving liên tục và "
        "script tools/backup/pitr-drill.sh, nhưng chưa có lần diễn tập khôi phục theo thời điểm (PITR) nào được "
        "ghi nhận trong báo cáo này.",
        bold_prefix="Khôi phục theo thời điểm (PITR) chưa được diễn tập: ",
    )
    add_numbered_item(
        doc, "6.",
        "Các dịch vụ Go đang dùng Go 1.22 (PLT-06), bản đã hết thời gian hỗ trợ; cần nâng lên bản Go còn được "
        "hỗ trợ để tiếp tục nhận bản vá bảo mật.",
        bold_prefix="Phiên bản Go cũ (PLT-06): ",
    )

    # 5.4
    add_h2(doc, "5.4. Hướng phát triển")
    add_para(
        doc,
        "Từ kết quả và hạn chế ở trên, nhóm đề xuất 03 giai đoạn phát triển tiếp:",
    )
    add_bullet(
        doc,
        "Nâng Go lên bản còn hỗ trợ; thử đăng nhập Google với client ID thật; nối sandbox ZaloPay, payOS, "
        "GHN/GHTK và LLM thật rồi chạy lại 100 ca eval trợ lý AI; chỉnh pgxpool và retry có jitter rồi đo lại "
        "kịch bản PLT-07.",
        bold_prefix="Ngắn hạn: ",
    )
    add_bullet(
        doc,
        "Triển khai 14 Helm chart lên cụm Kubernetes đám mây với Ingress Controller, cert-manager cấp chứng chỉ "
        "TLS cho tên miền riêng của từng cửa hàng và HPA; diễn tập PITR với CloudNativePG; thêm bản sao chỉ đọc "
        "cho truy vấn báo cáo.",
        bold_prefix="Trung hạn: ",
    )
    add_bullet(
        doc,
        "Gợi ý sản phẩm cá nhân hóa theo hành vi trong từng cửa hàng mà không vượt ranh giới dữ liệu; cho AIOps "
        "liên hệ sự cố với lần triển khai và tự rollback bản canary khi vượt ngân sách lỗi SLO; ứng dụng di động "
        "cho người bán quản lý đơn và chat.",
        bold_prefix="Dài hạn: ",
    )

    # ==================================================================
    # PHẦN CUỐI QUYỂN – KẾT LUẬN
    # ==================================================================
    add_front_heading(doc, "KẾT LUẬN", page_break=True, in_toc=True)
    add_para(
        doc,
        "Nhóm đã hoàn thành đồ án tốt nghiệp với sản phẩm là NexusMart, nền tảng thương mại điện tử đa cửa hàng "
        "theo kiến trúc microservice, có trợ lý AI và giám sát AIOps. Mỗi cửa hàng có storefront riêng theo tên "
        "miền phụ hoặc tên miền riêng, trong khi giao dịch, thanh toán, vận chuyển, tìm kiếm, chat và AI dùng "
        "chung hạ tầng nhưng dữ liệu được tách theo cửa hàng.",
    )
    add_para(
        doc,
        "Về kỹ thuật, hệ thống gồm 13 dịch vụ Go/Rust với 11 CSDL riêng; Checkout/Refund Saga có bù trừ; Flash "
        "Sale bằng Redis Lua không bán vượt trong kiểm thử; sổ cái ghi kép tính tiền bằng số nguyên VND; "
        "Transactional Outbox với NATS JetStream và DLQ; Site Studio 8 mẫu JSON v2 có kiểm tra XSS/SSRF; trợ lý "
        "AI chạy bằng JWT người dùng, chặn 36/36 ca prompt injection trong bộ thử; giám sát metric, log, trace "
        "và AIOps phát hiện 5/5 sự cố chaos dưới 31 giây. Các bộ kiểm thử tự động (E2E backend 119/120 ca đạt, "
        "1 ca bỏ qua có chủ đích; E2E web 94/94; 1158/1158 unit test web; diễn tập khôi phục 328.473 dòng) đều "
        "đạt ở lần chạy gần nhất.",
    )
    add_para(
        doc,
        "Hệ thống vẫn còn giới hạn: dịch vụ bên ngoài chạy mock, Kubernetes mới chạy cục bộ, checkout tải cao "
        "trên một bản sao chưa đạt. Các hợp đồng gRPC, ADR và bộ kiểm thử hiện có là cơ sở để tiếp tục phát "
        "triển theo lộ trình ở Mục 5.4.",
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
        "Bảng PL.1 liệt kê 100 Use Case trong docs/spec.md theo 07 nhóm phân hệ, kèm dịch vụ liên quan, mức ưu "
        "tiên và trạng thái cài đặt tính đến 2026-12-12. Các ghi chú mock nêu rõ phần chạy bằng adapter giả lập.",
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
    add_h2(doc, "Phụ lục B. Danh mục Endpoint REST, gRPC và sự kiện NATS JetStream")
    add_para(
        doc,
        "Bảng PL.2 tổng hợp các nhóm endpoint REST chính tại API Gateway (:8080), phía trước là 254 route BFF "
        "/api/* của web. Bảng PL.3 tóm tắt 09 nhóm subject trên stream NEXUSMART của NATS JetStream.",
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
            ["Thanh toán & Sổ cái", "POST /v1/payments/*, GET /v1/payments/{id}/events (SSE)\nPOST /webhooks/{vietqr,zalopay,payment}, /v1/seller/payouts, /v1/admin/reconciliation/*", "payment Rust (:50056 / HTTP :8086)"],
            ["Vận chuyển 34 tỉnh", "GET /v1/shipping/{provinces,wards}, POST /v1/shipping/{map-legacy,calculate-fee}\nPOST /v1/seller/orders/{id}/shipment, POST /webhooks/shipping/{carrier}", "shipping (:50057)"],
            ["Chat WS & Trợ lý AI", "POST /v1/chat/ws-ticket, WS /v1/chat/ws, GET/POST /v1/chat/conversations/*\nPOST /v1/assistant/chat (SSE), POST /v1/assistant/handoff, /v1/admin/support/tickets/*", "chat (:50060 / HTTP :8090)\nassistant (:50061 / HTTP :8091)"],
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
            ["product.>", "product", "search, assistant", "product.created, product.updated, product.deleted"],
            ["order.>", "order", "notification, promotion, payment, shipping", "order.created, order.confirmed, order.completed, order.cancelled, order.refunded"],
            ["payment.>", "payment (Rust)", "order, notification", "payment.succeeded, payment.failed, payment.refunded, payment.payout_decided"],
            ["shipment.>", "shipping", "order, notification, user", "shipment.created, shipment.status_updated, shipment.cod_rejected"],
            ["promotion.>", "promotion", "notification, order", "flash_sale.approved, voucher.expired, coins.awarded"],
            ["assistant.>", "assistant", "notification", "assistant.handoff_created, assistant.quota_warned"],
            ["review.>", "product", "assistant", "review.created (cập nhật tóm tắt đánh giá, UC-AI05)"],
            ["chat.>", "chat", "notification", "chat.message_created (phát khi người nhận offline, UC-B14)"],
            ["NEXUSMART_DLQ", "Các consumer lỗi", "Vận hành / Kiểm toán", "Thông điệp vượt số lần thử lại (subject dlq.>); notification che OTP/PII trước khi ghi."],
        ],
        col_widths=[3.3, 2.7, 4.0, 6.0],
        table_num="PL.3",
        caption="09 nhóm subject NATS JetStream (stream NEXUSMART) và DLQ",
        font_size=9.5,
        align_cols=["L", "L", "L", "L"],
    )

    # PHỤ LỤC C: Tổng hợp 11 CSDL và 131 Migration
    add_h2(doc, "Phụ lục C. Phân bổ 131 tệp migration SQL trên 11 cơ sở dữ liệu")
    add_para(
        doc,
        "Thay đổi lược đồ của 11 dịch vụ có trạng thái được quản lý bằng tệp SQL đánh số tuần tự, tự áp dụng "
        "khi dịch vụ khởi động dưới PostgreSQL advisory lock. Bảng PL.4 liệt kê thư mục, số tệp và các bảng chính "
        "của từng dịch vụ.",
    )
    add_styled_table(
        doc,
        headers=["Dịch vụ / CSDL", "Thư mục lưu migration", "Số tệp", "Phạm vi nâng cấp lược đồ chính (từ 001 đến mới nhất)"],
        rows=[
            ["user (user_db)", "services/user/migrations/", "20", "users, refresh_tokens (session metadata), shops, addresses 34 tỉnh, audit_logs trigger, sites/site_versions/domains/site_pages, cod_rejections, shop_bank_accounts (AES-GCM), shop_suspension_approvals, outbox_events."],
            ["product (product_db)", "services/product/migrations/", "17", "categories, category_fee_schedules, products, skus (version + flash_sale_reserved_stock), stock_reservations/tombstones, stock_history, sku_price_history, product_reviews, banned_keywords, product_import_jobs/rows, shop_collections, outbox/dlq."],
            ["order (order_db)", "services/order/migrations/", "26", "checkout_groups (idempotency), orders (6 tầng giảm giá), order_items, order_timeline_events, return_requests/events, complaints, order_address_changes, shop_customer_notes (CRM), outbox/processed/dlq."],
            ["payment (payment_db)", "services/payment/migrations/", "25", "ledger_accounts/transactions/entries (CHECK single-sided), payments, payment_shop_allocations, webhook_events (UNIQUE provider_tx_id), refunds, reconciliation_queue/runs/items, seller_payouts, fee/method configs, cod_fee_adjustments, outbox/dlq."],
            ["shipping (shipping_db)", "services/shipping/migrations/", "12", "provinces (34), wards (3.321), legacy_address_mappings (63→34), shipments, shipment_events, webhook_events, shop_shipping_settings, carrier_configs (AES-GCM), fallback_rates, shipment_create_jobs, outbox/dlq."],
            ["promotion (promotion_db)", "services/promotion/internal/store/migrations/", "8", "vouchers, user_vouchers, flash_sales, flash_sale_items, coin_accounts/transactions, promotion_reservations (partial release), shop_discount_programs/items, promotion_user_usage, shop_suspension_state, dlq."],
            ["notification (notification_db)", "services/notification/migrations/", "7", "notifications, notification_preferences, processed_events, dead_letter_events, user_contacts, order_participants, shop_owners, notification_email_dedups."],
            ["search (search_db)", "services/search/migrations/", "7", "product_documents, search_categories, search_shops, product_embeddings (pgvector 1536 chiều, HNSW), search_history, reindex_jobs, processed/dlq."],
            ["chat (chat_db)", "services/chat/migrations/", "4", "chat_conversations, chat_messages (seq BIGSERIAL + client_msg_id), chat_shop_auto_replies, outbox_events (UC-B14)."],
            ["assistant (assistant_db)", "services/assistant/migrations/", "4", "assistant_conversations/messages/feedback, assistant_reviews/review_summaries, assistant_handoff_tickets (UC-AI12), assistant_usage_logs, assistant_processed_events."],
            ["aiops (aiops_db)", "services/aiops/migrations/", "1", "incidents, rca_reports, deploy_events, maintenance_windows."],
        ],
        col_widths=[2.7, 4.3, 1.4, 7.6],
        table_num="PL.4",
        caption="Phân bổ 131 tệp migration SQL của 11 dịch vụ có trạng thái",
        font_size=9.0,
        align_cols=["L", "L", "C", "L"],
    )

    # PHỤ LỤC D: Hướng dẫn cài đặt, chạy thử & kiểm thử
    add_h2(doc, "Phụ lục D. Hướng dẫn cài đặt, khởi chạy và thực thi kiểm thử hệ thống")
    add_para(
        doc,
        "Hệ thống dựng được trên máy cục bộ (Docker Desktop hoặc Linux, khuyến nghị từ 16 GB RAM, 4 vCPU) bằng "
        "các lệnh dưới đây:",
    )
    add_code_block(
        doc,
        "# 1. Tạo cấu hình môi trường và dựng hệ thống\n"
        "cp .env.example .env\n"
        "make up                       # 21 container mặc định\n"
        "make obs-up                   # (tùy chọn) Prometheus, Loki, Tempo, Grafana, AIOps\n\n"
        "# 2. Nạp dữ liệu mẫu (idempotent): 14 cửa hàng, 8 mẫu giao diện, tài khoản demo\n"
        "make seed\n"
        "# (Tùy chọn) Sinh 20.000 sản phẩm để đo tìm kiếm\n"
        "cd tools/catalog-gen && go run ./cmd/catalog-gen --count 20000 \\\n"
        "    --gateway-url http://localhost:8080 --image-pool <tệp JSON ảnh>\n\n"
        "# 3. Địa chỉ truy cập\n"
        "# - Cổng nền tảng, Seller, Admin : http://nexusmart.localhost:3300\n"
        "# - Storefront mẫu              : http://bach-dang.nexusmart.localhost:3300\n"
        "# - API Gateway                 : http://localhost:8080/healthz\n"
        "# - Mailpit (email OTP cục bộ)  : http://localhost:8025\n"
        "# - Grafana                     : http://localhost:3400\n\n"
        "# 4. Chạy kiểm thử\n"
        "make test                     # unit test Go, Rust, Python\n"
        "make test-db                  # kiểm thử với PostgreSQL thật\n"
        "cd web && npm test            # unit test web\n"
        "make e2e                      # E2E backend qua API Gateway\n"
        "make e2e-web                  # E2E qua BFF, tách cửa hàng theo Host\n"
        "cd tests/playwright && npm test   # kiểm thử trình duyệt\n"
        "make eval-assistant           # 100 ca eval + 36 ca prompt injection\n\n"
        "# 5. Diễn tập khôi phục và triển khai Kubernetes cục bộ (kind)\n"
        "bash tools/backup/restore-drill.sh\n"
        "make helm-lint && make deploy",
        caption="Lệnh dựng hệ thống, nạp dữ liệu mẫu và chạy kiểm thử",
    )

    add_callout(
        doc,
        "Tài khoản kiểm thử (môi trường cục bộ)",
        [
            "make seed tạo tài khoản người mua demo, tài khoản người bán cho các cửa hàng mẫu và tài khoản quản "
            "trị (xem tools/seed/README.md và kịch bản trình diễn docs/DEMO.md). Khi chạy cục bộ, email OTP và "
            "thông báo đơn hàng xem được trên Mailpit (http://localhost:8025), không cần máy chủ SMTP ngoài.",
        ],
    )
