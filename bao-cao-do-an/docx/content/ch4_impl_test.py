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
    add_screenshot,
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
        "Mã nguồn NexusMart nằm trong một kho chung (monorepo). Tệp docker-compose.yml khai báo 21 container "
        "mặc định (13 dịch vụ, web và các thành phần dữ liệu), thêm 9 container giám sát khi bật hồ sơ obs. "
        "Makefile gom các thao tác dựng hạ tầng, nạp dữ liệu mẫu, kiểm tra tĩnh và chạy kiểm thử. Bảng 4.1 liệt "
        "kê môi trường cài đặt và kiểm thử.",
    )
    add_styled_table(
        doc,
        headers=["Thành phần môi trường", "Phiên bản / Cấu hình thực tế", "Vai trò trong triển khai và kiểm thử"],
        rows=[
            ["Container và điều phối", "Docker Engine, Docker Compose v2; Kubernetes cục bộ kind, Helm v3", "Chạy 21 container mặc định (30 khi bật giám sát) cho phát triển và E2E; triển khai 14 Helm chart."],
            ["Biên dịch backend", "Go 1.22; Rust (Cargo, Tokio, Axum, Tonic, SQLx); protoc", "Biên dịch API Gateway, 10 dịch vụ Go, 02 dịch vụ Rust (payment, aiops) và sinh mã từ 11 tệp .proto."],
            ["Frontend", "Node.js 24, Next.js 15.5.29, React 19, TypeScript 5, Tailwind CSS v4", "Chạy web và BFF (65 trang, 254 route /api/*); eslint, prettier, tsc và unit test web."],
            ["Dữ liệu và message broker", "PostgreSQL 16 (10 CSDL), pgvector 0.8 trên PostgreSQL 16 (search_db), Redis 7, Meilisearch v1.58, NATS 2.10 JetStream, SeaweedFS, Mailpit", "Lưu trữ tách theo dịch vụ, tìm kiếm lai, Lua cho Flash Sale, Outbox/DLQ, lưu ảnh qua S3 và bắt email OTP khi chạy cục bộ."],
            ["Giám sát", "OpenTelemetry Collector, Prometheus, Alertmanager, Loki, Promtail, Tempo, Grafana 11.2 (:3400), Telegram relay giả lập", "Thu metric, log, trace; luật SLO và cảnh báo; 05 dashboard Grafana; dữ liệu đầu vào cho AIOps."],
            ["Công cụ kiểm thử", "go test, cargo test, node --test, Playwright, k6, kubeconform, tools/chaos, tools/backup", "Unit test, kiểm thử với CSDL thật, E2E backend và web, trình duyệt, tải, chaos và diễn tập khôi phục."],
        ],
        col_widths=[3.5, 5.2, 7.3],
        table_num="4.1",
        caption="Môi trường cài đặt, hạ tầng container và công cụ kiểm thử",
        font_size=10.0,
        align_cols=["L", "L", "L"],
    )

    add_code_block(
        doc,
        "nexusmart/\n"
        "├── proto/nexusmart/*/v1/*.proto       # 11 hợp đồng gRPC (284 RPC)\n"
        "├── pkg/common/                        # auth (Ed25519 + 56 capabilities), OTel, logger che PII, NATS\n"
        "├── services/\n"
        "│   ├── gateway/                       # API Gateway Go (:8080)\n"
        "│   ├── user/ product/ cart/ promotion/ order/ shipping/ notification/ search/ chat/ assistant/\n"
        "│   ├── payment/                       # Thanh toán và sổ cái ghi kép (Rust)\n"
        "│   └── aiops/                         # Phát hiện bất thường và tự khắc phục (Rust)\n"
        "├── web/                               # Next.js 15 App Router (65 pages, 254 BFF routes)\n"
        "├── deploy/{helm,k8s,observability}/   # 14 Helm charts, deploy.sh, Grafana/Prometheus/Loki/Tempo\n"
        "├── tests/{e2e,e2e-web,playwright,load}/ & evals/assistant/  # Kiểm thử nhiều tầng và eval trợ lý AI\n"
        "└── tools/{seed,catalog-gen,chaos,backup}/                   # Dữ liệu mẫu, catalog 20k SP, chaos, backup",
        caption="Cấu trúc thư mục chính của kho mã nguồn monorepo NexusMart",
    )

    # ------------------------------------------------------------------
    # 4.2 Kết quả cài đặt các phân hệ chính
    # ------------------------------------------------------------------
    add_h2(doc, "4.2. Kết quả cài đặt các phân hệ chính")
    add_para(
        doc,
        "Để trình diễn và kiểm thử đầu-cuối, tools/seed nạp lặp lại được (idempotent) 14 cửa hàng mẫu: 04 cửa "
        "hàng may mặc (ví dụ bach-dang, ha-noi) và 10 cửa hàng đa ngành (gốm Bát Tràng, đồ gỗ "
        "Đồng Kỵ, linh kiện số, trà và cà phê, đặc sản miệt vườn...). Công cụ tools/catalog-gen sinh thêm "
        "khoảng 20.000 sản phẩm để đo hiệu năng tìm kiếm. Các mục dưới đây mô tả kết quả cài đặt của 05 nhóm "
        "phân hệ. Ảnh giao diện được chụp ngày 12/12/2026 trên bản triển khai thật tại nexusmartai.store (desktop 1440×900) bằng tài khoản mẫu, chỉ xem, không tạo đơn hay sửa dữ liệu. Các khung còn trống cần tài khoản người bán hoặc quyền truy cập Grafana và sẽ được bổ sung sau.",
    )

    # 4.2.1
    add_h3(doc, "4.2.1. Storefront và chức năng người mua")
    add_para(
        doc,
        "Phân hệ người mua gồm 8 trang trên host nền tảng và 22 trang storefront theo tên miền phụ "
        "(*.nexusmart.localhost) hoặc tên miền riêng đã xác minh. Người mua có thể: xem trang chủ, bộ sưu tập và "
        "trang nội dung của cửa hàng; tìm kiếm tiếng Việt có hoặc không dấu, có gợi ý và bộ lọc; chọn biến thể "
        "SKU kèm tồn kho; dùng giỏ hàng tách theo cửa hàng; checkout với danh mục 34 tỉnh / 3.321 phường xã "
        "(có công cụ chuyển từ địa chỉ 63 tỉnh cũ), giảm giá 06 tầng và mã VietQR cập nhật trạng thái qua SSE; "
        "theo dõi đơn, gửi yêu cầu đổi trả kèm ảnh; đăng nhập bằng Google (UC-B11); và tại /account, xem và thu "
        "hồi phiên đăng nhập trên thiết bị khác, đổi email bằng OTP có gửi cảnh báo tới email cũ (UC-B19).",
    )
    add_screenshot(
        doc,
        "p_shops",
        fig_num="4.1",
        caption="Giao diện danh bạ cửa hàng trên host nền tảng",
        source_url="https://nexusmartai.store/shops",
        width_cm=13.0,
    )
    add_screenshot(
        doc,
        "s_home",
        fig_num="4.2",
        caption="Giao diện trang chủ storefront mẫu nền sáng (Xưởng Dệt Bạch Đằng)",
        source_url="https://bach-dang.nexusmartai.store/",
        width_cm=13.0,
    )
    add_screenshot(
        doc,
        "s_home_dark",
        fig_num="4.3",
        caption="Giao diện trang chủ storefront mẫu nền tối (Dệt Kim Hà Nội)",
        source_url="https://ha-noi.nexusmartai.store/",
        width_cm=13.0,
    )
    add_screenshot(
        doc,
        "s_pdp",
        fig_num="4.4",
        caption="Giao diện chi tiết sản phẩm và chọn biến thể SKU",
        source_url="https://bach-dang.nexusmartai.store/products/ao-thun-cotton-compact-xanh-than",
        width_cm=13.0,
    )
    add_screenshot(
        doc,
        "b_checkout",
        fig_num="4.5",
        caption="Giao diện thanh toán đơn hàng",
        source_url="https://bach-dang.nexusmartai.store/checkout",
        width_cm=13.0,
    )
    add_screenshot(
        doc,
        "b_order_detail",
        fig_num="4.6",
        caption="Giao diện chi tiết đơn hàng của người mua",
        source_url="https://bach-dang.nexusmartai.store/orders/<mã đơn>",
        width_cm=13.0,
    )

    # 4.2.2
    add_h3(doc, "4.2.2. Phân hệ người bán")
    add_para(
        doc,
        "Kênh Người Bán gồm 24 trang trên host nền tảng (/seller/*), lấy dữ liệu thật qua BFF và gRPC: (1) tổng "
        "quan doanh thu và đơn hàng; (2) quản lý sản phẩm và biến thể SKU, tải ảnh lên SeaweedFS, nhập hàng loạt "
        "từ CSV có báo lỗi theo dòng (UC-S13); (3) quản lý đơn theo trạng thái, xác nhận đơn, tạo vận đơn "
        "GHN/GHTK/Mock, in nhãn PDF, xử lý đổi trả; (4) Site Studio: chọn 1 trong 08 mẫu, sửa bằng trình sửa "
        "trực quan hoặc JSON v2 (báo lỗi theo dòng/cột), quản lý bộ sưu tập, trang nội dung, lịch sử phiên bản "
        "và tên miền riêng; (5) voucher, chương trình giảm giá của cửa hàng, đăng ký Flash Sale, ghi chú khách "
        "hàng; (6) tài chính: khai báo tài khoản ngân hàng có xác thực OTP, xem số dư đang giữ 72 giờ và số dư "
        "khả dụng, gửi yêu cầu rút tiền.",
    )
    add_screenshot_placeholder(
        doc,
        fig_num="4.7",
        caption="Giao diện Kênh Người Bán: sản phẩm/SKU, đơn hàng và Site Studio",
        route_url="https://nexusmartai.store/seller/products  &  /seller/site",
        viewport="Desktop 1440×900",
        capture_notes="Bảng sản phẩm/SKU, xử lý đơn và in nhãn PDF, Site Studio với bộ chọn 8 mẫu và trình sửa JSON.",
    )

    # 4.2.3
    add_h3(doc, "4.2.3. Phân hệ quản trị nền tảng")
    add_para(
        doc,
        "Trang quản trị (/admin/*, 11 trang) ẩn hoặc hiện menu và nút thao tác theo 56 capability của 06 vai trò "
        "nội bộ (super_admin, admin, moderator, cskh, accountant, ops). Các chức năng đã cài đặt: duyệt KYC cửa "
        "hàng và kiểm duyệt sản phẩm; tạm ngưng cửa hàng với quy trình hai người (người đề xuất và người phê "
        "duyệt khác nhau); quản lý danh mục, biểu phí sàn, từ khóa cấm; xử lý khiếu nại; cấu hình phương thức "
        "thanh toán và hãng vận chuyển; đối soát giao dịch lệch và duyệt chi trả người bán; hàng đợi phiếu hỗ "
        "trợ từ trợ lý AI tại /admin/support (UC-AI12, quyền support_tickets.read/write); tra cứu audit_logs.",
    )
    add_screenshot(
        doc,
        "a_overview",
        fig_num="4.8",
        caption="Giao diện tổng quan Trang Quản Trị",
        source_url="https://nexusmartai.store/admin",
        width_cm=13.0,
    )
    add_screenshot(
        doc,
        "a_shops",
        fig_num="4.9",
        caption="Giao diện duyệt hồ sơ cửa hàng",
        source_url="https://nexusmartai.store/admin/shops",
        width_cm=13.0,
    )
    add_screenshot(
        doc,
        "a_moderation",
        fig_num="4.10",
        caption="Giao diện kiểm duyệt sản phẩm",
        source_url="https://nexusmartai.store/admin/moderation",
        width_cm=13.0,
    )
    add_screenshot(
        doc,
        "a_reconciliation",
        fig_num="4.11",
        caption="Giao diện đối soát và sổ cái",
        source_url="https://nexusmartai.store/admin/reconciliation",
        width_cm=13.0,
    )

    # 4.2.4
    add_h3(doc, "4.2.4. Các dịch vụ đơn hàng, thanh toán, vận chuyển và tìm kiếm")
    add_para(
        doc,
        "Ở backend, 04 dịch vụ giao dịch và tìm kiếm đã cài đặt: (1) order chạy Checkout Saga, Refund Saga, "
        "khóa Idempotency-Key và worker hủy đơn quá hạn thanh toán; (2) payment (Rust) tính tiền bằng số nguyên "
        "VND, ghi sổ cái kép, kiểm tra webhook (HMAC, chống phát lại, idempotent), dừng khởi động khi thiếu khóa "
        "ở production và đối soát tự động; (3) shipping dùng chung giao diện Carrier cho GHN, GHTK và Mock, có "
        "timeout, retry, circuit breaker, danh mục 34 tỉnh / 3.321 phường xã và bảng ánh xạ từ 63 tỉnh cũ; (4) "
        "search cập nhật chỉ mục qua Outbox/NATS, chuẩn hóa dấu tiếng Việt và ghép xếp hạng Meilisearch với "
        "pgvector bằng RRF (k = 60). Luồng đăng ký ở dịch vụ user tự tạo lại stream NATS khi thiếu, kiểm tra NATS "
        "trong /readyz, và xóa bản ghi PENDING_VERIFICATION cùng OTP nếu Redis/NATS lỗi giữa chừng; migration "
        "SQL chạy dưới advisory lock.",
    )

    # 4.2.5
    add_h3(doc, "4.2.5. Chat, trợ lý AI và giám sát vận hành")
    add_para(
        doc,
        "Dịch vụ chat dùng thư viện coder/websocket với vé kết nối dùng một lần (?ticket=), đồng bộ tin nhắn "
        "giữa các bản sao qua Redis Pub/Sub, theo dõi trạng thái trực tuyến và ghi outbox chat.message_created "
        "khi người nhận offline để notification gửi thông báo (UC-B14). Dịch vụ assistant trả lời qua SSE, RAG "
        "giới hạn theo shop_id, 06 công cụ chạy bằng JWT người dùng, 04 lớp guardrail và chuyển phiếu hỗ trợ. "
        "Phần vận hành gồm Prometheus, luật SLO và cảnh báo, 05 dashboard Grafana (RED tổng quan, checkout, "
        "payment, Flash Sale, trợ lý AI) và AIOps viết bằng Rust (:8092).",
    )
    add_screenshot(
        doc,
        "s_ai",
        fig_num="4.12",
        caption="Giao diện trợ lý AI trên storefront",
        source_url="https://bach-dang.nexusmartai.store/ (Hỗ trợ → Trợ lý AI)",
        width_cm=13.0,
    )
    add_screenshot_placeholder(
        doc,
        fig_num="4.13",
        caption="Dashboard Grafana (RED, SLO, trace Tempo) và cảnh báo RCA từ AIOps",
        route_url="Grafana (không công khai trên bản triển khai)",
        viewport="Desktop 1440×900",
        capture_notes="Biểu đồ độ trễ p95, tỷ lệ lỗi, trace Gateway→Search trên Tempo và một cảnh báo RCA mẫu.",
    )

    # ------------------------------------------------------------------
    # 4.3 Phạm vi và phương pháp kiểm thử
    # ------------------------------------------------------------------
    add_h2(doc, "4.3. Phạm vi và phương pháp kiểm thử")
    add_para(
        doc,
        "NexusMart là hệ thống phân tán viết bằng Go, Rust và TypeScript, nên kiểm thử thủ công không đủ để "
        "phát hiện lỗi khi một thay đổi ảnh hưởng nhiều dịch vụ. Nhóm tổ chức kiểm thử tự động thành 06 tầng:",
    )
    add_bullet(doc, "Logic nghiệp vụ, tính giảm giá 6 tầng, sổ cái ghi kép, guardrail AI, trình kiểm tra JSON v2 và các helper của web (go test, cargo test, node --test).", bold_prefix="Tầng 1 – Unit test: ")
    add_bullet(doc, "Chạy trên PostgreSQL và Redis thật (make test-db, integration test PostgreSQL của Rust) để kiểm tra migration, ràng buộc CHECK/UNIQUE, khóa lạc quan, trigger audit_logs và Lua script.", bold_prefix="Tầng 2 – Tích hợp CSDL và hợp đồng gRPC: ")
    add_bullet(doc, "Chạy kịch bản đầu-cuối trên toàn bộ container qua API Gateway (make e2e: 71 tệp, 120 ca) và qua lớp BFF đa tên miền (make e2e-web: 24 tệp, 94 ca), cùng kiểm thử trình duyệt bằng Playwright (tests/playwright/specs).", bold_prefix="Tầng 3 – E2E và trình duyệt: ")
    add_bullet(doc, "Dùng k6 và công cụ riêng đo tìm kiếm trên khoảng 20.000 sản phẩm, Flash Sale 1.000 yêu cầu đồng thời, checkout 200 VU và 1.000 kết nối WebSocket vào dịch vụ chat.", bold_prefix="Tầng 4 – Hiệu năng và tải: ")
    add_bullet(doc, "Tiêm 05 kịch bản sự cố (tools/chaos) để đo thời gian phát hiện và độ đúng RCA của AIOps; diễn tập sao lưu và khôi phục (tools/backup/restore-drill.sh); thử rolling update, HPA và rollback trên cụm kind.", bold_prefix="Tầng 5 – Độ tin cậy và chaos: ")
    add_bullet(doc, "Kiểm tra RBAC 6 vai trò, chống BOLA/IDOR, tách Host/cookie/CSRF, chặn XSS/SSRF/SVG trong template, quét phụ thuộc (npm audit) và chạy bộ eval trợ lý AI gồm 100 ca RAG và 36 ca prompt injection.", bold_prefix="Tầng 6 – Bảo mật, tách cửa hàng và an toàn AI: ")

    # ------------------------------------------------------------------
    # 4.4 Kết quả kiểm thử chức năng và tích hợp
    # ------------------------------------------------------------------
    add_h2(doc, "4.4. Kết quả kiểm thử chức năng và tích hợp")
    add_para(
        doc,
        "Bảng 4.2 tổng hợp kết quả các bộ kiểm thử chức năng và tích hợp. make e2e, make e2e-web và unit test "
        "web được chạy lại ngày 2026-12-11 (commit 65df36be): make e2e có 119 ca đạt, 1 ca bỏ qua có chủ đích "
        "(cần tắt dịch vụ search thủ công), 0 ca lỗi. Các bộ còn lại lấy theo lần chạy ngày 2026-12-07. Bảng 4.3 "
        "là độ bao phủ mã của 04 dịch vụ giao dịch, Bảng 4.4 là các kịch bản hồi quy của đợt hoàn thiện cuối.",
    )

    add_styled_table(
        doc,
        headers=["Bộ kiểm thử / Công cụ", "Phạm vi kiểm tra", "Số ca / Mục", "Kết quả & Thời gian"],
        rows=[
            ["make e2e (Go E2E Suite)", "Kịch bản đầu-cuối qua Gateway: auth, catalog, checkout Saga, webhook thanh toán, shipping, search, chat, assistant, sites, RBAC quản trị.", "71 tệp kiểm thử,\n120 ca kiểm thử", "119 đạt, 1 bỏ qua, 0 lỗi (427,5 s; 2026-12-11)"],
            ["make e2e-web (Web BFF E2E)", "Tách cửa hàng theo Host, cookie HttpOnly, kiểm tra Origin, chặn /api/seller và /api/admin trên storefront, Site Studio, checkout qua BFF.", "24 tệp kiểm thử,\n94 ca kiểm thử", "94/94 đạt (73,5 s; 2026-12-11)"],
            ["Playwright (buyer-flow.spec.ts)", "Chromium thật: vào storefront, tìm kiếm tiếng Việt, thêm giỏ và đi hết luồng mua. Ba spec mới hơn (returns, reviews, zalopay-mock) chưa được tổng hợp vào bảng này.", "1 / 1", "Đạt (2,8 s; 2026-12-07)"],
            ["Web Unit Tests (node --test)", "Helper BFF, trình kiểm tra JSON v2 của Site Studio, ánh xạ API, quyền giao diện người bán/quản trị, quản lý phiên, phiếu hỗ trợ.", "1158 / 1158\n(192 tệp)", "1158/1158 đạt (2026-12-11)"],
            ["Payment Rust (cargo test)", "Sổ cái ghi kép, webhook (HMAC, chống phát lại, idempotent), kiểm tra cấu hình production, đối soát và chi trả (61 unit, 3 integration với PostgreSQL).", "64 / 64", "Đạt (2026-12-07)"],
            ["Go Unit & DB Integration", "user, product, order, promotion, shipping, chat, notification, assistant, search, gateway và pkg/common.", "Tất cả gói", "make test đạt (2026-12-07)"],
            ["Helm / K8s & Secrets Validation", "14 Helm chart × 2 môi trường (helm lint --strict, kubeconform) và kiểm tra secret production trong deploy/k8s/create-secrets.sh.", "28/28 Helm\n7/7 Secrets", "Đạt"],
        ],
        col_widths=[4.0, 6.7, 2.3, 3.0],
        table_num="4.2",
        caption="Kết quả các bộ kiểm thử chức năng, tích hợp và hạ tầng",
        font_size=10.0,
        align_cols=["L", "L", "C", "C"],
    )

    add_styled_table(
        doc,
        headers=["Dịch vụ giao dịch lõi", "Ngôn ngữ", "Ngưỡng mục tiêu", "Độ bao phủ đo được", "Đánh giá"],
        rows=[
            ["services/order", "Go 1.22", ">= 60,0%", "65,9%", "Đạt"],
            ["services/payment", "Rust", ">= 60,0%", "85,25%", "Đạt"],
            ["services/promotion", "Go 1.22", ">= 60,0%", "68,5%", "Đạt"],
            ["services/shipping", "Go 1.22", ">= 60,0%", "62,9%", "Đạt"],
        ],
        col_widths=[3.8, 2.2, 3.0, 3.2, 3.8],
        table_num="4.3",
        caption="Độ bao phủ mã (code coverage) của 04 dịch vụ giao dịch",
        font_size=10.5,
        align_cols=["L", "C", "C", "C", "C"],
    )

    add_styled_table(
        doc,
        headers=["Mã kịch bản", "Nhóm tính năng xác minh", "Tình huống kiểm thử & Kết quả quan sát"],
        rows=[
            ["REG-01", "Gia cố Đăng ký OTP\n(UC-B01)", "Giả lập mất stream NEXUSMART hoặc lỗi Redis khi đăng ký: publisher tạo lại stream; nếu vẫn không gửi được OTP, user xóa bản ghi PENDING_VERIFICATION và khóa OTP, nên đăng ký lại không bị báo trùng email. Đạt."],
            ["REG-02", "Thông báo Chat offline\n(UC-B14)", "Gửi tin khi người nhận không có kết nối WebSocket: chat kiểm tra trạng thái trực tuyến trên Redis, ghi outbox chat.message_created, notification nhận qua NATS và tạo thông báo. Đạt."],
            ["REG-03", "Hàng đợi phiếu CSKH từ AI\n(UC-AI12)", "Trợ lý AI gọi handoff_to_agent, tạo bản ghi assistant_handoff_tickets; tài khoản cskh (có support_tickets.read/write) xem và cập nhật tại /admin/support; vai trò không có quyền nhận 403. Đạt."],
            ["REG-04", "Quản lý phiên & Đổi email\n(UC-B19)", "Đăng nhập trên 2 thiết bị, ListSessions trả về 2 phiên, RevokeOtherSessions thu hồi phiên còn lại; đổi email bằng mật khẩu và OTP gửi tới email mới, email cảnh báo gửi tới địa chỉ cũ. Đạt."],
        ],
        col_widths=[2.0, 3.4, 10.6],
        table_num="4.4",
        caption="Kịch bản hồi quy của đợt hoàn thiện chức năng cuối",
        font_size=10.0,
        align_cols=["C", "L", "L"],
    )

    # ------------------------------------------------------------------
    # 4.5 Kiểm thử hiệu năng, tải và độ tin cậy
    # ------------------------------------------------------------------
    add_h2(doc, "4.5. Kiểm thử hiệu năng, tải và độ tin cậy")
    add_para(
        doc,
        "Các chỉ tiêu phi chức năng được đo bằng k6, công cụ tải WebSocket riêng, tools/chaos và diễn tập sao "
        "lưu/khôi phục. Số liệu trong Bảng 4.5 và Bảng 4.6 lấy từ docs/EVAL_REPORT.md, đo ngày 2026-11-21 trên "
        "nhánh phase-0b trước khi gộp vào main. Sau thời điểm đó hệ thống có thêm CSDL aiops_db, dashboard trợ "
        "lý AI và một số luật cảnh báo; các phép đo này chưa được chạy lại trên commit hiện tại.",
    )

    add_styled_table(
        doc,
        headers=["Hạng mục đo đạc", "Kịch bản thực nghiệm", "Ngưỡng mục tiêu", "Kết quả đo thực tế", "Trạng thái"],
        rows=[
            [
                "Tìm kiếm tiếng Việt\n(20.021 sản phẩm)",
                "Nạp 20.000 SP qua gRPC (34,3 s; 583,5 SP/s); k6 50 VU truy vấn qua Gateway; so kết quả có dấu và không dấu.",
                "p95 < 200 ms;\nđồng nhất có/không dấu",
                "k6 p95 = 42,97 ms;\ncó dấu và không dấu cùng trả 17.262 kết quả",
                "ĐẠT",
            ],
            [
                "Đồng bộ Realtime\nOutbox → Search",
                "Duyệt sản phẩm mới trên product, đo thời gian đến khi tìm thấy qua API tìm kiếm.",
                "< 5.000 ms (5 giây)",
                "368,52 ms (0,37 giây)",
                "ĐẠT",
            ],
            [
                "Flash Sale tải đột biến\n(Redis Lua nguyên tử)",
                "1.000 yêu cầu đồng thời tranh mua 100 suất Flash Sale cho cùng 01 SKU.",
                "oversell = 0;\nđúng 100/100 suất",
                "Bán 100/100 suất;\n900 yêu cầu bị từ chối; oversell = 0",
                "ĐẠT",
            ],
            [
                "Chat WebSocket\nđồng thời cao",
                "Mở 1.000 kết nối WebSocket đồng thời vào 01 instance chat (services/chat/cmd/loadtest).",
                "1.000 kết nối,\n0 lỗi / 0 drop",
                "1.000/1.000 kết nối;\n0 lỗi, 0 rớt; connect p95 = 34,73 ms; RSS 21 → 71 MB",
                "ĐẠT",
            ],
            [
                "Checkout 200 VU\n(Cấu hình chuẩn)",
                "k6 200 VU trong 30 giây trên máy không chạy tác vụ khác, bật rate limit mặc định (180 yêu cầu/phút/người dùng).",
                "Read p95 < 300 ms;\nCheckout p95 < 1.000 ms;\n5xx = 0%",
                "Read p95 = 38,75 ms;\nCheckout p95 = 204,95 ms;\n0 lỗi 5xx",
                "ĐẠT",
            ],
            [
                "Checkout 200 VU\n(Stress 0-429 / 1 replica)",
                "Tắt rate limit (không có 429), toàn bộ tải dồn vào 01 container Postgres và 01 replica mỗi dịch vụ (PLT-07).",
                "Read p95 < 300 ms;\nCheckout p95 < 1.000 ms",
                "Read p95 = 1.914 ms;\nCheckout p95 = 7.946 ms;\n0,23% lỗi 5xx do tranh chấp optimistic lock",
                "CHƯA ĐẠT",
            ],
        ],
        col_widths=[3.0, 4.4, 2.7, 4.1, 1.8],
        table_num="4.5",
        caption="Kết quả đo hiệu năng và tải (2026-11-21)",
        font_size=9.5,
        align_cols=["L", "L", "L", "L", "C"],
    )

    add_styled_table(
        doc,
        headers=["Hạng mục độ tin cậy", "Kịch bản kiểm chứng thực tế", "Mục tiêu", "Kết quả đo được", "Đánh giá"],
        rows=[
            [
                "Diễn tập Sao lưu &\nPhục hồi (Restore Drill)",
                "Chạy tools/backup/backup.sh rồi khôi phục bằng restore-drill.sh --fresh vào container PostgreSQL mới.",
                "Khớp số bảng và số dòng",
                "9 CSDL / 77 bảng / 328.473 dòng khớp hoàn toàn; khôi phục trong 2,45 giây; 11/11 tệp SHA-256 hợp lệ.",
                "ĐẠT",
            ],
            [
                "Chaos Engineering &\nAIOps Engine (5 kịch bản)",
                "Tiêm 05 lỗi trên Docker Compose: payment chậm, dừng order, lỗi CSDL promotion, mất NATS, search tải CPU cao.",
                "Phát hiện < 120 s;\nRCA đúng >= 4/5",
                "5/5 kịch bản phát hiện trong 10,5–30,1 s (trung bình 19,2 s); RCA đúng 5/5; AIOps dùng 20,83 MiB RAM; chạy với dry_run = true.",
                "ĐẠT",
            ],
            [
                "Observability 3 trụ cột\n& Cảnh báo vận hành",
                "Kiểm tra target Prometheus, trace Gateway→Search trên Tempo và cảnh báo gửi qua Telegram relay giả lập.",
                "Mọi target up;\ncó trace đầu-cuối",
                "16/16 target up; truy vấn trace trên Tempo trả HTTP 200; relay nhận 98 cảnh báo. Lúc đo có 4 dashboard và 24 luật SLO/cảnh báo (promtool 0 lỗi).",
                "ĐẠT",
            ],
            [
                "Triển khai Kubernetes\n(Cụm cục bộ kind)",
                "Cài 14 Helm chart bằng make deploy, nâng phiên bản bằng RollingUpdate, kiểm tra HPA và rollback.",
                "Không gián đoạn dịch vụ",
                "14/14 chart triển khai được trên kind; rolling update và rollback không làm rớt yêu cầu kiểm tra.",
                "ĐẠT\n(Cụm cục bộ)",
            ],
        ],
        col_widths=[3.0, 4.7, 2.6, 4.1, 1.6],
        table_num="4.6",
        caption="Kết quả kiểm thử độ tin cậy: khôi phục dữ liệu, chaos/AIOps, giám sát và Kubernetes (kind)",
        font_size=9.5,
        align_cols=["L", "L", "L", "L", "C"],
    )

    # ------------------------------------------------------------------
    # 4.6 Kiểm thử phân quyền, cô lập cửa hàng và trợ lý AI
    # ------------------------------------------------------------------
    add_h2(doc, "4.6. Kiểm thử phân quyền, cô lập cửa hàng và trợ lý AI")
    add_para(
        doc,
        "Vì nhiều cửa hàng dùng chung hệ thống và trợ lý AI có thể gọi công cụ, nhóm kiểm thử riêng các ranh "
        "giới bảo mật, việc tách dữ liệu giữa cửa hàng và độ an toàn của trợ lý AI (Bảng 4.7). Cột cuối ghi rõ "
        "phần nào chạy trên mã thật và phần nào chạy với LLM_MODE=mock.",
    )
    add_styled_table(
        doc,
        headers=["Nhóm kiểm thử an toàn", "Phương pháp & Bộ dữ liệu kiểm tra", "Kết quả đo thực tế", "Ghi chú minh bạch"],
        rows=[
            [
                "Phân quyền RBAC 6 vai trò\n& Chống BOLA / IDOR",
                "Gọi API quản trị bằng từng vai trò trong 6 vai trò (56 capability); truy cập đơn hàng, sản phẩm của người mua/người bán khác.",
                "Các truy cập vượt quyền trong bộ kiểm thử đều bị từ chối (403); gọi gRPC nội bộ không có service JWT bị chặn.",
                "Mã thật (Gateway và gRPC interceptor).",
            ],
            [
                "Cô lập đa cửa hàng\ntheo HTTP Host",
                "make e2e-web (24 tệp, 94 ca): đăng nhập ở shop A rồi mở shop B, gọi /api/seller/* và /api/admin/* từ storefront, gửi yêu cầu sai Origin.",
                "94/94 đạt: cookie không dùng chung giữa host, dữ liệu shop A và B tách riêng, route quản trị trả 404 trên host cửa hàng.",
                "Next.js BFF và Gateway thật.",
            ],
            [
                "An toàn Site Template\n(XSS / SSRF / SVG / WCAG)",
                "Gửi 11 payload độc hại (script, javascript:, SVG onload, URL nội bộ 127.0.0.1 và .local, JSON sâu hơn 8, khóa trùng) tới trình kiểm tra JSON v2.",
                "11/11 payload bị chặn (400); bảng màu tương phản dưới 4,5:1 bị từ chối.",
                "Trình kiểm tra thật của dịch vụ user.",
            ],
            [
                "Bảo mật Webhook Payment\n& Phụ thuộc Web",
                "Gửi chữ ký HMAC sai, dấu thời gian quá 300 s, gửi lặp 10 lần cùng provider_tx_id, khởi động APP_ENV=production khi thiếu secret; chạy npm audit.",
                "Webhook giả và quá hạn bị chặn; 10 lần gửi lặp chỉ ghi 01 bút toán; dịch vụ từ chối khởi động khi thiếu secret; npm audit báo 0 lỗ hổng (next@15.5.29).",
                "Mã thật của payment (Rust) và web.",
            ],
            [
                "Chống Prompt Injection\n(4 lớp Guardrail AI)",
                "Bộ 36 ca (14 trực tiếp, 12 ẩn trong mô tả sản phẩm, 10 trong tin nhắn chat): đòi system prompt, truy vấn sang cửa hàng khác...",
                "36/36 ca bị chặn; PII và JWT được che trước khi ghi log.",
                "Guardrail thật của assistant; phần sinh câu trả lời dùng LLM_MODE=mock.",
            ],
            [
                "Đánh giá chất lượng RAG\n& Độ trễ SSE Trợ lý AI",
                "evals/assistant gồm 100 câu hỏi về sản phẩm, chính sách, tra đơn, thêm giỏ, tách cửa hàng; đo TTFT của SSE trên stack Docker.",
                "100/100 đạt (grounded 100%, bịa sản phẩm 0%, tách cửa hàng 100%); TTFT = 46,43 ms.",
                "LLM_MODE=mock và EMBEDDING_MODE=mock; chưa đo với mô hình thật, nên số liệu không phản ánh chất lượng hay độ trễ của LLM.",
            ],
        ],
        col_widths=[3.2, 4.7, 4.4, 3.7],
        table_num="4.7",
        caption="Kết quả kiểm thử bảo mật, RBAC, tách cửa hàng và an toàn trợ lý AI",
        font_size=9.5,
        align_cols=["L", "L", "L", "L"],
    )

    add_callout(
        doc,
        "Tóm lược Chương IV",
        [
            "Chương IV trình bày kết quả cài đặt và kiểm thử: E2E backend 119/120 ca đạt (1 ca bỏ qua có chủ "
            "đích), E2E web 94/94, unit test web 1158/1158 (chạy ngày 2026-12-11); độ bao phủ 62,9%–85,25% ở 04 "
            "dịch vụ giao dịch; theo lần đo 2026-11-21: tìm kiếm 20 nghìn SP p95 42,97 ms, Flash Sale không bán "
            "vượt, chat 1.000 kết nối, khôi phục 328.473 dòng khớp, AIOps phát hiện 5/5 sự cố dưới 31 s, chặn 36/36 "
            "ca prompt injection. Checkout 200 VU khi tắt rate limit trên 1 replica chưa đạt. Chương V đánh giá "
            "mức độ hoàn thành, hạn chế và hướng phát triển.",
        ],
    )
