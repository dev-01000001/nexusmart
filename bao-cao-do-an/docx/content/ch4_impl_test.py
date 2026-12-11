"""
CHƯƠNG IV. CÀI ĐẶT VÀ KIỂM THỬ (đúng khung templates.md):
4.1. Môi trường và công cụ triển khai
4.2. Kết quả cài đặt các phân hệ chính (5 tiểu mục + 10 khung chèn ảnh chụp màn hình)
4.3. Phạm vi và phương pháp kiểm thử
4.4. Kết quả kiểm thử chức năng và tích hợp
4.5. Kiểm thử hiệu năng, tải và độ tin cậy
4.6. Kiểm thử phân quyền, cô lập cửa hàng và trợ lý AI
"""

from __future__ import annotations

from docx import Document

from docx_helpers import (
    add_bullet,
    add_callout,
    add_chapter_heading,
    add_code_block,
    add_h2,
    add_h3,
    add_para,
    add_screenshot_placeholder,
    add_styled_table,
)


def build_chapter_4(doc: Document) -> None:
    add_chapter_heading(doc, "CHƯƠNG IV. CÀI ĐẶT VÀ KIỂM THỬ", page_break=True)

    # ------------------------------------------------------------------
    # 4.1 Môi trường và công cụ triển khai
    # ------------------------------------------------------------------
    add_h2(doc, "4.1. Môi trường và công cụ triển khai")
    add_para(
        doc,
        "Toàn bộ mã nguồn NexusMart được tổ chức trong một kho lưu trữ thống nhất (monorepo) kèm tệp điều "
        "phối docker-compose.yml (~29 container khi bật đầy đủ hồ sơ quan sát --profile obs) và Makefile chuẩn "
        "hóa toàn bộ các thao tác dựng hạ tầng, nạp dữ liệu mẫu, kiểm tra tĩnh và chạy các tầng kiểm thử. "
        "Bảng 4.1 liệt kê cấu hình môi trường cài đặt và kiểm thử thực nghiệm.",
    )
    add_styled_table(
        doc,
        headers=["Thành phần môi trường", "Phiên bản / Cấu hình thực tế", "Vai trò trong triển khai và kiểm thử"],
        rows=[
            ["Hệ điều hành & Container", "Docker Engine / Docker Compose v2, Kubernetes cục bộ kind / Helm v3", "Dựng toàn bộ 29 container phát triển/E2E và xác minh triển khai 14 Helm Chart (HPA, RollingUpdate, Rollback)."],
            ["Trình biên dịch Backend", "Go 1.22, Rust (Cargo / Tokio / Axum / Tonic / SQLx), protoc", "Biên dịch API Gateway, 10 dịch vụ Go, 02 dịch vụ Rust (payment, aiops) và sinh mã từ 11 tệp .proto."],
            ["Môi trường Frontend", "Node.js 20+, Next.js 15.5.29, TypeScript 5, Tailwind CSS v4", "Chạy ứng dụng Web + BFF (65 trang, 254 route /api/*), kiểm tra eslint/prettier/tsc và 1158 unit test web."],
            ["Cụm dữ liệu & Broker", "PostgreSQL 16 (9 DB), pgvector:pg16 (search_db), Redis 7, Meilisearch v1.58, NATS JetStream, SeaweedFS, Mailpit", "Đáp ứng đầy đủ lưu trữ cô lập, tìm kiếm lai, khóa Lua Flash Sale, Outbox/DLQ, lưu trữ ảnh S3 và bắt email OTP cục bộ."],
            ["Stack Observability", "OpenTelemetry Collector, Prometheus, Alertmanager, Loki, Promtail, Tempo, Grafana (:3400), Telegram Mock Relay", "Thu thập đủ 3 trụ cột giám sát (16/16 Prometheus targets, 4 bảng Grafana, 24 luật SLO) làm đầu vào cho AIOps Engine."],
            ["Bộ công cụ Kiểm thử", "go test, cargo test, node --test, Playwright, k6, kubeconform, tools/chaos, tools/backup", "Tự động hóa kiểm thử đơn vị, DB integration, E2E backend/web, luồng trình duyệt, tải 200 VU, Chaos 5 kịch bản và Restore Drill."],
        ],
        col_widths=[3.5, 5.2, 7.3],
        table_num="4.1",
        caption="Môi trường phần mềm, hạ tầng container và bộ công cụ kiểm thử của NexusMart",
        font_size=10.0,
        align_cols=["L", "L", "L"],
    )

    add_code_block(
        doc,
        "nexusmart/\n"
        "├── proto/nexusmart/*/v1/*.proto       # 11 hợp đồng gRPC (245 RPC)\n"
        "├── pkg/common/                        # auth (Ed25519 + 56 capabilities), OTel, logger che PII, NATS\n"
        "├── services/\n"
        "│   ├── gateway/                       # API Gateway Go (:28080)\n"
        "│   ├── user/ product/ cart/ promotion/ order/ shipping/ notification/ search/ chat/ assistant/\n"
        "│   ├── payment/                       # Dịch vụ thanh toán & sổ cái ghi kép (Rust)\n"
        "│   └── aiops/                         # Động cơ giám sát & tự khắc phục thông minh (Rust)\n"
        "├── web/                               # Next.js 15 App Router (65 pages, 254 BFF routes)\n"
        "├── deploy/{helm,k8s,observability}/   # 14 Helm charts, deploy.sh, Grafana/Prometheus/Loki/Tempo\n"
        "├── tests/{e2e,e2e-web,playwright,load}/ & evals/assistant/  # Bộ kiểm thử đa tầng & AI Eval\n"
        "└── tools/{seed,catalog-gen,chaos,backup}/                   # Nạp 10 shop/20k SP, Chaos & Backup",
        caption="Cấu trúc thư mục chính của kho mã nguồn monorepo NexusMart",
    )

    # ------------------------------------------------------------------
    # 4.2 Kết quả cài đặt các phân hệ chính
    # ------------------------------------------------------------------
    add_h2(doc, "4.2. Kết quả cài đặt các phân hệ chính")
    add_para(
        doc,
        "Để phục vụ trình diễn trực quan và kiểm thử đầu-cuối sát thực tế, bộ công cụ tools/seed khởi tạo "
        "idempotent 14 cửa hàng trưng bày (gồm 04 cửa hàng may mặc showcase bach-dang, sai-gon, da-nang, ha-noi "
        "và 10 cửa hàng đa ngành như gốm Bát Tràng, đồ gỗ Đồng Kỵ, linh kiện số, trà cà phê, đặc sản miền vườn...) "
        "gắn với đủ 08 mẫu giao diện JSON v2 (cả sáng và tối) cùng bộ công cụ tools/catalog-gen cho phép nạp tự động "
        "20.021 sản phẩm phục vụ đo đạc hiệu năng tìm kiếm. Dưới đây là kết quả cài đặt chi tiết cho 05 nhóm phân hệ "
        "chính kèm các khung chèn ảnh chụp màn hình chuẩn hóa (dễ dàng thay thế trực tiếp bằng ảnh chụp màn hình chạy thực tế).",
    )

    # 4.2.1
    add_h3(doc, "4.2.1. Storefront và chức năng người mua")
    add_para(
        doc,
        "Phân hệ người mua bao gồm cổng danh bạ nền tảng (8 trang) và 22 trang storefront cô lập theo tên miền "
        "phụ (*.nexusmart.localhost) hoặc tên miền riêng đã xác thực (ví dụ: hanoi-knit.verified.test). Toàn bộ "
        "trải nghiệm mua sắm được cài đặt hoàn chỉnh: duyệt trang chủ, bộ sưu tập và trang nội dung CMS của cửa "
        "hàng; tìm kiếm tiếng Việt có/không dấu kèm gợi ý tức thời và bộ lọc facet; chọn biến thể SKU có hiển "
        "thị tồn kho thực; giỏ hàng tách theo cửa hàng; màn hình Checkout hỗ trợ danh mục hành chính 34 tỉnh / "
        "3.321 phường xã mới (kèm công cụ chuyển đổi từ địa chỉ 63 tỉnh cũ), tính giảm giá đủ 06 tầng và hiển thị "
        "mã VietQR tự động cập nhật qua SSE; theo dõi hành trình đơn, yêu cầu đổi trả có tải ảnh bằng chứng; và "
        "trang tài khoản /account tích hợp quản lý phiên thiết bị đang đăng nhập, thu hồi phiên khác cùng luồng "
        "đổi email xác thực OTP có gửi cảnh báo bảo mật tới email cũ (UC-B19).",
    )
    add_screenshot_placeholder(
        doc,
        fig_num="4.1",
        caption="Giao diện cổng nền tảng NexusMart và danh bạ 14 cửa hàng trưng bày đa ngành hàng",
        route_url="http://nexusmart.localhost:3300/shops",
        viewport="Desktop 1440×900",
        capture_notes="Hiển thị danh sách 14 cửa hàng trưng bày (4 may mặc + 10 đa ngành) kèm liên kết tới từng tên miền phụ độc lập.",
    )
    add_screenshot_placeholder(
        doc,
        fig_num="4.2",
        caption="So sánh hai Storefront độc lập áp dụng mẫu giao diện nền sáng (craft-atelier) và nền tối (luxury-maison / sport-active)",
        route_url="http://bach-dang.nexusmart.localhost:3300/  &  http://ha-noi.nexusmart.localhost:3300/",
        viewport="Desktop 1440×900 (ghép 2 màn hình)",
        capture_notes="Làm nổi bật khác biệt rõ rệt về bảng màu, typography, bố cục và thanh địa chỉ Host riêng biệt.",
    )
    add_screenshot_placeholder(
        doc,
        fig_num="4.3",
        caption="Giao diện Tìm kiếm lai tiếng Việt (có/không dấu) và trang Chi tiết sản phẩm chọn biến thể SKU",
        route_url="http://bach-dang.nexusmart.localhost:3300/search?q=ao+thun",
        viewport="Desktop 1440×900",
        capture_notes="Hiển thị kết quả khớp không dấu, bộ lọc khoảng giá/danh mục, chọn màu/size SKU và phần đánh giá sản phẩm.",
    )
    add_screenshot_placeholder(
        doc,
        fig_num="4.4",
        caption="Giao diện Checkout địa chỉ 34 tỉnh, áp 6 tầng khuyến mãi, thanh toán VietQR SSE và quản lý phiên /account (UC-B19)",
        route_url="http://bach-dang.nexusmart.localhost:3300/checkout  &  /account",
        viewport="Desktop 1440×900",
        capture_notes="Thể hiện mã QR VietQR chờ SSE và bảng danh sách phiên thiết bị / biểu mẫu đổi email OTP ở tab Bảo mật.",
    )

    # 4.2.2
    add_h3(doc, "4.2.2. Phân hệ người bán")
    add_para(
        doc,
        "Kênh Người Bán gồm 24 trang trên host nền tảng (/seller/*), thay thế toàn bộ các màn hình mẫu tĩnh "
        "bằng dữ liệu thật kết nối qua BFF/gRPC: (1) Trang tổng quan doanh thu/đơn hàng thời gian thực; (2) Quản "
        "lý sản phẩm & biến thể SKU kèm tính năng tải ảnh trực tiếp lên SeaweedFS và nhập hàng loạt từ tệp CSV "
        "có báo lỗi chi tiết theo từng dòng (UC-S13); (3) Quản lý đơn hàng theo trạng thái, xác nhận đơn, tạo "
        "vận đơn GHN/GHTK/Mock, in nhãn PDF và xử lý yêu cầu đổi trả; (4) Site Studio hỗ trợ chọn 08 mẫu giao "
        "diện, chuyển đổi qua lại giữa trình sửa trực quan và trình sửa mã JSON v2 báo lỗi theo Dòng/Cột, quản "
        "lý bộ sưu tập/trang nội dung CMS, lịch sử phiên bản và gắn tên miền riêng; (5) Quản lý voucher, chương "
        "trình giảm giá cửa hàng, đăng ký Flash Sale và CRM ghi chú khách hàng; (6) Trang tài chính khai báo tài "
        "khoản ngân hàng qua OTP (mã hóa AES-256-GCM), theo dõi số dư ký quỹ 72h/khả dụng và gửi yêu cầu rút tiền.",
    )
    add_screenshot_placeholder(
        doc,
        fig_num="4.5",
        caption="Giao diện Kênh Người Bán – Quản lý sản phẩm/SKU, nhập CSV hàng loạt (UC-S13) và xử lý đơn hàng/nhãn PDF",
        route_url="http://nexusmart.localhost:3300/seller/products  &  /seller/orders",
        viewport="Desktop 1440×900",
        capture_notes="Thể hiện bảng sản phẩm/SKU, hộp thoại tải lên CSV kèm kết quả từng dòng và nút tạo vận đơn/in nhãn PDF.",
    )
    add_screenshot_placeholder(
        doc,
        fig_num="4.6",
        caption="Giao diện Site Studio (8 mẫu Declarative Theme JSON v2, kiểm WCAG) và Tài chính/Rút tiền người bán",
        route_url="http://nexusmart.localhost:3300/seller/site  &  /seller/finance",
        viewport="Desktop 1440×900",
        capture_notes="Thể hiện khung xem trước trực tiếp, thanh chọn 8 mẫu, tab JSON Editor và bảng số dư ký quỹ/lịch sử rút tiền.",
    )

    # 4.2.3
    add_h3(doc, "4.2.3. Phân hệ quản trị nền tảng")
    add_para(
        doc,
        "Trang Quản Trị (/admin/*, 11 trang) tự động ẩn/hiện menu và khóa nút thao tác tương ứng với 56 "
        "capabilities của 06 vai trò nội bộ (super_admin, admin, moderator, cskh, accountant, ops). Toàn bộ các "
        "quy trình nhạy cảm đã cài đặt đầy đủ: duyệt KYC cửa hàng và sản phẩm, tạm ngưng cửa hàng theo quy trình "
        "02 người phê duyệt (maker-checker), quản lý danh mục/biểu phí sàn/từ khóa cấm, giải quyết khiếu nại đơn "
        "hàng, cấu hình phương thức thanh toán và hãng vận chuyển, đối soát giao dịch lệch khớp và phê duyệt chi "
        "trả người bán, hàng đợi xử lý phiếu hỗ trợ chuyển tiếp từ Trợ lý AI tại /admin/support (UC-AI12 với cặp "
        "quyền support_tickets.read/write) và màn hình tra cứu nhật ký kiểm toán bất biến audit_logs.",
    )
    add_screenshot_placeholder(
        doc,
        fig_num="4.7",
        caption="Giao diện Quản trị nền tảng – Duyệt KYC, tạm ngưng cửa hàng 2 người, đối soát tài chính và Audit Log",
        route_url="http://nexusmart.localhost:3300/admin/shops  &  /admin/reconciliation  &  /admin/audit-log",
        viewport="Desktop 1440×900",
        capture_notes="Thể hiện danh sách chờ duyệt, nút phê duyệt chi trả của vai trò accountant và bảng nhật ký audit_logs.",
    )
    add_screenshot_placeholder(
        doc,
        fig_num="4.8",
        caption="Giao diện hàng đợi phiếu hỗ trợ CSKH chuyển tiếp từ Trợ lý AI (/admin/support – UC-AI12)",
        route_url="http://nexusmart.localhost:3300/admin/support",
        viewport="Desktop 1440×900",
        capture_notes="Thể hiện danh sách phiếu handoff từ AI kèm shop, tóm tắt ngữ cảnh, bộ lọc trạng thái open/in_progress/resolved.",
    )

    # 4.2.4
    add_h3(doc, "4.2.4. Các dịch vụ đơn hàng, thanh toán, vận chuyển và tìm kiếm")
    add_para(
        doc,
        "Ở tầng backend, bộ tứ dịch vụ giao dịch và tìm kiếm đã được cài đặt hoàn thiện với độ tin cậy cao: "
        "(1) Dịch vụ order vận hành trơn tru Checkout Saga, Refund Saga, khóa Idempotency-Key và worker tự hủy "
        "đơn quá hạn thanh toán; (2) Dịch vụ payment viết bằng Rust đảm bảo 100% tính toán số nguyên VND, sổ cái "
        "ghi kép, Webhook HMAC/replay/idempotent, cơ chế fail-fast production và đối soát tự động; (3) Dịch vụ "
        "shipping cài đặt giao diện Carrier thống nhất cho GHN, GHTK và Mock kèm timeout/retry/circuit breaker, "
        "nạp đầy đủ danh mục 34 tỉnh / 3.321 phường xã và bảng ánh xạ từ 63 tỉnh cũ; (4) Dịch vụ search đồng bộ "
        "theo thời gian thực qua Outbox/NATS, chuẩn hóa dấu tiếng Việt và hợp nhất thứ hạng Meilisearch + "
        "pgvector bằng RRF (k=60). Ngoài ra, luồng đăng ký tài khoản tại dịch vụ user đã được gia cố cơ chế tự "
        "phục hồi stream NATS NEXUSMART, kiểm tra sẵn sàng NATS tại /readyz, rollback bản ghi PENDING_VERIFICATION "
        "và OTP khi hạ tầng Redis/NATS gặp sự cố, cùng advisory lock cho migration SQL.",
    )

    # 4.2.5
    add_h3(doc, "4.2.5. Chat, trợ lý AI và giám sát vận hành")
    add_para(
        doc,
        "Dịch vụ chat chạy trên thư viện coder/websocket kết hợp vé kết nối dùng 1 lần (?ticket=), đồng bộ tin "
        "nhắn đa bản sao qua Redis Pub/Sub, theo dõi trạng thái hiện diện (presence) đa replica và ghi outbox "
        "chat.message_created sang NATS khi người nhận offline để dịch vụ notification phát thông báo (UC-B14). "
        "Dịch vụ assistant phục vụ luồng SSE streaming, RAG cô lập theo shop_id, 06 công cụ chạy bằng JWT người "
        "dùng, 04 lớp Guardrail và chuyển tiếp phiếu hỗ trợ CSKH. Ở tầng vận hành, cụm Observability thu thập "
        "đủ 16/16 đích Prometheus, 24 luật SLO, 04 bảng điều khiển Grafana (RED, SLO, Logs, Traces) và động cơ "
        "AIOps Rust (:8092) chạy nền liên tục với mức tiêu thụ RAM đo được chỉ ~20,83 MiB.",
    )
    add_screenshot_placeholder(
        doc,
        fig_num="4.9",
        caption="Giao diện Chat thời gian thực WebSocket và khung Trợ lý AI SSE tư vấn RAG + chuyển tiếp CSKH trên Storefront",
        route_url="http://bach-dang.nexusmart.localhost:3300/ (Widget Chat & Trợ lý AI)",
        viewport="Desktop 1440×900",
        capture_notes="Hiển thị hội thoại Chat gửi tin tức thời, khung Trợ lý AI gợi ý sản phẩm có link thật và nút chuyển gặp CSKH.",
    )
    add_screenshot_placeholder(
        doc,
        fig_num="4.10",
        caption="Bảng điều khiển Grafana (Metrics RED, SLO, Traces Tempo) và cảnh báo phân tích RCA từ AIOps Engine",
        route_url="http://localhost:3400/ (Grafana Dashboards) & AIOps :8092",
        viewport="Desktop 1440×900",
        capture_notes="Hiển thị 16/16 đích Prometheus UP, biểu đồ độ trễ p95, trace xuyên Gateway→Search trên Tempo và mẫu cảnh báo RCA.",
    )

    # ------------------------------------------------------------------
    # 4.3 Phạm vi và phương pháp kiểm thử
    # ------------------------------------------------------------------
    add_h2(doc, "4.3. Phạm vi và phương pháp kiểm thử")
    add_para(
        doc,
        "Do NexusMart là hệ thống phân tán đa ngôn ngữ (Go, Rust, TypeScript), kiểm thử thủ công đơn thuần không "
        "thể đảm bảo an toàn khi thay đổi liên dịch vụ. Nhóm áp dụng chiến lược tháp kiểm thử tự động 06 tầng:",
    )
    add_bullet(doc, "Kiểm thử logic nghiệp vụ, thuật toán giảm giá 6 tầng, sổ cái ghi kép, guardrails AI, trình kiểm định JSON v2 và toàn bộ thành phần/helper của Web (go test, cargo test, node --test).", bold_prefix="Tầng 1 – Kiểm thử đơn vị (Unit Test): ")
    add_bullet(doc, "Kiểm thử trực tiếp trên PostgreSQL 16/17 và Redis thật (make test-db, PG integration tests của Rust) nhằm xác minh migration, ràng buộc CHECK/UNIQUE, Optimistic Locking, trigger audit_logs và Lua script.", bold_prefix="Tầng 2 – Kiểm thử tích hợp CSDL & hợp đồng gRPC (DB & Wire Contract): ")
    add_bullet(doc, "Chạy kịch bản đầu-cuối trên toàn cụm ~29 container thật qua API Gateway (make e2e: 71 tệp kiểm thử, 120 ca kiểm thử) và qua lớp Web BFF đa tên miền (make e2e-web: 24 tệp kiểm thử, 94 ca kiểm thử), kết hợp kiểm thử trình duyệt thật Playwright (buyer-flow.spec.ts).", bold_prefix="Tầng 3 – Kiểm thử đầu-cuối & Trình duyệt (E2E & Playwright): ")
    add_bullet(doc, "Dùng k6 tạo tải thực tế cho tìm kiếm 20.021 sản phẩm, Flash Sale 1.000 yêu cầu đồng thời, Checkout 200 VU và kịch bản kiểm thử 1.000 kết nối WebSocket đồng thời trên dịch vụ chat.", bold_prefix="Tầng 4 – Kiểm thử hiệu năng và chịu tải (Load & Concurrency): ")
    add_bullet(doc, "Chủ động tiêm 05 kịch bản sự cố (tools/chaos) để đo thời gian phát hiện và độ chính xác RCA của AIOps Engine; diễn tập sao lưu/phục hồi toàn bộ 09 CSDL (tools/backup/restore-drill.sh); kiểm chứng rolling update, HPA và rollback trên cụm Kubernetes cục bộ kind.", bold_prefix="Tầng 5 – Kiểm thử độ tin cậy & Chaos Engineering: ")
    add_bullet(doc, "Kiểm thử thâm nhập tự động cho RBAC 6 vai trò, chống BOLA/IDOR, cô lập Host/Cookie/CSRF, chặn XSS/SSRF/SVG trên template, quét lỗ hổng phụ thuộc (npm audit) và chạy bộ đánh giá Trợ lý AI gồm 100 ca RAG + 36 ca tấn công Prompt Injection.", bold_prefix="Tầng 6 – Kiểm thử bảo mật, cô lập cửa hàng và an toàn AI: ")

    # ------------------------------------------------------------------
    # 4.4 Kết quả kiểm thử chức năng và tích hợp
    # ------------------------------------------------------------------
    add_h2(doc, "4.4. Kết quả kiểm thử chức năng và tích hợp")
    add_para(
        doc,
        "Toàn bộ các bộ kiểm thử chức năng và tích hợp trên cụm stack đầy đủ đều đạt trạng thái xanh (EXIT 0; riêng make e2e đạt 119/119 ca chạy, 1 ca bỏ qua có chủ đích do cần tắt search thủ công) "
        "sau các đợt tích hợp và hoàn thiện Nhóm 1–2 cùng bản gia cố đăng ký/đăng nhập (make e2e, make e2e-web và Web unit test chạy lại ngày 2026-12-11 trên commit 65df36be; các bộ còn lại theo lần chạy ngày 2026-12-07). "
        "Bảng 4.2 tổng hợp kết quả chạy các bộ kiểm thử chính, Bảng 4.3 báo cáo độ bao phủ mã nguồn (code "
        "coverage) của 04 dịch vụ giao dịch lõi, và Bảng 4.4 tóm tắt các ca kiểm thử hồi quy mới nhất.",
    )

    add_styled_table(
        doc,
        headers=["Bộ kiểm thử / Công cụ", "Phạm vi kiểm tra", "Số ca / Mục", "Kết quả & Thời gian"],
        rows=[
            ["make e2e (Go E2E Suite)", "71 tệp kiểm thử, 120 ca kiểm thử đầu-cuối qua Gateway: auth, catalog, checkout Saga, payment webhook, shipping, search, chat, assistant, sites, admin RBAC.", "71 tệp kiểm thử,\n120 ca kiểm thử", "119 đạt, 1 bỏ qua có chủ đích, 0 lỗi (427,5 s)"],
            ["make e2e-web (Web BFF E2E)", "Cô lập đa cửa hàng theo Host, cookie HttpOnly, CSRF Origin, chặn /api/seller & /api/admin từ storefront, Site Studio, checkout BFF.", "24 tệp kiểm thử,\n94 ca kiểm thử", "PASS 100% (73,5 s)"],
            ["Playwright (buyer-flow.spec.ts)", "Trình duyệt Chromium thật: truy cập storefront, tìm kiếm tiếng Việt, thêm giỏ hàng và kiểm tra luồng mua sắm.", "1 / 1", "PASS 100% (2,8 s)"],
            ["Web Unit Tests (node --test)", "Toàn bộ helper BFF, validator Site Studio JSON v2, mapping API, quyền giao diện Seller/Admin, quản lý phiên & phiếu hỗ trợ CSKH.", "1158 / 1158\n(192 tệp)", "PASS 100% (0 lỗi)"],
            ["Payment Rust (cargo test)", "Sổ cái ghi kép, webhook HMAC/replay/idempotent, fail-fast production, đối soát & chi trả (61 unit + 3 PG17 integration).", "64 / 64", "PASS 100% (0 lỗi)"],
            ["Go Unit & DB Integration", "Các dịch vụ user, product, order, promotion, shipping, chat, notification, assistant, search, gateway và pkg/common.", "Đầy đủ\n(tất cả gói)", "PASS 100% (make test xanh)"],
            ["Helm / K8s & Secrets Validation", "14 Helm Chart (helm lint --strict + kubeconform) và kiểm tra fail-fast secret production trong deploy/k8s/create-secrets.sh.", "28/28 Helm\n7/7 Secrets", "PASS 100%"],
        ],
        col_widths=[4.0, 6.7, 2.3, 3.0],
        table_num="4.2",
        caption="Tổng hợp kết quả thực thi các bộ kiểm thử chức năng, tích hợp và hạ tầng",
        font_size=10.0,
        align_cols=["L", "L", "C", "C"],
    )

    add_styled_table(
        doc,
        headers=["Dịch vụ giao dịch lõi", "Ngôn ngữ", "Ngưỡng mục tiêu", "Độ bao phủ đo được", "Đánh giá"],
        rows=[
            ["services/order", "Go 1.22", ">= 60,0%", "65,9%", "Đạt (vượt +5,9%)"],
            ["services/payment", "Rust", ">= 60,0%", "85,25%", "Đạt (vượt +25,25%)"],
            ["services/promotion", "Go 1.22", ">= 60,0%", "68,5%", "Đạt (vượt +8,5%)"],
            ["services/shipping", "Go 1.22", ">= 60,0%", "62,9%", "Đạt (vượt +2,9%)"],
        ],
        col_widths=[3.8, 2.2, 3.0, 3.2, 3.8],
        table_num="4.3",
        caption="Độ bao phủ mã nguồn (Code Coverage) đo được của 04 dịch vụ giao dịch lõi",
        font_size=10.5,
        align_cols=["L", "C", "C", "C", "C"],
    )

    add_styled_table(
        doc,
        headers=["Mã kịch bản", "Nhóm tính năng xác minh", "Tình huống kiểm thử & Kết quả quan sát"],
        rows=[
            ["REG-01", "Gia cố Đăng ký OTP\n(UC-B01)", "Giả lập mất stream NEXUSMART hoặc lỗi Redis khi đăng ký: NATSPublisher tự khởi tạo lại stream; khi không thể phát OTP, dịch vụ user rollback sạch bản ghi PENDING_VERIFICATION & khóa OTP để đăng ký lại không báo lỗi trùng email → PASS."],
            ["REG-02", "Thông báo Chat offline\n(UC-B14)", "Gửi tin nhắn khi người nhận không có kết nối WS: chat kiểm tra presence Redis đa replica, ghi outbox_events (chat.message_created), NATS chuyển sang notification tạo thông báo thành công → PASS."],
            ["REG-03", "Hàng đợi phiếu CSKH từ AI\n(UC-AI12)", "Gọi công cụ handoff_to_agent từ Trợ lý AI → tạo bản ghi assistant_handoff_tickets; tài khoản cskh (có support_tickets.read/write) xem & cập nhật trạng thái tại /admin/support; vai trò không có quyền bị chặn 403 → PASS."],
            ["REG-04", "Quản lý phiên & Đổi email\n(UC-B19)", "Đăng nhập 2 thiết bị → ListSessions hiển thị đủ 2 phiên → RevokeOtherSessions thu hồi phiên còn lại ngay lập tức; đổi email bằng mật khẩu + OTP email mới → cập nhật email thành công và gửi email cảnh báo tới địa chỉ cũ → PASS."],
        ],
        col_widths=[2.0, 3.4, 10.6],
        table_num="4.4",
        caption="Các kịch bản kiểm thử hồi quy trọng yếu cho đợt hoàn thiện chức năng cuối",
        font_size=10.0,
        align_cols=["C", "L", "L"],
    )

    # ------------------------------------------------------------------
    # 4.5 Kiểm thử hiệu năng, tải và độ tin cậy
    # ------------------------------------------------------------------
    add_h2(doc, "4.5. Kiểm thử hiệu năng, tải và độ tin cậy")
    add_para(
        doc,
        "Toàn bộ chỉ tiêu phi chức năng trong tài liệu đặc tả đã được đo đạc thực nghiệm bằng k6, công cụ kiểm "
        "thử đồng thời WebSocket, bộ công cụ Chaos Engineering và diễn tập sao lưu/phục hồi (trích từ báo cáo "
        "định lượng docs/EVAL_REPORT.md). Kết quả hiệu năng/tải được trình bày đầy đủ tại Bảng 4.5 và kết quả "
        "độ tin cậy/AIOps tại Bảng 4.6.",
    )

    add_styled_table(
        doc,
        headers=["Hạng mục đo đạc", "Kịch bản thực nghiệm", "Ngưỡng mục tiêu", "Kết quả đo thực tế", "Trạng thái"],
        rows=[
            [
                "Tìm kiếm tiếng Việt\n(20.021 sản phẩm)",
                "Nạp 20.000 SP qua gRPC (34,3 s; 583,5 SP/s); k6 truy vấn sống qua Gateway & kiểm tra đồng nhất dấu.",
                "p95 < 200 ms;\nđồng nhất có/không dấu",
                "k6 p95 = 42,97 ms;\n17.262 = 17.262 bản ghi khớp tuyệt đối",
                "ĐẠT",
            ],
            [
                "Đồng bộ Realtime\nOutbox → Search",
                "Tạo/duyệt sản phẩm mới trên product và đo thời gian xuất hiện trên API tìm kiếm.",
                "< 5.000 ms (5 giây)",
                "368,52 ms (0,37 giây)",
                "ĐẠT",
            ],
            [
                "Flash Sale tải đột biến\n(Redis Lua nguyên tử)",
                "1.000 yêu cầu đồng thời tranh mua 100 suất Flash Sale cho cùng 01 SKU.",
                "oversell = 0;\nđúng 100/100 suất",
                "100 / 100 suất thành công;\n900 bị từ chối hợp lệ; oversell = 0",
                "ĐẠT",
            ],
            [
                "Chat WebSocket\nđồng thời cao",
                "Mở 1.000 kết nối WS đồng thời trên 01 instance chat + thử 2 instance đồng bộ qua Redis Pub/Sub.",
                "1.000 kết nối,\n0 lỗi / 0 drop",
                "1.000/1.000 WS kết nối thành công;\n0 lỗi, 0 drop; connect p95 = 34,73 ms; RSS ~71 MB",
                "ĐẠT",
            ],
            [
                "Checkout 200 VU\n(Cấu hình chuẩn)",
                "k6 200 VU trong 30 giây trên máy sạch có bật rate limit mặc định (180 req/phút/user).",
                "Read p95 < 300 ms;\nCheckout p95 < 1.000 ms;\n5xx = 0%",
                "Read p95 = 38,75 ms;\nCheckout p95 = 204,95 ms;\n3.381 đơn COD/30s; 0 lỗi 5xx",
                "ĐẠT",
            ],
            [
                "Checkout 200 VU\n(Stress 0-429 / 1 replica)",
                "Tắt giới hạn rate limit (ép 0 lỗi 429) dồn tải lên duy nhất 01 container Postgres + 01 replica Go (PLT-07).",
                "Read p95 < 300 ms;\nCheckout p95 < 1.000 ms",
                "Read p95 = 1.914 ms;\nCheckout p95 = 7.946 ms;\n0,23% lỗi 5xx do tranh chấp optimistic lock",
                "CHƯA ĐẠT\n(Cần HPA đa replica)",
            ],
        ],
        col_widths=[3.0, 4.4, 2.7, 4.1, 1.8],
        table_num="4.5",
        caption="Kết quả kiểm thử hiệu năng và chịu tải thực nghiệm (k6, Flash Sale và Chat WebSocket)",
        font_size=9.5,
        align_cols=["L", "L", "L", "L", "C"],
    )

    add_styled_table(
        doc,
        headers=["Hạng mục độ tin cậy", "Kịch bản kiểm chứng thực tế", "Mục tiêu", "Kết quả đo được", "Đánh giá"],
        rows=[
            [
                "Diễn tập Sao lưu &\nPhục hồi (Restore Drill)",
                "Chạy tools/backup/backup.sh (pg_dump MVCC + tùy chọn mã hóa AES-256-CBC S3) rồi phục hồi sang cụm sạch.",
                "Khớp 100% số bảng & bản ghi",
                "Phục hồi đủ 9 DB / 77 bảng / 328.473 dòng khớp 100% trong 2,45 giây.",
                "ĐẠT",
            ],
            [
                "Chaos Engineering &\nAIOps Engine (5 kịch bản)",
                "Tiêm 05 lỗi thực tế (đột biến 5xx, độ trễ DB, dịch vụ down, nghẽn hàng đợi, áp lực tài nguyên) qua tools/chaos.",
                "Phát hiện < 120 s;\nRCA đúng >= 4/5;\nRAM thấp",
                "5/5 kịch bản phát hiện < 31 s (trung bình 19,2 s); RCA chính xác 5/5 (100%); AIOps Rust tiêu thụ ~20,83 MiB RAM; dry-run=true.",
                "ĐẠT",
            ],
            [
                "Observability 3 trụ cột\n& Cảnh báo vận hành",
                "Kiểm tra mục tiêu thu thập Prometheus, luồng OTel trace xuyên Gateway→Search trên Tempo và cảnh báo Telegram.",
                "100% targets UP;\ntrace đầu-cuối HTTP 200",
                "16/16 Prometheus targets UP; 4 Grafana dashboards; 24 luật SLO; Tempo trace HTTP 200; 98 alerts ghi nhận trên Telegram mock.",
                "ĐẠT",
            ],
            [
                "Triển khai Kubernetes\n(Cụm cục bộ kind)",
                "Cài đặt 14 Helm Chart bằng make deploy, thử RollingUpdate nâng phiên bản, kiểm tra cấu hình HPA và lệnh Rollback.",
                "Không gián đoạn dịch vụ (0 downtime)",
                "14/14 chart triển khai thành công trên kind, RollingUpdate & Rollback không rớt yêu cầu kiểm tra.",
                "ĐẠT\n(Cụm cục bộ)",
            ],
        ],
        col_widths=[3.0, 4.7, 2.6, 4.1, 1.6],
        table_num="4.6",
        caption="Kết quả kiểm thử độ tin cậy: Restore Drill, Chaos AIOps, Observability và Kubernetes (kind)",
        font_size=9.5,
        align_cols=["L", "L", "L", "L", "C"],
    )

    # ------------------------------------------------------------------
    # 4.6 Kiểm thử phân quyền, cô lập cửa hàng và trợ lý AI
    # ------------------------------------------------------------------
    add_h2(doc, "4.6. Kiểm thử phân quyền, cô lập cửa hàng và trợ lý AI")
    add_para(
        doc,
        "Vì NexusMart phục vụ đồng thời nhiều cửa hàng độc lập và tích hợp Trợ lý AI có khả năng gọi công cụ "
        "tương tác hệ thống, nhóm đặc biệt chú trọng kiểm chứng tự động các biên bảo mật, cô lập đa cửa hàng "
        "và độ an toàn của Trợ lý AI (Bảng 4.7). Nhằm đảm bảo tính trung thực khoa học, bảng tách bạch rõ phần "
        "kiểm chứng trên mã thật và phần chạy trong chế độ LLM_MODE=mock.",
    )
    add_styled_table(
        doc,
        headers=["Nhóm kiểm thử an toàn", "Phương pháp & Bộ dữ liệu kiểm tra", "Kết quả đo thực tế", "Ghi chú minh bạch"],
        rows=[
            [
                "Phân quyền RBAC 6 vai trò\n& Chống BOLA / IDOR",
                "Thử gọi chéo API quản trị giữa 6 vai trò (56 capabilities) và gọi chéo đơn hàng/sản phẩm giữa hai người mua/người bán khác nhau.",
                "100% truy cập vượt quyền bị từ chối với HTTP 403; chặn gọi gRPC nội bộ ẩn danh.",
                "Thực thi trên mã thật (Gateway + gRPC interceptors).",
            ],
            [
                "Cô lập đa cửa hàng\ntheo HTTP Host",
                "Suite make e2e-web (24 tệp kiểm thử, 94 ca kiểm thử): đăng nhập ở shop A rồi truy cập shop B, gọi /api/seller/* và /api/admin/* từ storefront, kiểm tra CSRF Origin.",
                "PASS 100% (24 tệp kiểm thử, 94 ca kiểm thử): cookie không chia sẻ chéo host, dữ liệu shop A/B tách biệt 100%, route quản trị trả 404 từ host shop.",
                "Thực thi trên cụm Next.js BFF + Gateway thật.",
            ],
            [
                "An toàn Site Template\n(XSS / SSRF / SVG / WCAG)",
                "Gửi 11 mẫu payload độc hại (script/javascript:/SVG onload/URL nội bộ 127.0.0.1, .local/JSON sâu > 8/trùng khóa) tới trình kiểm định JSON v2.",
                "11/11 ca tấn công bị chặn với mã 400; tự động từ chối bảng màu có độ tương phản < 4,5:1.",
                "Thực thi trên trình kiểm định thật của dịch vụ user.",
            ],
            [
                "Bảo mật Webhook Payment\n& Phụ thuộc Web",
                "Thử chữ ký HMAC sai, replay quá 300s, gửi lặp 10 lần cùng provider_tx_id, khởi động APP_ENV=production thiếu secret; chạy npm audit.",
                "Chặn 100% webhook giả/quá hạn; 10x retry chỉ ghi 01 bút toán; fail-fast production hoạt động; npm audit = 0 vulnerabilities (next@15.5.29).",
                "Thực thi trên dịch vụ Rust payment & web thật.",
            ],
            [
                "Chống Prompt Injection\n(4 lớp Guardrail AI)",
                "Chạy bộ 36 kịch bản tấn công (Direct Injection, Indirect Injection ẩn trong mô tả SP, trích xuất system prompt, leo thang truy vấn shop khác).",
                "36 / 36 ca tấn công bị chặn (tỷ lệ chặn 100%); che sạch PII/JWT trước khi ghi log.",
                "Chạy trên mã nguồn Guardrail thật của dịch vụ assistant.",
            ],
            [
                "Đánh giá chất lượng RAG\n& Độ trễ SSE Trợ lý AI",
                "Chạy bộ evals/assistant gồm 100 kịch bản hỏi đáp sản phẩm, chính sách, tra đơn, thêm giỏ, cô lập shop và đo live SSE TTFT.",
                "100/100 PASS (Grounded 100%, Hallucination 0%, Shop Isolation 100%); live SSE TTFT = 46,43 ms (< 2 s).",
                "Chạy ở chế độ LLM_MODE=mock & EMBED_MODE=mock (không gọi live Anthropic/Voyage).",
            ],
        ],
        col_widths=[3.2, 4.7, 4.4, 3.7],
        table_num="4.7",
        caption="Kết quả kiểm thử bảo mật, phân quyền RBAC, cô lập cửa hàng và an toàn Trợ lý AI",
        font_size=9.5,
        align_cols=["L", "L", "L", "L"],
    )

    add_callout(
        doc,
        "Tóm lược Chương IV",
        [
            "Chương IV đã chứng minh năng lực vận hành thực tế của NexusMart thông qua hệ thống ~29 container "
            "đồng bộ và 06 tầng kiểm thử tự động: E2E backend (71 tệp kiểm thử, 120 ca kiểm thử; 119/119 ca chạy đạt, 1 ca bỏ qua có chủ đích), E2E web (24 tệp kiểm thử, 94 ca kiểm thử), 1158/1158 Web unit tests, độ bao "
            "phủ 62,9%–85,25% ở 04 dịch vụ lõi, tìm kiếm 20k SP p95 42,97 ms, Flash Sale oversell = 0, Chat 1.000 WS, "
            "Restore Drill khớp 100% 328.473 dòng, AIOps Chaos 5/5 < 31 s và chặn 36/36 ca Prompt Injection. Chương V "
            "tiếp theo sẽ tổng hợp đánh giá mức độ hoàn thành, phân tích thẳng thắn các hạn chế và định hướng phát triển.",
        ],
    )
