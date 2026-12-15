"""
CHƯƠNG IV. CÀI ĐẶT VÀ KIỂM THỬ (đúng khung templates.md):
4.1. Môi trường và công cụ triển khai
4.2. Kết quả cài đặt các phân hệ chính (5 tiểu mục, 15 ảnh chụp giao diện và giám sát)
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
        "Mã nguồn tổ chức theo monorepo với docker-compose.yml gồm 21 container mặc định, thêm 9 "
        "container giám sát khi bật hồ sơ obs và 2 hồ sơ E2E (e2e, e2e-web). Bảng 4.1 tóm tắt môi "
        "trường cục bộ, vận hành và kiểm thử.",
    )
    add_styled_table(
        doc,
        headers=["Thành phần", "Phiên bản / Cấu hình thực tế", "Vai trò chính"],
        rows=[
            [
                "Container & điều phối cục bộ",
                "Docker Engine >= 24.0, Compose v2 >= 2.1.1; kind, Helm v3",
                "Chạy 21 container mặc định (30 khi bật obs); kiểm 14 Helm chart trên cụm kind cục bộ.",
            ],
            [
                "Vận hành thật (prod)",
                "1 máy chủ Docker Compose + Cloudflare Tunnel tại https://nexusmartai.store (v1.0.2); LLM Anthropic (Sonnet 5.5 / Haiku 5.5), embed mock; SMTP Resend; thanh toán/vận chuyển/DNS mock; Google OAuth tắt",
                "Push main tự build, kiểm /healthz và tự quay về bản trước nếu lỗi. Giám sát, aiops và K8s/Helm không chạy trên prod.",
            ],
            [
                "Backend",
                "Go 1.22 (search 1.22.2); Rust 2021 (Tokio 1.43, Axum 0.8, Tonic 0.12, SQLx 0.8); buf, protoc, sqlc",
                "11 dịch vụ Go + 2 dịch vụ Rust (payment, aiops), image nhiều giai đoạn non-root (10001:10001); 11 tệp .proto (293 RPC).",
            ],
            [
                "Frontend & BFF",
                "Node.js 24, Next.js 15.5.29, React 19.1, TypeScript 5.8.3, Tailwind 4.3.5, Radix UI 1.8.1",
                "67 trang (page.tsx), 263 BFF route (/api/*); kiểm tĩnh ESLint 9.26, Prettier 3.5, tsc và node --test.",
            ],
            [
                "Dữ liệu & sự kiện",
                "PostgreSQL 16 (10 DB) + pgvector 0.8.7 (search_db), Redis 7, Meilisearch v1.58.0, NATS 2.10 JetStream, SeaweedFS 4.55, Mailpit v1.20",
                "11 CSDL tách biệt (137 migration), tìm kiếm lai, Lua Flash Sale, Outbox/DLQ, lưu ảnh S3 và hộp thư OTP cục bộ.",
            ],
            [
                "Giám sát & AIOps (cục bộ)",
                "OTel 0.108.0, Prometheus v2.54.1, Alertmanager v0.27.0, Loki/Promtail 3.1.1, Tempo 2.6.1, cAdvisor v0.49.1, Grafana 11.2.0 (:3400), aiops (:8092)",
                "Bật qua make obs-up; 05 dashboard Grafana, 38 luật ghi nhận/cảnh báo; AIOps tự khắc phục mặc định dry-run.",
            ],
            [
                "Công cụ kiểm thử",
                "go test (-race), cargo test, cargo-llvm-cov, node --test, Playwright 1.52, k6, kubeconform, tools/{chaos,backup}",
                "Unit, tích hợp CSDL thật, E2E backend/web, trình duyệt 390/1440 px, tải, chaos và diễn tập khôi phục.",
            ],
        ],
        col_widths=[3.1, 6.2, 6.7],
        table_num="4.1",
        caption="Môi trường cài đặt cục bộ, môi trường vận hành và công cụ kiểm thử",
        font_size=10.0,
        align_cols=["L", "L", "L"],
    )

    add_para(
        doc,
        "Dựng cục bộ từ kho mã sạch bằng một lệnh make demo (docs/INSTALL.md, Phụ lục D): yêu cầu "
        "Docker VM tối thiểu 6 GB RAM và Node.js >= 22.18 (khuyến nghị 24 LTS); tự tạo .env, dựng 21 "
        "container và chạy make seed (hồ sơ dev tự sinh ảnh thay thế PNG, mọi tích hợp ngoài chạy mock, "
        "không cần khóa API). Thử máy sạch ngày 13/12/2026 (Mac M2 Pro 32 GB) ghi nhận build lạnh ~22 "
        "phút, có cache 10 phút 49 giây không sửa mã nguồn, RAM 21 container ~2,5 GB (đỉnh 2,77 GB).",
    )

    add_code_block(
        doc,
        "nexusmart/\n"
        "├── proto/nexusmart/*/v1/*.proto  # 11 hợp đồng gRPC (293 RPC)\n"
        "├── pkg/common/    # auth (Ed25519 + 56 capabilities), OTel,\n"
        "│                  # logger che PII, NATS\n"
        "├── services/\n"
        "│   ├── gateway/   # API Gateway Go (:8080)\n"
        "│   ├── user/ product/ cart/ promotion/ order/\n"
        "│   ├── shipping/ notification/ search/ chat/ assistant/\n"
        "│   ├── payment/   # Thanh toán và sổ cái ghi kép (Rust)\n"
        "│   └── aiops/     # Phát hiện bất thường và tự khắc phục (Rust)\n"
        "├── web/           # Next.js 15 App Router (67 trang, 263 BFF route)\n"
        "├── deploy/{helm,k8s,observability}/\n"
        "│   # 14 Helm chart, deploy.sh, Grafana/Prometheus/Loki/Tempo\n"
        "├── tests/{e2e,e2e-web,playwright,ui-flows,load}/ & evals/assistant/\n"
        "└── tools/{seed,catalog-gen,chaos,backup}/",
        caption="Cấu trúc thư mục chính của kho mã nguồn monorepo NexusMart",
    )

    # ------------------------------------------------------------------
    # 4.2 Kết quả cài đặt các phân hệ chính
    # ------------------------------------------------------------------
    add_h2(doc, "4.2. Kết quả cài đặt các phân hệ chính")
    add_para(
        doc,
        "tools/seed nạp idempotent 14 cửa hàng mẫu (04 cửa hàng may mặc và 10 cửa hàng đa ngành) và "
        "tools/catalog-gen nạp thêm 19.878 sản phẩm (tổng 20.000 sản phẩm). Ứng dụng web gồm 67 trang "
        "(8 host nền tảng, 23 website cửa hàng, 25 Kênh Người Bán, 11 Trang quản trị) và 263 BFF route. "
        "Hình 4.1–4.14 chụp tại https://nexusmartai.store (1440×900, bản v1.0.2); Hình 4.15 chụp trên "
        "stack giám sát cục bộ (hồ sơ obs).",
    )

    # 4.2.1
    add_h3(doc, "4.2.1. Storefront và chức năng người mua")
    add_para(
        doc,
        "Phân hệ người mua gồm 8 trang host nền tảng và 23 trang website cửa hàng theo tên miền phụ hoặc "
        "tên miền riêng. Luồng mua sắm đầy đủ: trang chủ, bộ sưu tập, tìm kiếm tiếng Việt có/không dấu, "
        "chọn phân loại SKU, giỏ hàng tách cửa hàng (Mua ngay không cộng dồn, phát hiện đổi giỏ ở tab "
        "khác), đặt hàng 34 tỉnh / 3.321 phường xã (quy đổi từ 63 tỉnh cũ), mã giảm giá cửa hàng, Flash "
        "Sale giới hạn lượt/khách và thanh toán COD, VietQR (SSE), Ví ZaloPay (cổng thanh toán và đơn vị "
        "vận chuyển chạy mock). Sau đặt hàng có tra cứu khách (/track-order), đổi địa chỉ kèm thu/hoàn "
        "phụ phí, yêu cầu trả hàng/hoàn tiền hoặc đổi hàng, xem đủ từng khoản hoàn phụ phí và nhập một "
        "tài khoản nhận; /account hỗ trợ thu hồi phiên thiết bị và đổi email bằng OTP. Đăng nhập Google "
        "(UC-B11) đã có mã OAuth 2.0/PKCE nhưng đang tắt trên prod.",
    )
    add_screenshot(
        doc,
        "p_shops",
        fig_num="4.1",
        caption="Giao diện danh sách cửa hàng trên host nền tảng",
        source_url="https://nexusmartai.store/shops",
        width_cm=13.0,
    )
    add_screenshot(
        doc,
        "s_home",
        fig_num="4.2",
        caption="Giao diện trang chủ website cửa hàng mẫu nền sáng (Xưởng Dệt Bạch Đằng)",
        source_url="https://bach-dang.nexusmartai.store/",
        width_cm=13.0,
    )
    add_screenshot(
        doc,
        "s_home_dark",
        fig_num="4.3",
        caption="Giao diện trang chủ website cửa hàng mẫu nền tối (Dệt Kim Hà Nội)",
        source_url="https://ha-noi.nexusmartai.store/",
        width_cm=13.0,
    )
    add_screenshot(
        doc,
        "s_pdp",
        fig_num="4.4",
        caption="Giao diện trang chi tiết sản phẩm và chọn phân loại SKU",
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
        "Kênh Người Bán gồm 25 trang (/seller/*, 12 mục menu): (1) Tổng quan hiển thị việc cần làm, doanh "
        "thu và số dư có thể rút; (2) Sản phẩm quản lý biến thể SKU, tải ảnh SeaweedFS, ẩn/hiện hàng loạt "
        "và nhập CSV báo lỗi theo dòng (UC-S13); (3) Đơn hàng hỗ trợ chuẩn bị hàng loạt, hủy theo lý do "
        "có sẵn, tạo vận đơn GHN/GHTK/MockExpress (mock mặc định), in phiếu PDF A6 và xử lý trả hàng/đổi "
        "hàng; (4) Thiết kế website (/seller/site) có 8 mẫu JSON v2, mở thẳng tab Tùy chỉnh, chọn khối "
        "trực tiếp trên khung xem trước dữ liệu thật, kéo thả, hoàn tác/làm lại 50 bước, sửa mã JSON v2 "
        "báo lỗi dòng/cột, quản lý bộ sưu tập, trang nội dung, menu, tối ưu tìm kiếm (SEO), lịch sử phiên "
        "bản và tên miền riêng (Cloudflare DNS mock); (5) Khuyến mãi, Khách hàng, Tin nhắn (lời chào tự "
        "động), Đánh giá và cài đặt Trợ lý AI (/seller/assistant); (6) Tài chính (/seller/finance) khai "
        "báo ngân hàng OTP, xem ký quỹ 72 giờ, số dư khả dụng, công nợ phí và số dư có thể rút "
        "(withdrawable_vnd), chặn rút vượt mức sau trừ nợ phí (chi hộ ngân hàng mock).",
    )
    add_screenshot(
        doc,
        "s_seller_products",
        fig_num="4.7",
        caption="Giao diện danh sách sản phẩm và biến thể SKU trên Kênh Người Bán",
        source_url="https://nexusmartai.store/seller/products",
        width_cm=13.0,
    )
    add_screenshot(
        doc,
        "s_seller_site",
        fig_num="4.8",
        caption="Giao diện trình chỉnh sửa Thiết kế website trên Kênh Người Bán",
        source_url="https://nexusmartai.store/seller/site",
        width_cm=13.0,
    )

    # 4.2.3
    add_h3(doc, "4.2.3. Phân hệ quản trị nền tảng")
    add_para(
        doc,
        "Trang quản trị (/admin/*, 11 trang) phân quyền theo 56 capability của 06 vai trò nội bộ "
        "(super_admin, admin, moderator, cskh, accountant, ops): duyệt cửa hàng KYC và kiểm duyệt sản "
        "phẩm; tạm khóa cửa hàng theo phê duyệt 2 người; quản lý danh mục, biểu phí nền tảng (tách quyền "
        "ghi hoa hồng danh mục), từ khóa cấm và 6 tài liệu chính sách gốc; phân xử khiếu nại có thông báo "
        "nhân viên; cấu hình thanh toán và đơn vị vận chuyển; đối soát trực tuyến/COD (chuyển bù chỉ cho "
        "VietQR), duyệt hoàn tiền 2 người cộng dồn 24 giờ toàn đơn và chặn duyệt chi trả khi cửa hàng nợ "
        "phí vượt số dư khả dụng; hàng đợi phiếu hỗ trợ, chất lượng Trợ lý AI và ngân sách ngày tại "
        "/admin/support (UC-AI12/UC-AI13); tra cứu Nhật ký hoạt động (audit_logs).",
    )
    add_screenshot(
        doc,
        "a_overview",
        fig_num="4.9",
        caption="Giao diện tổng quan Trang quản trị",
        source_url="https://nexusmartai.store/admin",
        width_cm=13.0,
    )
    add_screenshot(
        doc,
        "a_shops",
        fig_num="4.10",
        caption="Giao diện duyệt cửa hàng",
        source_url="https://nexusmartai.store/admin/shops",
        width_cm=13.0,
    )
    add_screenshot(
        doc,
        "a_moderation",
        fig_num="4.11",
        caption="Giao diện kiểm duyệt sản phẩm",
        source_url="https://nexusmartai.store/admin/moderation",
        width_cm=13.0,
    )
    add_screenshot(
        doc,
        "a_reconciliation",
        fig_num="4.12",
        caption="Giao diện đối soát và sổ cái",
        source_url="https://nexusmartai.store/admin/reconciliation",
        width_cm=13.0,
    )

    # 4.2.4
    add_h3(doc, "4.2.4. Các dịch vụ đơn hàng, thanh toán, vận chuyển và tìm kiếm")
    add_para(
        doc,
        "Ở backend: (1) order chạy Checkout/Refund Saga, Idempotency-Key, watchdog hủy quá hạn; đóng băng "
        "kế hoạch hoàn tiền theo từng giao dịch cho đơn có phụ phí đổi địa chỉ, chờ hoàn thủ công bên "
        "ngoài tất toán trước khi chốt trả hàng, giới hạn trừ ký quỹ theo phí giữ lại trên trả một phần "
        "và dùng clock_timestamp() giữ đúng thứ tự dòng thời gian; (2) payment (Rust) dùng int64 VND, sổ "
        "cái ghi kép, kiểm webhook HMAC/300s/idempotent, fail-fast khi thiếu khóa production, tính "
        "withdrawable_vnd, chặn duyệt chi trả khi nợ phí và khóa tăng dần tránh khóa chéo khi nhập đối "
        "soát COD (adapter ngoài mock); (3) shipping bọc Carrier (GHN/GHTK/MockExpress mock) với timeout, "
        "retry, circuit breaker và danh mục 34 tỉnh / 3.321 phường xã; (4) search đồng bộ Outbox/NATS "
        "tránh khóa chéo và ghép Meilisearch + pgvector bằng RRF (k = 60, embed mock); (5) user gia cố "
        "đăng ký OTP/NATS, giữ trần hạn phiên chuyển đăng nhập khi xoay token và khóa theo tên miền khi "
        "đổi tên miền phụ.",
    )

    # 4.2.5
    add_h3(doc, "4.2.5. Chat, trợ lý AI và giám sát vận hành")
    add_para(
        doc,
        "Dịch vụ chat dùng coder/websocket với vé một lần (?ticket=), đồng bộ đa bản sao qua Redis "
        "Pub/Sub, lời chào tự động theo cửa sổ 24 giờ và outbox chat.message_created khi ngoại tuyến để "
        "notification gửi Web Push chống SSRF. Dịch vụ assistant phản hồi SSE, RAG cô lập theo shop_id "
        "với 07 công cụ chạy bằng JWT người dùng (tìm sản phẩm, chính sách, mã giảm giá, tra đơn, thẻ xác "
        "nhận thêm giỏ chỉ đọc, chuyển nhân viên và báo cáo chủ cửa hàng). Kênh Người Bán bổ sung trang "
        "/seller/assistant (03 tab: Cài đặt, Lịch sử 30 ngày, Báo cáo AI) cho phép đặt tên, lời chào, mức "
        "giọng Trang trọng/Thân thiện, tối đa 30 câu hỏi thường gặp, chủ đề chuyển nhân viên và khung hỏi "
        "thử tách khỏi thống kê; bộ lọc 4 lớp chuẩn hóa ký tự ẩn/Base64 và áp hạn mức chi phí ngày. Trên "
        "prod, Trợ lý AI dùng Anthropic (Claude Sonnet 5.5 / Haiku 5.5) và embed mock; cục bộ chạy mock. "
        "Stack giám sát (Prometheus, 38 luật, 05 dashboard Grafana, Loki, Tempo, Alertmanager) và aiops "
        "Rust (:8092, mặc định dry-run) chạy cục bộ bằng make obs-up, không bật trên prod; Hình 4.15 ghi "
        "nhận dashboard RED & SLO cục bộ ngày 15/12/2026 (14/14 dịch vụ up, ngân sách lỗi SLO 100%).",
    )
    add_screenshot(
        doc,
        "s_ai",
        fig_num="4.13",
        caption="Giao diện Trợ lý AI trên website cửa hàng",
        source_url="https://bach-dang.nexusmartai.store/ (Hỗ trợ → Trợ lý AI)",
        width_cm=13.0,
    )
    add_screenshot(
        doc,
        "s_seller_ai",
        fig_num="4.14",
        caption="Giao diện cài đặt Trợ lý AI của cửa hàng trên Kênh Người Bán",
        source_url="https://nexusmartai.store/seller/assistant",
        width_cm=13.0,
    )
    add_screenshot(
        doc,
        "o_grafana",
        fig_num="4.15",
        caption="Dashboard Grafana RED & SLO trên môi trường cục bộ (profile obs)",
        source_url="http://127.0.0.1:3400 (make obs-up, môi trường cục bộ)",
        width_cm=13.0,
    )

    # ------------------------------------------------------------------
    # 4.3 Phạm vi và phương pháp kiểm thử
    # ------------------------------------------------------------------
    add_h2(doc, "4.3. Phạm vi và phương pháp kiểm thử")
    add_para(
        doc,
        "Kiểm thử tự động trên Go, Rust và TypeScript được tổ chức thành 06 tầng:",
    )
    add_bullet(doc, "Unit test Go (-race), Rust, Python unittest; web chạy eslint, prettier, tsc, check:data và node --test.", bold_prefix="Tầng 1 – Unit & kiểm tĩnh: ")
    add_bullet(doc, "make test-db trên 11/11 dịch vụ với PostgreSQL 16, pgvector, Redis 7, NATS thật kiểm migration, khóa lạc quan, sổ cái và Lua.", bold_prefix="Tầng 2 – Tích hợp CSDL & gRPC: ")
    add_bullet(doc, "make e2e qua API Gateway, make e2e-web qua BFF đa Host, Playwright (4 kịch bản) và ui-flows trình duyệt thật 390/1440 px.", bold_prefix="Tầng 3 – E2E & trình duyệt thật: ")
    add_bullet(doc, "k6 cho tìm kiếm 20k SP, Flash Sale 1.000 yêu cầu, đặt hàng 200 VU; công cụ tải 1.000 WebSocket chat; đo SSR trang chủ.", bold_prefix="Tầng 4 – Hiệu năng & tải: ")
    add_bullet(doc, "Tiêm 05 lỗi chaos đo AIOps, diễn tập sao lưu/khôi phục, dựng mới máy sạch make demo và kiểm 14 Helm chart trên kind.", bold_prefix="Tầng 5 – Độ tin cậy & chaos: ")
    add_bullet(doc, "Rà soát bảo mật 6 lượt + 3 lượt làm cứng, kiểm RBAC/BOLA/CSRF/XSS/SSRF và eval Trợ lý AI (RAG + prompt injection, mock).", bold_prefix="Tầng 6 – Bảo mật & an toàn AI: ")

    # ------------------------------------------------------------------
    # 4.4 Kết quả kiểm thử chức năng và tích hợp
    # ------------------------------------------------------------------
    add_h2(doc, "4.4. Kết quả kiểm thử chức năng và tích hợp")
    add_para(
        doc,
        "Bảng 4.2 tổng hợp kết quả kiểm thử trên mã nguồn bản v1.0.2 (593ec39a · 15/12/2026; web/ không "
        "đổi từ 06970d57; số ca chi tiết make test-db và coverage đo ở f3ffa54d · 13/12/2026). Bảng 4.3 "
        "trình bày độ bao phủ mã và Bảng 4.4 tóm tắt các kịch bản hồi quy chính.",
    )

    add_styled_table(
        doc,
        headers=["Bộ kiểm thử", "Phạm vi chính", "Quy mô", "Kết quả (Mã nguồn · Ngày)"],
        rows=[
            [
                "make up & make lint",
                "21 container mặc định; buf, Go (gofmt/golangci-lint), Rust (fmt/clippy).",
                "21 container; 17 mod/crate",
                "Đạt (rc=0), mọi backend healthy (593ec39a · 15/12/2026)",
            ],
            [
                "make test",
                "Unit test Go (-race), Rust (payment, aiops), Python unittest.",
                "122 gói Go, 399 Rust",
                "Đạt (rc=0), 0 lỗi (593ec39a · 15/12/2026)",
            ],
            [
                "make test-db",
                "PostgreSQL 16, Redis 7, NATS, pgvector thật (order 937, user 338, payment 334, promotion 292, product 281, notification 239, shipping 195, search 67, aiops 49, assistant 20, chat 9).",
                "11/11 dịch vụ\n(2.761 test/subtest)",
                "Đạt, 0 skip (593ec39a · 15/12/2026; chi tiết f3ffa54d · 13/12/2026)",
            ],
            [
                "make e2e",
                "Đầu-cuối qua Gateway: auth, catalog, Saga, hoàn phụ phí, webhook, vận chuyển, tìm kiếm, chat, AI, website, RBAC.",
                "73 tệp, 122 bài cấp trên + 359 kiểm thử con",
                "481 đạt, 0 lỗi, 1 bỏ qua có chủ đích (dừng search tay) (593ec39a · 15/12/2026)",
            ],
            [
                "make e2e-web",
                "Cô lập Host, cookie HttpOnly, Origin/CSRF, chặn /api/seller & /api/admin trên site, đặt/trả hàng BFF.",
                "25 tệp, 97 ca",
                "97/97 đạt (593ec39a · 15/12/2026)",
            ],
            [
                "Web tĩnh & Unit",
                "eslint, prettier, tsc, check:data, node --test (BFF, JSON v2, phân quyền, tài chính, Trợ lý AI).",
                "1.617 unit; 12/12 data",
                "0 lỗi tĩnh; 1.617/1.617 đạt (từ 06970d57 · 15/12/2026)",
            ],
            [
                "ui-flows (390 & 1440 px)",
                "Chromium thật: nền tảng 5, website 36, quản trị 6, người bán 13, 8 mẫu giao diện, hành trình 22.",
                "90 luồng trình duyệt",
                "90/90 đạt, 0 lỗi console (593ec39a · 15/12/2026)",
            ],
            [
                "Eval Trợ lý AI",
                "RAG tiếng Việt và prompt injection 5 kênh (trực tiếp, SP, chat, tri thức shop, mã giảm giá).",
                "109 eval; 51 injection",
                "109/109 & 51/51 ở chế độ mock — chưa chấm mô hình thật (593ec39a · 15/12/2026)",
            ],
            [
                "Helm / K8s & Secrets",
                "14 Helm chart × 2 môi trường (helm lint --strict, kubeconform) và create-secrets.sh.",
                "28/28 chart; 7/7 secret",
                "Đạt trên cụm kind cục bộ (đo gần nhất 07/12/2026)",
            ],
        ],
        col_widths=[3.2, 6.2, 2.8, 3.8],
        table_num="4.2",
        caption="Kết quả các bộ kiểm thử chức năng, tích hợp, trình duyệt và hạ tầng",
        font_size=10.0,
        align_cols=["L", "L", "C", "C"],
    )

    add_styled_table(
        doc,
        headers=["Dịch vụ giao dịch lõi", "Ngôn ngữ", "Mục tiêu", "Độ bao phủ đo được", "Đánh giá"],
        rows=[
            ["services/order", "Go 1.22", ">= 60,0%", "80,0% (bỏ mã sinh 80,8%)", "Đạt"],
            ["services/promotion", "Go 1.22", ">= 60,0%", "78,6% (bỏ mã sinh 80,2%)", "Đạt"],
            ["services/payment", "Rust", ">= 60,0%", "87,54% (cargo-llvm-cov)", "Đạt"],
            ["services/shipping (tham chiếu)", "Go 1.22", "Tham chiếu", "64,1% (unit không DB)", "Đạt tham chiếu"],
        ],
        col_widths=[4.0, 2.0, 2.4, 4.8, 2.8],
        table_num="4.3",
        caption="Độ bao phủ mã (make coverage trên PostgreSQL thật; mã nguồn f3ffa54d · 13/12/2026)",
        font_size=10.5,
        align_cols=["L", "C", "C", "C", "C"],
    )

    add_styled_table(
        doc,
        headers=["Mã", "Nhóm tính năng", "Kịch bản kiểm thử và kết quả"],
        rows=[
            [
                "REG-01",
                "OTP, phiên & đổi email (UC-B01, UC-B19)",
                "Mất stream NATS tự tạo lại, lỗi Redis/NATS hoàn tác bản ghi pending; đổi email cảnh báo email cũ; phiên chuyển đăng nhập giữ trần hạn khi xoay token. Đạt.",
            ],
            [
                "REG-02",
                "Hoàn tiền nhiều khoản phụ phí (UC-B09, B26, PAY04)",
                "Đơn VietQR có phụ phí đổi địa chỉ hoàn riêng từng giao dịch, chờ hoàn thủ công ngoài tất toán mới chốt trả hàng, nhập 1 tài khoản cho mọi lệnh hoàn. Đạt (PG thật + 390/1440 px).",
            ],
            [
                "REG-03",
                "Số dư có thể rút & nợ phí (UC-PAY05, S17)",
                "Hoàn sau quyết toán trừ số dư khả dụng trước; rút và duyệt rút khóa đồng thời công nợ phí, trả 409 kèm nút chuyển sang từ chối khi nợ vượt khả dụng. Đạt.",
            ],
            [
                "REG-04",
                "Flash Sale & Trợ lý AI cửa hàng (UC-B16, AI12, AI14)",
                "Hết lượt Flash Sale tự về giá thường; hồ sơ AI chặn ký tự ẩn và thẻ góc nhọn, tách hỏi thử khỏi thống kê, áp hạn mức ngày cho tóm tắt đánh giá; báo nhân viên khi leo thang. Đạt.",
            ],
            [
                "REG-05",
                "Dựng mới máy sạch make demo (13/12/2026)",
                "Clone sạch f3ffa54d không sửa mã chạy make demo hết 10 phút 49 giây (có cache), nạp 20k SP ảnh thay thế, đặt COD 390 px, tạo vận đơn, hỏi AI mock trả SP thật, 0 lỗi console. Đạt.",
            ],
        ],
        col_widths=[1.7, 3.9, 10.4],
        table_num="4.4",
        caption="Các kịch bản hồi quy và xác minh trọng yếu",
        font_size=10.0,
        align_cols=["C", "L", "L"],
    )

    # ------------------------------------------------------------------
    # 4.5 Kiểm thử hiệu năng, tải và độ tin cậy
    # ------------------------------------------------------------------
    add_h2(doc, "4.5. Kiểm thử hiệu năng, tải và độ tin cậy")
    add_para(
        doc,
        "Số liệu tải k6, WebSocket, chaos và khôi phục (Bảng 4.5–4.6) giữ nguyên kết quả đo ngày "
        "21/11/2026 từ docs/EVAL_REPORT.md và docs/TEST_REPORT.md (chưa chạy lại trên v1.0.2); Bảng 4.5 "
        "bổ sung phép đo trang chủ website cửa hàng ngày 13/12/2026 (2717434b).",
    )

    add_styled_table(
        doc,
        headers=["Hạng mục", "Kịch bản thực nghiệm", "Mục tiêu", "Kết quả đo (Ngày đo)", "Đánh giá"],
        rows=[
            [
                "Tìm kiếm tiếng Việt (20.021 SP)",
                "Nạp 20k SP (34,3 s); k6 50 VU qua Gateway; so có/không dấu.",
                "p95 < 200 ms; khớp dấu",
                "Search p95 = 42,97 ms, Suggest 42,62 ms; cùng trả 17.262 KQ (21/11/2026)",
                "ĐẠT",
            ],
            [
                "Đồng bộ Outbox → Search",
                "Duyệt SP mới trên product đến khi tìm thấy qua API.",
                "< 5.000 ms",
                "368,52 ms / 0,37 giây (21/11/2026)",
                "ĐẠT",
            ],
            [
                "Flash Sale (Redis Lua)",
                "1.000 yêu cầu đồng thời tranh 100 suất / 01 SKU (k6 gRPC).",
                "100/100; oversell = 0",
                "Bán 100/100; 900 từ chối; oversell = 0 (21/11/2026)",
                "ĐẠT",
            ],
            [
                "Chat WebSocket đồng thời",
                "Mở 1.000 kết nối WS vào 01 bản sao chat.",
                "1.000 KN, 0 lỗi/drop",
                "1.000/1.000; connect p95 = 34,73 ms; RAM 21 → 71 MB (21/11/2026)",
                "ĐẠT",
            ],
            [
                "Trang chủ website cửa hàng",
                "50 GET / (cách 250 ms) trên da-nang sau sửa cache.",
                "< 300 ms nội bộ",
                "Container web p50 = 29 ms, p95 = 38 ms; Cloudflare p95 = 581 ms (13/12/2026)",
                "ĐẠT",
            ],
            [
                "Đặt hàng 200 VU (chuẩn)",
                "k6 200 VU / 30 s, máy sạch, bật rate limit 180 req/phút/user.",
                "Read < 300 ms; Order < 1 s; 0 5xx",
                "Read p95 = 38,75 ms; Checkout p95 = 204,95 ms; 0 5xx, 5.708 mã 429 (21/11/2026)",
                "ĐẠT",
            ],
            [
                "Đặt hàng 200 VU (0-429 / 1 bản sao)",
                "Tắt rate limit trên 1 container Postgres và 1 bản sao mỗi dịch vụ.",
                "Read < 300 ms; Order < 1 s",
                "Read p95 = 1.914 ms; Checkout p95 = 7.946 ms; 0,23% lỗi 5xx (21/11/2026)",
                "CHƯA ĐẠT",
            ],
        ],
        col_widths=[3.0, 4.1, 2.7, 4.4, 1.8],
        table_num="4.5",
        caption="Kết quả đo hiệu năng và tải (k6/WS ngày 21/11/2026; trang chủ ngày 13/12/2026)",
        font_size=9.5,
        align_cols=["L", "L", "L", "L", "C"],
    )

    add_styled_table(
        doc,
        headers=["Hạng mục độ tin cậy", "Kịch bản kiểm chứng", "Mục tiêu", "Kết quả đo (Ngày đo)", "Đánh giá"],
        rows=[
            [
                "Sao lưu & Khôi phục (Restore Drill)",
                "backup.sh rồi restore-drill.sh --fresh vào PostgreSQL mới.",
                "Khớp bảng và dòng",
                "9 CSDL / 77 bảng / 328.473 dòng khớp 100% trong 2,45 s; 11/11 SHA-256 hợp lệ (21/11/2026).",
                "ĐẠT",
            ],
            [
                "Chaos & AIOps (5 kịch bản)",
                "payment chậm, dừng order, lỗi DB promotion, mất NATS, search CPU cao.",
                "Phát hiện < 120 s; RCA >= 4/5",
                "Phát hiện 5/5 trong 10,5–30,1 s (TB 19,2 s); RCA 5/5; RAM 20,83 MiB; dry_run = true (21/11/2026).",
                "ĐẠT",
            ],
            [
                "Giám sát 3 trụ cột & cảnh báo",
                "Target Prometheus, trace Tempo Gateway→Search, Telegram relay mock.",
                "Target up; có trace",
                "16/16 target up; Tempo 200; 98 cảnh báo; 4 dashboard/24 luật (21/11/2026), v1.0.2 tăng 5 dashboard/38 luật (cục bộ).",
                "ĐẠT (Cục bộ)",
            ],
            [
                "Kubernetes cục bộ (kind)",
                "14 Helm chart qua make deploy, RollingUpdate, HPA và rollback.",
                "Không gián đoạn",
                "14/14 chart chạy trên kind; rolling update & rollback không rớt yêu cầu (21/11/2026). Chưa chạy trên prod.",
                "ĐẠT (Cục bộ)",
            ],
        ],
        col_widths=[3.0, 4.2, 2.5, 4.6, 1.7],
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
        "Bảng 4.7 tổng hợp kiểm thử bảo mật, tách dữ liệu giữa cửa hàng và an toàn Trợ lý AI sau 6 lượt "
        "rà soát bảo mật cùng vòng làm cứng 3 lượt rà độc lập (d1ffc4d4, 593ec39a · 15/12/2026), ghi rõ "
        "phần chạy mã thật và phần chấm ở chế độ LLM_MODE=mock.",
    )
    add_styled_table(
        doc,
        headers=["Nhóm kiểm thử an toàn", "Phương pháp kiểm tra", "Kết quả đo (Mã nguồn · Ngày)", "Minh bạch chế độ"],
        rows=[
            [
                "Rà bảo mật, RBAC 6 vai trò & BOLA/IDOR",
                "6 lượt rà bảo mật + 3 lượt làm cứng; kiểm 56 quyền, RPC nội bộ chỉ nhận token order-service, truy cập chéo đơn/hoàn tiền.",
                "0 P0/P1 mở lượt cuối; truy cập vượt quyền và gRPC sai token bị từ chối 403 (d1ffc4d4, 593ec39a · 15/12/2026).",
                "Mã thật (Gateway, gRPC, PostgreSQL).",
            ],
            [
                "Cô lập đa cửa hàng theo HTTP Host",
                "make e2e-web (25 tệp, 97 ca): phiên đa host, chặn /api/seller & /api/admin trên site, kiểm Origin/CSRF.",
                "97/97 đạt: cookie tách host, dữ liệu shop tách riêng, route quản trị trả 404 trên site (593ec39a · 15/12/2026).",
                "Next.js BFF & Gateway thật.",
            ],
            [
                "An toàn mẫu giao diện (XSS/SSRF/SVG)",
                "11 payload (<script>, javascript:, onerror, SVG, 127.0.0.1, 169.254.169.254, @import), JSON sâu > 8, khóa trùng.",
                "11/11 payload bị chặn 400; bảng màu tương phản < 4,5:1 bị từ chối (593ec39a · 15/12/2026).",
                "Trình kiểm tra thật của user.",
            ],
            [
                "Webhook thanh toán, SSRF & web",
                "HMAC sai, timestamp > 300 s, lặp 10 lần provider_tx_id, thiếu khóa prod; chặn IP nội bộ ảnh chat & Web Push.",
                "Webhook giả bị chặn; lặp 10 lần ghi 01 bút toán; fail-fast khi thiếu khóa prod; web chạy next@15.5.29 (593ec39a · 15/12/2026).",
                "Mã thật (payment Rust, chat, notification, web).",
            ],
            [
                "Chống Prompt Injection (4 lớp bộ lọc)",
                "51 ca (17 trực tiếp, 12 mô tả SP, 11 chat, 8 tri thức shop, 3 mã giảm giá); chuẩn hóa ký tự ẩn, Base64, thẻ góc nhọn.",
                "51/51 bị chặn hoặc làm sạch; che PII/JWT trong log; không lộ đuôi bí mật (593ec39a · 15/12/2026).",
                "Guardrail thật; bộ eval chạy LLM_MODE=mock.",
            ],
            [
                "Chất lượng RAG & TTFT Trợ lý AI",
                "evals/assistant 109 câu tiếng Việt (sản phẩm, chính sách, đơn, thêm giỏ, tách shop); đo TTFT trên Docker.",
                "109/109 đạt (593ec39a · 15/12/2026); TTFT = 46,43 ms (21/11/2026).",
                "LLM_MODE=mock & EMBEDDING_MODE=mock; chưa chấm trên Anthropic thật.",
            ],
        ],
        col_widths=[3.1, 4.7, 4.6, 3.6],
        table_num="4.7",
        caption="Kết quả kiểm thử bảo mật, RBAC, cô lập cửa hàng và an toàn Trợ lý AI",
        font_size=9.5,
        align_cols=["L", "L", "L", "L"],
    )

    add_callout(
        doc,
        "Tóm lược Chương IV",
        [
            "Trên bản phát hành v1.0.2 (593ec39a · 15/12/2026), các bộ kiểm thử tự động đều đạt: make up/lint "
            "rc=0, make test (122 gói Go, 399 Rust), make test-db 11/11 dịch vụ 0 skip (2.761 ca ở 13/12), "
            "make e2e 73 tệp / 481 đạt / 1 bỏ qua có chủ đích, make e2e-web 97/97, unit web 1.617/1.617, "
            "ui-flows 90/90, eval AI 109/109 và injection 51/51 (mock), coverage 78,6%–87,54% ở 03 dịch vụ "
            "lõi và 0 lỗ hổng P0/P1 mở. Các số đo tải, chaos và restore drill ngày 21/11/2026 giữ nguyên ngày "
            "đo gốc, trong đó đặt hàng 200 VU tắt rate limit trên 01 bản sao chưa đạt. Chương V đánh giá mức "
            "hoàn thành, hạn chế và hướng phát triển.",
        ],
    )
