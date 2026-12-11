"""
CHƯƠNG III. THIẾT KẾ HỆ THỐNG (đúng khung templates.md):
3.1. Công nghệ và công cụ sử dụng (01 mục tổng hợp duy nhất)
3.2. Kiến trúc tổng thể và phân rã microservice (Hình 3.1, 3.2)
3.3. Thiết kế cơ sở dữ liệu và mô hình dữ liệu (Hình 3.3 + 16 bảng từ điển chuẩn 4 cột)
3.4. Thiết kế API và cơ chế giao tiếp giữa các dịch vụ
3.5. Thiết kế các luồng nghiệp vụ/kỹ thuật trọng yếu (4 tiểu mục, Hình 3.4 & 3.6)
3.6. Thiết kế đa cửa hàng, storefront và cô lập dữ liệu (Hình 3.5)
3.7. Thiết kế trợ lý AI/RAG và kiểm soát quyền công cụ
3.8. Thiết kế bảo mật, triển khai và giám sát hệ thống (Hình 3.7)
3.9. Thiết kế giao diện các phân hệ chính (4 khung chèn hình đại diện)
"""

from __future__ import annotations

from docx import Document

from docx_helpers import (
    add_bullet,
    add_callout,
    add_chapter_heading,
    add_code_block,
    add_db_schema_table,
    add_diagram,
    add_h2,
    add_h3,
    add_para,
    add_screenshot_placeholder,
    add_styled_table,
)


def build_chapter_3(doc: Document) -> None:
    add_chapter_heading(doc, "CHƯƠNG III. THIẾT KẾ HỆ THỐNG", page_break=True)

    # ------------------------------------------------------------------
    # 3.1 Công nghệ và công cụ sử dụng
    # ------------------------------------------------------------------
    add_h2(doc, "3.1. Công nghệ và công cụ sử dụng")
    add_para(
        doc,
        "Thay vì trình bày lý thuyết dàn trải từng công nghệ thành nhiều tiểu mục riêng, Bảng 3.1 tổng hợp "
        "tập trung toàn bộ các công nghệ, phiên bản và công cụ trực tiếp tham gia cấu thành NexusMart kèm lý "
        "do lựa chọn kiến trúc (tham chiếu các hồ sơ ADR trong thư mục docs/adr/).",
    )
    add_styled_table(
        doc,
        headers=["Nhóm tầng", "Công nghệ & Phiên bản", "Vai trò trong NexusMart & Lý do lựa chọn"],
        rows=[
            [
                "Frontend &\nLớp BFF",
                "Next.js 15.5.29 (App Router), React 19, TypeScript, Tailwind CSS v4, shadcn/ui",
                "Xây dựng ứng dụng Web hợp nhất (65 trang, 254 BFF route /api/*): hỗ trợ SSR/ISR tốt cho SEO storefront, phân giải Host tại middleware.ts, giữ cookie phiên HttpOnly phía server và thiết kế hệ thống token giao diện --ui-* cho 8 mẫu (ADR-0011).",
            ],
            [
                "Backend\nMicroservices",
                "Go 1.22 (Gateway + 10 dịch vụ nghiệp vụ)",
                "Biên dịch ra binary tĩnh gọn nhẹ, goroutine chi phí thấp cho tải đồng thời cao (Chat 1.000 WS, Checkout, Search), hỗ trợ gốc cho gRPC, PostgreSQL (pgxpool) và OpenTelemetry.",
            ],
            [
                "Tài chính &\nAIOps",
                "Rust (Axum, Tonic, Tokio, SQLx) cho payment & aiops",
                "Đảm bảo an toàn bộ nhớ tuyệt đối, không có garbage collector làm giật độ trễ, kiểu nguyên i64 chặt chẽ cho sổ cái tiền tệ VND và mức tiêu thụ bộ nhớ cực thấp (~20,83 MiB RAM cho AIOps Engine).",
            ],
            [
                "Cơ sở dữ liệu\n& Lưu trữ",
                "PostgreSQL 16 (9 DB), pgvector/pgvector:pg16 (search_db), SeaweedFS (S3)",
                "Tuân thủ Database-per-Service (10 DB, 104 migration), hỗ trợ ACID/JSONB/trigger kiểm toán và chỉ mục vector HNSW 256 chiều ngay trên PostgreSQL; SeaweedFS cung cấp lưu trữ ảnh và bản sao lưu tương thích S3 nội bộ.",
            ],
            [
                "Tìm kiếm &\nBộ nhớ đệm",
                "Meilisearch v1.58, Redis 7",
                "Meilisearch phục vụ tìm kiếm toàn văn tiếng Việt chịu lỗi chính tả với độ trễ p95 < 50 ms; Redis 7 đảm nhiệm 05 vai trò: giỏ hàng, Lua script nguyên tử Flash Sale/Quota AI, rate limit biên, lưu OTP/ws-ticket và Pub/Sub + Presence cho Chat đa instance.",
            ],
            [
                "Giao tiếp\nliên dịch vụ",
                "gRPC / Protocol Buffers (11 file .proto, 245 RPC), NATS JetStream, SSE, WebSocket",
                "gRPC tạo hợp đồng kiểu mạnh và hiệu năng cao qua HTTP/2 cho lệnh đồng bộ (Saga); NATS JetStream (stream NEXUSMART 8 subject + NEXUSMART_DLQ) bảo đảm truyền sự kiện bất đồng bộ bền vững kết hợp Transactional Outbox.",
            ],
            [
                "Bảo mật &\nMật mã học",
                "Argon2id, Ed25519 JWT, AES-256-GCM, HMAC-SHA256, JSON Schema v2",
                "Argon2id chống tấn công GPU/ASIC lên mật khẩu; Ed25519 tách cặp khóa riêng cho người dùng và từng microservice (disjoint KIDs); AES-256-GCM bảo vệ tài khoản ngân hàng/khóa hãng vận chuyển; Declarative Theme JSON v2 loại bỏ thực thi mã tùy ý trên storefront (ADR-0001).",
            ],
            [
                "Quan sát,\nTriển khai &\nKiểm thử",
                "OpenTelemetry, Prometheus, Alertmanager, Loki, Promtail, Tempo, Grafana, Docker, Kubernetes (kind), Helm (14 charts), GitHub Actions, k6, Playwright",
                "Quan sát đủ 3 trụ cột (Metrics/Logs/Traces) có tương quan trace_id; đóng gói 15/15 container multi-stage non-root; triển khai chuẩn Helm hỗ trợ HPA & rollback (ADR-0008); kiểm chứng tự động từ Unit/DB/E2E đến chịu tải k6 và Chaos Engineering.",
            ],
        ],
        col_widths=[2.4, 4.3, 9.3],
        table_num="3.1",
        caption="Tổng hợp công nghệ và công cụ trực tiếp sử dụng trong hệ thống NexusMart",
        font_size=10.0,
        align_cols=["L", "L", "L"],
    )

    # ------------------------------------------------------------------
    # 3.2 Kiến trúc tổng thể và phân rã microservice
    # ------------------------------------------------------------------
    add_h2(doc, "3.2. Kiến trúc tổng thể và phân rã microservice")
    add_para(
        doc,
        "Kiến trúc tổng thể của NexusMart (Hình 3.1) được chia thành 04 phân tầng tách biệt rõ ranh giới mạng "
        "và trách nhiệm: (1) Tầng trình bày & BFF (Next.js Web) đóng vai trò phân giải tên miền cửa hàng và "
        "bảo vệ phiên cookie HttpOnly; (2) Tầng biên (API Gateway Go) kiểm soát lưu lượng, xác thực JWT, RBAC "
        "biên và proxy cho REST/SSE/WebSocket; (3) Tầng 11 microservice nghiệp vụ độc lập giao tiếp nội bộ qua "
        "gRPC và NATS JetStream (không mở cổng công khai); và (4) Tầng dữ liệu cô lập kết hợp cụm Observability "
        "& AIOps Engine (Rust) giám sát khép kín.",
    )
    add_diagram(
        doc,
        fig_key="fig_3_1_arch_overview",
        fig_num="3.1",
        caption="Kiến trúc tổng thể 13 dịch vụ backend, Web BFF, tầng lưu trữ cô lập và stack Observability/AIOps",
        width_cm=15.6,
    )

    add_para(
        doc,
        "Biểu đồ thành phần (Hình 3.2) làm rõ các giao diện cung cấp và tiêu thụ giữa các gói phần mềm: Web BFF "
        "giao tiếp với API Gateway qua mạng nội bộ bff kèm header W3C traceparent; dịch vụ order đóng vai trò "
        "điều phối viên (orchestrator) gọi đồng bộ sang product, promotion, shipping và payment trong quá trình "
        "Checkout/Refund Saga; dịch vụ assistant tái sử dụng trực tiếp năng lực tìm kiếm hybrid của search qua "
        "gRPC (không nhân bản kho vector) và gọi các công cụ hành động đi ngược qua API Gateway bằng JWT của "
        "chính người dùng cuối.",
    )
    add_diagram(
        doc,
        fig_key="fig_3_2_component_diagram",
        fig_num="3.2",
        caption="Biểu đồ thành phần (Component Diagram) mô tả quan hệ phụ thuộc gRPC, HTTP và sự kiện NATS",
        width_cm=15.6,
    )

    add_styled_table(
        doc,
        headers=["Thành phần", "Ngôn ngữ", "Cổng nội bộ\n(gRPC / HTTP)", "CSDL / Hạ tầng riêng", "Trách nhiệm cốt lõi"],
        rows=[
            ["web", "TypeScript /\nNext.js 15", "— / :3300\n(Public)", "Stateless BFF", "Storefront đa cửa hàng cô lập Host, 65 trang (shop/site/seller/admin), 254 BFF route, Site Studio 8 mẫu."],
            ["gateway", "Go 1.22", "— / :28080\n(Public)", "Redis (rate limit)", "Cổng REST/SSE/WS duy nhất, xác thực Ed25519 JWT, RBAC 56 quyền, rate limit IP/User, truyền W3C traceparent."],
            ["user", "Go 1.22", ":50051 / :8081", "user_db + Redis", "Auth Argon2id, rotating refresh, quản lý phiên & đổi email OTP (UC-B19), RBAC, KYC shop, audit_logs, Site/Domain."],
            ["product", "Go 1.22", ":50052 / :28082", "product_db", "Danh mục, sản phẩm/SKU, optimistic lock tồn kho, tách tồn Flash Sale, nhập CSV, từ khóa cấm, outbox product.*."],
            ["cart", "Go 1.22", ":50053 / :28083", "Redis", "Giỏ hàng phân tách theo cửa hàng/người mua, kiểm tra tồn kho và giá thực thời gian thực."],
            ["promotion", "Go 1.22", ":50054 / :8084", "promotion_db +\nRedis Lua", "Voucher sàn/shop/freeship, xu thưởng, Flash Sale nguyên tử Lua Redis, chương trình giảm giá shop."],
            ["order", "Go 1.22", ":50055 / :8085", "order_db", "Checkout Saga & Refund Saga, Idempotency-Key, máy trạng thái đơn & đổi trả, khiếu nại, outbox order.*."],
            ["payment", "Rust\n(Axum/Tonic)", ":50056 / :8086", "payment_db", "Tiền nguyên VND, sổ cái ghi kép, COD/VietQR/ZaloPay v2, webhook HMAC/replay/10x idempotent, đối soát & chi trả."],
            ["shipping", "Go 1.22", ":50057 / :8087", "shipping_db", "Adapter GHN/GHTK/Mock có circuit breaker, tạo vận đơn/nhãn PDF, 34 tỉnh 2 cấp & map 63→34, webhook giao vận."],
            ["notification", "Go 1.22", ":50058 / :8088", "notification_db\n+ Mailpit", "Consumer NATS idempotent gửi email OTP/cảnh báo/đơn hàng, thông báo chat offline (UC-B14), DLQ che OTP/PII."],
            ["search", "Go 1.22", ":50059 / :8089", "search_db (pgvector)\n+ Meilisearch", "Chuẩn hóa dấu tiếng Việt, tìm kiếm lai Meilisearch + pgvector 256-dim RRF k=60, facet, suggest, SimilarProducts."],
            ["chat", "Go 1.22", ":50060 / :28090", "chat_db +\nRedis Pub/Sub", "WebSocket đa replica qua Redis Pub/Sub, vé ws-ticket dùng 1 lần, presence + outbox chat.message_created (UC-B14)."],
            ["assistant", "Go 1.22", ":50061 / :28091", "assistant_db +\nRedis Lua", "SSE streaming, RAG sản phẩm/chính sách theo shop_id, 6 tool dùng JWT user, 4 lớp Guardrail, handoff CSKH (UC-AI12)."],
            ["aiops", "Rust\n(Tokio/Axum)", "— / :8092", "Stateless\n(Prom/Loki/Tempo)", "Phát hiện bất thường Z-score + EWMA, gom ngữ cảnh che PII, phân tích RCA và tự khắc phục allowlist/dry-run."],
        ],
        col_widths=[2.1, 2.0, 2.3, 3.0, 6.6],
        table_num="3.2",
        caption="Ma trận phân rã 13 dịch vụ backend và ứng dụng Web BFF của NexusMart",
        font_size=9.5,
        align_cols=["L", "L", "C", "L", "L"],
    )

    # ------------------------------------------------------------------
    # 3.3 Thiết kế cơ sở dữ liệu và mô hình dữ liệu
    # ------------------------------------------------------------------
    add_h2(doc, "3.3. Thiết kế cơ sở dữ liệu và mô hình dữ liệu")
    add_para(
        doc,
        "Toàn bộ dữ liệu bền vững tuân thủ nghiêm ngặt mẫu thiết kế Database-per-Service nhằm loại bỏ khớp nối "
        "cứng ở tầng lưu trữ: 09 dịch vụ dùng 09 cơ sở dữ liệu tách biệt trên cụm PostgreSQL 16 (cổng nội bộ "
        "5432) và dịch vụ search dùng cơ sở dữ liệu search_db riêng chạy mở rộng pgvector (cổng nội bộ 5433) "
        "để tránh tải truy vấn vector HNSW ảnh hưởng đến các giao dịch OLTP của đơn hàng và thanh toán. Tổng "
        "cộng có 104 tệp migration SQL được quản lý có thứ tự và khóa chống chạy tranh chấp (advisory lock). "
        "Hình 3.3 khái quát mô hình thực thể – liên kết (ERD) giữa các thực thể lõi liên miền (liên kết xuyên "
        "CSDL bằng mã định danh logic, không dùng khóa ngoại SQL chéo database).",
    )
    add_diagram(
        doc,
        fig_key="fig_3_3_domain_erd",
        fig_num="3.3",
        caption="Sơ đồ thực thể – liên kết (Domain ERD) các bảng dữ liệu cốt lõi giữa các miền dịch vụ",
        width_cm=15.6,
    )

    add_styled_table(
        doc,
        headers=["Cơ sở dữ liệu", "Dịch vụ sở hữu", "Số Migration", "Các bảng dữ liệu chính trong CSDL"],
        rows=[
            ["user_db", "user", "15", "users, refresh_tokens, shops, addresses, audit_logs, sites, site_versions, domains, site_templates, site_pages, cod_rejections, password_resets, shop_bank_accounts, shop_suspension_approvals, user_activity_logs, outbox_events"],
            ["product_db", "product", "14", "categories, products, skus, stock_reservations, stock_history, flash_sale_stock_reservations, sku_price_history, category_fee_schedules, product_reviews, banned_keywords, product_import_jobs/rows, shop_collections, outbox_events"],
            ["order_db", "order", "23", "checkout_groups, orders, order_items, order_timeline_events, return_requests, return_events, complaints, order_address_changes, shop_customer_notes, outbox_events, processed_events, dead_letter_events"],
            ["payment_db", "payment (Rust)", "21", "ledger_accounts, ledger_transactions, ledger_entries, payments, payment_shop_allocations, webhook_events, refunds, reconciliation_queue/runs/items, seller_payouts, payment_fee_configs, payment_method_configs, outbox_events"],
            ["shipping_db", "shipping", "10", "provinces (34), wards (3.321), legacy_address_mappings, shipments, shipment_events, webhook_events, shop_shipping_settings, carrier_configs, fallback_rates, shipment_create_jobs, outbox_events"],
            ["promotion_db", "promotion", "7", "vouchers, user_vouchers, flash_sales, flash_sale_items, coin_accounts, coin_transactions, promotion_reservations, shop_discount_programs/items, promotion_user_usage, processed_events, dead_letter_events"],
            ["notification_db", "notification", "6", "notifications, notification_preferences, processed_events, dead_letter_events, user_contacts, order_participants, shop_owners, notification_email_dedups"],
            ["search_db (pgvector)", "search", "3", "product_documents, product_embeddings (vector 256-dim HNSW), search_categories, search_shops, search_history, reindex_jobs, processed_events, dead_letter_events"],
            ["chat_db", "chat", "3", "chat_conversations, chat_messages (seq BIGSERIAL), chat_shop_auto_replies, outbox_events"],
            ["assistant_db", "assistant", "2", "assistant_conversations, assistant_messages, assistant_feedback, assistant_reviews, assistant_review_summaries, assistant_handoff_tickets, assistant_usage_logs, assistant_processed_events"],
            ["Tổng cộng: 10 CSDL", "10 dịch vụ có trạng thái", "104", "Dịch vụ cart dùng Redis; gateway và aiops không sở hữu CSDL quan hệ (stateless)."],
        ],
        col_widths=[2.8, 2.4, 2.0, 8.8],
        table_num="3.3",
        caption="Tổng quan 10 cơ sở dữ liệu cô lập và phân bổ 104 tệp migration SQL",
        font_size=9.5,
        align_cols=["L", "L", "C", "L"],
    )

    add_para(
        doc,
        "Dưới đây là đặc tả chi tiết cấu trúc cột, kiểu dữ liệu và ràng buộc toàn vẹn (theo biểu mẫu 04 cột) "
        "của 16 bảng cốt lõi đại diện cho các miền nghiệp vụ quan trọng nhất (từ Bảng 3.4 đến Bảng 3.19). "
        "Toàn bộ danh mục 104 tệp migration được tóm lược tại Phụ lục C.",
    )

    # 16 Core DB Tables (matching real SQL migrations 100%)
    add_db_schema_table(
        doc, "3.4", "user_db", "users", "Lưu trữ tài khoản người dùng, vai trò và trạng thái rủi ro COD",
        [
            ("id", "UUID", "NOT NULL", "PRIMARY KEY – Định danh duy nhất người dùng"),
            ("full_name", "TEXT", "NOT NULL", "Họ và tên hiển thị"),
            ("email", "TEXT", "NOT NULL", "UNIQUE (case-insensitive index) – Địa chỉ email đăng nhập & nhận OTP"),
            ("phone", "TEXT", "NOT NULL", "DEFAULT '' – Số điện thoại liên hệ"),
            ("password_hash", "TEXT", "NOT NULL", "Chuỗi băm Argon2id kèm salt ngẫu nhiên"),
            ("role", "TEXT", "NOT NULL", "DEFAULT 'buyer' – buyer | seller | 6 vai trò quản trị nội bộ"),
            ("status", "TEXT", "NOT NULL", "DEFAULT 'PENDING_VERIFICATION' – PENDING_VERIFICATION | ACTIVE | LOCKED"),
            ("shop_id", "UUID", "NULL", "Liên kết logic tới gian hàng sở hữu nếu role là seller"),
            ("cod_rejected_count", "INTEGER", "NOT NULL", "DEFAULT 0 – Đếm số lần bom hàng COD (BR-01: >= 3 chặn COD)"),
            ("created_at / updated_at", "TIMESTAMPTZ", "NOT NULL", "DEFAULT NOW() – Dấu thời gian tạo và cập nhật cuối"),
        ],
    )

    add_db_schema_table(
        doc, "3.5", "user_db", "refresh_tokens", "Quản lý phiên đăng nhập đa thiết bị và phát hiện tái sử dụng token",
        [
            ("id", "UUID", "NOT NULL", "PRIMARY KEY – Định danh phiên đăng nhập (dùng cho ListSessions/Revoke)"),
            ("user_id", "UUID", "NOT NULL", "FK REFERENCES users(id) ON DELETE CASCADE"),
            ("family_id", "UUID", "NOT NULL", "Nhóm các refresh token cùng chuỗi xoay vòng để thu hồi hàng loạt khi bị đánh cắp"),
            ("token_hash", "TEXT", "NOT NULL", "UNIQUE – Băm SHA-256 của Refresh Token (không lưu plaintext)"),
            ("expires_at", "TIMESTAMPTZ", "NOT NULL", "Thời điểm hết hạn phiên (mặc định 7 ngày)"),
            ("revoked_at", "TIMESTAMPTZ", "NULL", "Thời điểm bị thu hồi thủ công hoặc do phát hiện reuse"),
            ("replaced_by_id", "UUID", "NULL", "Trỏ tới token mới thay thế khi xoay vòng (rotation)"),
            ("user_agent / ip_address", "TEXT", "NOT NULL", "Thông tin thiết bị và địa chỉ IP hiển thị tại tab Bảo mật (UC-B19)"),
        ],
    )

    add_db_schema_table(
        doc, "3.6", "user_db", "shops", "Hồ sơ KYC và trạng thái hoạt động của từng cửa hàng",
        [
            ("id", "UUID", "NOT NULL", "PRIMARY KEY – Định danh shop_id dùng để cô lập dữ liệu liên dịch vụ"),
            ("owner_user_id", "UUID", "NOT NULL", "FK REFERENCES users(id) ON DELETE CASCADE – Chủ sở hữu gian hàng"),
            ("name", "TEXT", "NOT NULL", "Tên hiển thị chính thức của cửa hàng"),
            ("pickup_address_id", "TEXT", "NOT NULL", "DEFAULT '' – Mã địa chỉ kho lấy hàng chuẩn 34 tỉnh"),
            ("contact_phone", "TEXT", "NOT NULL", "DEFAULT '' – Số điện thoại chăm sóc khách hàng của shop"),
            ("business_license_doc", "TEXT", "NOT NULL", "DEFAULT '' – Đường dẫn tài liệu hồ sơ KYC trên SeaweedFS"),
            ("status", "TEXT", "NOT NULL", "DEFAULT 'PENDING' – PENDING | ACTIVE | REJECTED | SUSPENDED"),
            ("rejection_reason", "TEXT", "NOT NULL", "DEFAULT '' – Lý do từ chối KYC hoặc tạm ngưng"),
        ],
    )

    add_db_schema_table(
        doc, "3.7", "user_db", "sites", "Cấu hình website cửa hàng (Storefront) và xuất bản Declarative Theme JSON v2",
        [
            ("id", "UUID", "NOT NULL", "PRIMARY KEY – Định danh storefront"),
            ("shop_id", "UUID", "NOT NULL", "UNIQUE FK REFERENCES shops(id) – Quan hệ 1–1 mỗi shop một storefront"),
            ("subdomain", "TEXT", "NOT NULL", "UNIQUE – Tên miền phụ <slug>.nexusmart.localhost dùng phân giải Host"),
            ("status", "TEXT", "NOT NULL", "CHECK (status IN ('DRAFT', 'PUBLISHED', 'SUSPENDED'))"),
            ("draft_config", "JSONB", "NOT NULL", "Cấu hình bản nháp Declarative Theme JSON v2 (<= 128 KiB, độ sâu <= 8)"),
            ("published_version_id", "UUID", "NULL", "Trỏ tới bản chụp bất biến đang xuất bản trong bảng site_versions"),
            ("published_at", "TIMESTAMPTZ", "NULL", "Thời điểm xuất bản phiên bản gần nhất"),
            ("suspended_reason", "TEXT", "NOT NULL", "DEFAULT '' – Lý do tạm đình chỉ website nếu vi phạm"),
        ],
    )

    add_db_schema_table(
        doc, "3.8", "user_db", "audit_logs", "Nhật ký kiểm toán quản trị chỉ ghi thêm (append-only có DB trigger bảo vệ)",
        [
            ("id", "UUID", "NOT NULL", "PRIMARY KEY – Định danh bản ghi kiểm toán"),
            ("actor_id", "TEXT", "NOT NULL", "Mã định danh quản trị viên thực hiện thao tác"),
            ("actor_role", "TEXT", "NOT NULL", "Vai trò tại thời điểm thực thi (super_admin, accountant, cskh...)"),
            ("action", "TEXT", "NOT NULL", "Mã hành động chuẩn hóa (vd: shop.suspend.approve, payout.approve)"),
            ("target_type / target_id", "TEXT", "NOT NULL", "Loại và định danh tài nguyên bị tác động"),
            ("before_json / after_json", "TEXT", "NOT NULL", "DEFAULT '{}' – Bản chụp trạng thái trước và sau khi thay đổi"),
            ("reason / ip_address", "TEXT", "NOT NULL", "Lý do thao tác và địa chỉ IP nguồn; trigger chặn mọi lệnh UPDATE/DELETE"),
            ("created_at", "TIMESTAMPTZ", "NOT NULL", "DEFAULT NOW() – Mốc thời gian không thể sửa đổi"),
        ],
    )

    add_db_schema_table(
        doc, "3.9", "product_db", "products", "Thông tin gốc sản phẩm và trạng thái kiểm duyệt danh mục",
        [
            ("id", "TEXT", "NOT NULL", "PRIMARY KEY – Định danh sản phẩm"),
            ("shop_id", "TEXT", "NOT NULL", "INDEX – Khóa phân tách sản phẩm theo cửa hàng"),
            ("category_id", "TEXT", "NOT NULL", "FK REFERENCES categories(id) ON DELETE RESTRICT"),
            ("name / description", "TEXT", "NOT NULL", "Tên và mô tả sản phẩm (đã kiểm duyệt qua banned_keywords)"),
            ("images", "JSONB", "NOT NULL", "DEFAULT '[]' – Danh sách URL ảnh sản phẩm lưu trên SeaweedFS"),
            ("status", "TEXT", "NOT NULL", "CHECK IN ('PENDING','APPROVED','REJECTED','HIDDEN','OUT_OF_STOCK')"),
            ("min_price_vnd / max_price_vnd", "BIGINT", "NOT NULL", "DEFAULT 0 – Khoảng giá nguyên VND tổng hợp tự động từ bảng skus"),
            ("deleted_at", "TIMESTAMPTZ", "NULL", "Hỗ trợ xóa mềm (soft delete) bảo toàn lịch sử đơn hàng cũ"),
        ],
    )

    add_db_schema_table(
        doc, "3.10", "product_db", "skus", "Biến thể sản phẩm, giá nguyên VND và kiểm soát tồn kho lạc quan",
        [
            ("id", "TEXT", "NOT NULL", "PRIMARY KEY – Định danh biến thể SKU"),
            ("product_id", "TEXT", "NOT NULL", "FK REFERENCES products(id) ON DELETE CASCADE"),
            ("sku_code / name", "TEXT", "NOT NULL", "Mã SKU quản lý kho và tên biến thể hiển thị"),
            ("attributes", "JSONB", "NOT NULL", "DEFAULT '{}' – Thuộc tính biến thể (vd: {\"Màu\": \"Đen\", \"Size\": \"L\"})"),
            ("price_vnd", "BIGINT", "NOT NULL", "CHECK (price_vnd > 0) – Giá bán đơn vị nguyên VND"),
            ("stock", "INT", "NOT NULL", "CHECK (stock >= 0) – Tổng số lượng tồn kho vật lý"),
            ("reserved_stock", "INT", "NOT NULL", "CHECK (reserved_stock >= 0 AND reserved_stock <= stock) – Tồn đang giữ cho đơn"),
            ("flash_sale_reserved_stock", "INT", "NOT NULL", "DEFAULT 0 – Tồn kho khóa riêng cho suất Flash Sale (tách đơn thường)"),
            ("version", "BIGINT", "NOT NULL", "DEFAULT 1 – Số phiên bản phục vụ Optimistic Locking chống ghi đè đồng thời"),
            ("weight_grams", "INT", "NOT NULL", "CHECK (weight_grams >= 0) – Khối lượng (gram) phục vụ tính cước vận chuyển"),
            ("status", "TEXT", "NOT NULL", "CHECK IN ('ACTIVE', 'OUT_OF_STOCK', 'INACTIVE')"),
        ],
    )

    add_db_schema_table(
        doc, "3.11", "order_db", "checkout_groups", "Nhóm phiên thanh toán và khóa chống tạo đơn trùng lặp (Idempotency)",
        [
            ("id", "TEXT", "NOT NULL", "PRIMARY KEY – Định danh phiên Checkout Saga"),
            ("buyer_id", "TEXT", "NOT NULL", "Định danh người mua tạo phiên đặt hàng"),
            ("idempotency_key", "TEXT", "NOT NULL", "UNIQUE (buyer_id, idempotency_key) – Chống tạo trùng đơn khi gửi lại request"),
            ("status", "TEXT", "NOT NULL", "Trạng thái điều phối Saga (INITIATED, RESERVED, CREATED, FAILED, COMPENSATED)"),
            ("payment_method", "TEXT", "NOT NULL", "Phương thức thanh toán (COD, VIETQR, ZALOPAY)"),
            ("payment_id / payment_status", "TEXT", "NOT NULL", "Mã tham chiếu và trạng thái đồng bộ từ dịch vụ payment (Rust)"),
            ("qr_url / qr_code", "TEXT", "NOT NULL", "Thông tin mã QR thanh toán trả về cho màn hình chờ SSE"),
            ("payment_expires_at", "TIMESTAMPTZ", "NULL", "Hạn thanh toán trực tuyến (mặc định 15 phút) cho Expiry Worker"),
            ("total_payable_vnd", "BIGINT", "NOT NULL", "Tổng tiền thực trả nguyên VND của cả nhóm checkout"),
            ("response_snapshot_json", "JSONB", "NULL", "Bản chụp kết quả JSON trả lại nguyên trạng khi gặp yêu cầu trùng Idempotency-Key"),
        ],
    )

    add_db_schema_table(
        doc, "3.12", "order_db", "orders", "Đơn hàng chi tiết theo từng cửa hàng và tách bạch 06 tầng giảm giá",
        [
            ("id / order_code", "TEXT", "NOT NULL", "PRIMARY KEY (id) và UNIQUE (order_code) – Mã đơn thân thiện cho người dùng"),
            ("checkout_group_id", "TEXT", "NOT NULL", "FK REFERENCES checkout_groups(id) – Liên kết về phiên checkout cha"),
            ("buyer_id / shop_id", "TEXT", "NOT NULL", "INDEX – Khóa phân tách quyền truy cập chống BOLA giữa các shop/người mua"),
            ("status", "TEXT", "NOT NULL", "Trạng thái máy trạng thái đơn (PENDING_PAYMENT → ... → COMPLETED / REFUNDED)"),
            ("subtotal_vnd", "BIGINT", "NOT NULL", "Tổng giá trị hàng hóa trước khuyến mãi (VND)"),
            ("flash_sale_discount_vnd", "BIGINT", "NOT NULL", "Số tiền giảm tầng 1 (Flash Sale)"),
            ("shop_voucher_discount_vnd", "BIGINT", "NOT NULL", "Số tiền giảm tầng 3 (Voucher cửa hàng)"),
            ("platform_voucher_discount_vnd", "BIGINT", "NOT NULL", "Số tiền giảm tầng 4 (Voucher nền tảng)"),
            ("freeship_discount_vnd / coins_discount_vnd", "BIGINT", "NOT NULL", "Số tiền giảm tầng 5 (Miễn phí vận chuyển) và tầng 6 (Xu thưởng)"),
            ("shipping_fee_vnd / total_vnd", "BIGINT", "NOT NULL", "Phí vận chuyển và tổng tiền phải thu cuối cùng của đơn hàng"),
        ],
    )

    add_db_schema_table(
        doc, "3.13", "order_db", "return_requests", "Yêu cầu đổi trả hàng và bằng chứng phục vụ hoàn tiền/khiếu nại",
        [
            ("id", "TEXT", "NOT NULL", "PRIMARY KEY – Định danh yêu cầu đổi trả"),
            ("order_id", "TEXT", "NOT NULL", "FK REFERENCES orders(id) ON DELETE CASCADE – Đơn hàng yêu cầu đổi trả"),
            ("buyer_id", "TEXT", "NOT NULL", "Người mua gửi yêu cầu"),
            ("reason", "TEXT", "NOT NULL", "Lý do đổi trả (hỏng hóc, sai mẫu, thiếu hàng...)"),
            ("evidence_urls_json", "JSONB", "NOT NULL", "DEFAULT '[]' – Danh sách URL ảnh/video bằng chứng lưu trên SeaweedFS"),
            ("status", "TEXT", "NOT NULL", "DEFAULT 'PENDING' – PENDING | APPROVED | REJECTED | DISPUTED | REFUNDED"),
            ("created_at / updated_at", "TIMESTAMPTZ", "NOT NULL", "Dấu thời gian theo dõi hạn xử lý và đóng băng ký quỹ 72 giờ"),
        ],
    )

    add_db_schema_table(
        doc, "3.14", "payment_db", "payments", "Giao dịch thanh toán do dịch vụ Rust quản lý",
        [
            ("id", "UUID", "NOT NULL", "PRIMARY KEY DEFAULT gen_random_uuid()"),
            ("order_group_id / order_id", "TEXT", "NOT NULL", "Tham chiếu nhóm checkout và đơn hàng tương ứng"),
            ("user_id", "TEXT", "NOT NULL", "Người mua thực hiện thanh toán"),
            ("method / provider", "TEXT", "NOT NULL", "CHECK method IN ('COD','VIETQR','ZALOPAY'); tên cổng xử lý"),
            ("amount_vnd", "BIGINT", "NOT NULL", "CHECK (amount_vnd > 0) – Số tiền nguyên VND (ánh xạ i64 trong Rust)"),
            ("status", "TEXT", "NOT NULL", "CHECK IN ('pending','succeeded','failed','expired','cancelled','superseded','refunded')"),
            ("provider_tx_id", "TEXT", "NULL", "UNIQUE – Mã giao dịch từ cổng thanh toán bảo vệ chống ghi trùng"),
            ("provider_order_code", "TEXT", "NOT NULL", "UNIQUE – Mã tham chiếu sinh bởi NexusMart gửi sang cổng thanh toán"),
            ("idempotency_key", "TEXT", "NULL", "UNIQUE – Khóa chống tạo trùng phiên thanh toán"),
            ("expires_at / paid_at", "TIMESTAMPTZ", "NULL", "Mốc hết hạn QR và thời điểm xác nhận thanh toán thành công"),
        ],
    )

    add_db_schema_table(
        doc, "3.15", "payment_db", "ledger_entries", "Bút toán sổ cái ghi kép bất biến (tổng Nợ luôn bằng tổng Có)",
        [
            ("id", "UUID", "NOT NULL", "PRIMARY KEY DEFAULT gen_random_uuid()"),
            ("transaction_id", "UUID", "NOT NULL", "FK REFERENCES ledger_transactions(id) ON DELETE RESTRICT – Gom nhóm cặp Nợ/Có"),
            ("account_id", "TEXT", "NOT NULL", "FK REFERENCES ledger_accounts(id) ON DELETE RESTRICT – Tài khoản kế toán"),
            ("debit_vnd", "BIGINT", "NOT NULL", "DEFAULT 0 CHECK (debit_vnd >= 0) – Số tiền ghi Nợ (VND)"),
            ("credit_vnd", "BIGINT", "NOT NULL", "DEFAULT 0 CHECK (credit_vnd >= 0) – Số tiền ghi Có (VND)"),
            ("chk_ledger_entry_single_sided", "CONSTRAINT", "CHECK", "(debit_vnd > 0 AND credit_vnd = 0) OR (credit_vnd > 0 AND debit_vnd = 0) – Mỗi dòng chỉ 1 vế; ứng dụng kiểm tra SUM(debit)==SUM(credit) trong transaction"),
            ("created_at", "TIMESTAMPTZ", "NOT NULL", "DEFAULT NOW() – Bút toán bất biến, điều chỉnh bằng bút toán đảo"),
        ],
    )

    add_db_schema_table(
        doc, "3.16", "payment_db", "webhook_events", "Nhật ký tiếp nhận Webhook cổng thanh toán và khử trùng lặp",
        [
            ("id", "UUID", "NOT NULL", "PRIMARY KEY DEFAULT gen_random_uuid()"),
            ("provider", "TEXT", "NOT NULL", "Tên nguồn webhook (vietqr, zalopay, payos, sepay)"),
            ("provider_tx_id", "TEXT", "NOT NULL", "UNIQUE – Bảo đảm webhook gửi lặp 10 lần chỉ hạch toán đúng 01 lần"),
            ("payment_id", "UUID", "NULL", "FK REFERENCES payments(id) – Giao dịch khớp tương ứng"),
            ("amount_vnd", "BIGINT", "NOT NULL", "Số tiền cổng báo về để đối chiếu phát hiện lệch khớp"),
            ("status", "TEXT", "NOT NULL", "CHECK IN ('processed','mismatched','late_refund_queued','ignored')"),
            ("signature_verified", "BOOLEAN", "NOT NULL", "Kết quả xác minh chữ ký HMAC-SHA256 hằng thời gian"),
            ("raw_payload", "JSONB", "NOT NULL", "Bản lưu nguyên văn payload phục vụ đối soát và kiểm toán"),
        ],
    )

    add_db_schema_table(
        doc, "3.17", "promotion_db", "vouchers & flash_sale_items", "Cấu hình mã giảm giá đa cấp và suất Flash Sale giới hạn",
        [
            ("vouchers.id / code", "TEXT", "NOT NULL", "PRIMARY KEY (id), UNIQUE (code) – Mã giảm giá người mua nhập/lưu"),
            ("vouchers.scope / shop_id", "TEXT", "NOT NULL", "CHECK scope IN ('PLATFORM','SHOP','FREESHIP'); gắn shop_id nếu voucher shop"),
            ("vouchers.discount_type / value", "TEXT / BIGINT", "NOT NULL", "FIXED (value_vnd) hoặc PERCENT (discount_percent <= 100, max_discount_vnd)"),
            ("vouchers.quota / used_count", "INTEGER", "NOT NULL", "CHECK (quota > 0, used_count >= 0), kèm per_user_limit và ngân sách budget_vnd"),
            ("flash_sale_items.id / flash_sale_id", "TEXT", "NOT NULL", "PRIMARY KEY và FK REFERENCES flash_sales(id) ON DELETE CASCADE"),
            ("flash_sale_items.sku_id / flash_price_vnd", "TEXT / BIGINT", "NOT NULL", "SKU tham gia khung giờ và giá Flash Sale nguyên VND (> 0)"),
            ("flash_sale_items.total_slots / remaining_slots", "INTEGER", "NOT NULL", "Tổng suất và suất còn lại (đồng bộ cùng khóa nguyên tử Redis Lua)"),
            ("flash_sale_items.status", "TEXT", "NOT NULL", "CHECK IN ('PENDING','APPROVED','REJECTED') – Kiểm duyệt trước giờ mở bán"),
        ],
    )

    add_db_schema_table(
        doc, "3.18", "shipping_db", "shipments", "Vận đơn giao hàng, cước phí và định danh địa giới 34 tỉnh 2 cấp",
        [
            ("id", "UUID", "NOT NULL", "PRIMARY KEY – Định danh vận đơn nội bộ"),
            ("order_id", "TEXT", "NOT NULL", "UNIQUE – Liên kết 1–1 với đơn hàng (vận đơn giao chiều đi)"),
            ("shop_id", "TEXT", "NOT NULL", "Cửa hàng gửi hàng"),
            ("carrier_code / service_code", "TEXT", "NOT NULL", "Mã hãng vận chuyển (ghn, ghtk, mock) và gói dịch vụ"),
            ("tracking_code", "TEXT", "NOT NULL", "UNIQUE – Mã vận đơn tra cứu hành trình và nhận Webhook hãng"),
            ("label_url", "TEXT", "NOT NULL", "Đường dẫn in nhãn vận đơn PDF"),
            ("status", "TEXT", "NOT NULL", "Trạng thái giao nhận (CREATED, PICKED_UP, IN_TRANSIT, DELIVERED, RETURNED...)"),
            ("fee_vnd / cod_amount_vnd", "BIGINT", "NOT NULL", "Phí vận chuyển thực tế và số tiền thu hộ COD (VND)"),
            ("from_province_code / to_province_code", "TEXT", "NOT NULL", "Mã tỉnh/thành phố (34 tỉnh) và mã phường/xã (from_ward_code / to_ward_code)"),
        ],
    )

    add_db_schema_table(
        doc, "3.19", "chat_db / assistant_db / dùng chung", "chat_messages, assistant_handoff_tickets & outbox_events", "Ba bảng đặc thù cho Chat, chuyển tiếp CSKH và truyền sự kiện Outbox",
        [
            ("chat_messages.seq", "BIGSERIAL", "NOT NULL", "PRIMARY KEY – Số thứ tự tăng đơn điệu đảm bảo đồng bộ cursor before/after"),
            ("chat_messages.conversation_id / client_msg_id", "UUID / TEXT", "NOT NULL", "FK chat_conversations + mã chống gửi trùng từ client"),
            ("chat_messages.sender_id / kind / body", "TEXT", "NOT NULL", "Người gửi, loại tin (text/image/order_card) và nội dung"),
            ("handoff_tickets.id / user_id / shop_id", "TEXT", "NOT NULL", "PRIMARY KEY phiếu chuyển tiếp CSKH từ Trợ lý AI (UC-AI12)"),
            ("handoff_tickets.reason / summary / status", "TEXT", "NOT NULL", "Lý do, tóm tắt ngữ cảnh AI và trạng thái xử lý (open/in_progress/resolved)"),
            ("outbox_events.id / event_type", "TEXT", "NOT NULL", "PRIMARY KEY (cũng là Nats-Msg-Id) và tên subject sự kiện (vd: order.created)"),
            ("outbox_events.trace_id / traceparent", "TEXT", "NOT NULL", "Mang ngữ cảnh OpenTelemetry xuyên qua hàng đợi bất đồng bộ"),
            ("outbox_events.payload_json / published_at / attempts", "JSONB / TIMESTAMPTZ / INT", "NULL (published_at)", "Dữ liệu sự kiện, mốc đã đẩy lên NATS thành công và số lần thử lại"),
        ],
    )

    # ------------------------------------------------------------------
    # 3.4 Thiết kế API và cơ chế giao tiếp giữa các dịch vụ
    # ------------------------------------------------------------------
    add_h2(doc, "3.4. Thiết kế API và cơ chế giao tiếp giữa các dịch vụ")
    add_para(
        doc,
        "Giao tiếp trong NexusMart được phân tách thành 03 tầng hợp đồng rõ ràng nhằm cân bằng giữa trải nghiệm "
        "Web thân thiện, bảo mật biên và hiệu năng nội bộ:",
    )
    add_bullet(
        doc,
        "Trình duyệt không gọi trực tiếp API Gateway bằng token lưu trong localStorage (vốn dễ bị đánh cắp khi "
        "có lỗ hổng XSS) mà gọi qua 254 tuyến BFF /api/* của Next.js. Lớp BFF đọc cookie HttpOnly theo Host, "
        "tự động đính kèm Authorization: Bearer <JWT>, khóa cứng tham số shop_id của storefront đang mở, kiểm "
        "tra CSRF Origin và chuyển tiếp sang API Gateway qua mạng Docker/K8s nội bộ.",
        bold_prefix="Tầng 1 – Web BFF REST/SSE (254 route /api/*): ",
    )
    add_bullet(
        doc,
        "API Gateway (:28080) là cửa ngõ duy nhất phơi bày API chuẩn hóa (/v1/*) cho BFF và bộ kiểm thử E2E; "
        "Gateway xác minh chữ ký Ed25519 JWT, kiểm tra quyền RBAC ở biên, áp giới hạn tốc độ theo IP/User trên "
        "Redis (mặc định 180 req/phút/user) và dịch yêu cầu REST sang lời gọi gRPC tới 11 microservice. Các hợp "
        "đồng gRPC được khai báo trong 11 tệp .proto với tổng cộng 245 thủ tục RPC (chi tiết tại Bảng 3.20 và "
        "Phụ lục B), đồng thời mọi cuộc gọi gRPC nội bộ đều yêu cầu token xác thực dịch vụ (service JWT) để "
        "chặn cuộc gọi ẩn danh trong cụm.",
        bold_prefix="Tầng 2 – API Gateway & Hợp đồng gRPC nội bộ (11 .proto / 245 RPC): ",
    )
    add_bullet(
        doc,
        "Các cập nhật không cần chặn phản hồi tức thời (đồng bộ chỉ mục tìm kiếm, gửi email OTP, thông báo chat "
        "offline, hạch toán sau Webhook, hoàn xu/đơn hàng) chạy bất đồng bộ qua stream NEXUSMART của NATS "
        "JetStream gồm 08 nhóm subject chuẩn: product.>, order.>, payment.>, shipment.>, user.>, promotion.>, "
        "assistant.> và chat.> (vừa bổ sung cho UC-B14), cùng stream NEXUSMART_DLQ lưu các thông điệp lỗi bền vững.",
        bold_prefix="Tầng 3 – Giao tiếp hướng sự kiện NATS JetStream (8 subjects + DLQ): ",
    )

    add_styled_table(
        doc,
        headers=["Tệp hợp đồng Protobuf (.proto)", "Số RPC", "Nhóm thủ tục đại diện"],
        rows=[
            ["user/v1/user.proto", "74", "Register, VerifyOTP, Login, RefreshToken, ListSessions, RevokeOtherSessions, RequestEmailChange, Sites/Templates/Domains, RBAC, AuditLogs"],
            ["product/v1/product.proto", "40", "CreateCategory, SetCategoryFeeSchedule, CreateProduct, ReserveStock, ReleaseStock, ConfirmStock, ImportProductsCSV, Reviews, BannedKeywords"],
            ["order/v1/order.proto", "30", "CreateCheckout, GetOrder, ListOrders, CancelOrder, SellerConfirmOrder, CreateReturnRequest, DecideReturn, Complaints, ShopCustomerNotes"],
            ["payment/v1/payment.proto", "26", "CreatePayment, GetPayment, CreateRefund, GetLedgerSummary, GetSellerBalance, CreateSellerPayout, DecidePayout, Reconciliation"],
            ["promotion/v1/promotion.proto", "24", "CreateVoucher, SaveVoucher, ReservePromotion, ReleasePromotion, CreateFlashSale, ApproveFlashSaleItem, ShopDiscountPrograms, Coins"],
            ["shipping/v1/shipping.proto", "14", "ListProvinces, ListWards, MapLegacyAddress, CalculateFee, CreateShipment, CancelShipment, CreateReturnShipment, CarrierConfigs"],
            ["chat/v1/chat.proto", "10", "CreateOrGetConversation, ListConversations, ListMessages, SendMessage, MarkRead, IssueWsTicket, AutoReplySettings"],
            ["assistant/v1/assistant.proto", "9", "Handoff, ListHandoffTickets, UpdateHandoffTicket, SellerReport, DescribeProduct, SuggestReply, GetReviewSummary"],
            ["search/v1/search.proto", "8", "SearchProducts, HybridSearch, Suggest, SimilarProducts, ListSearchHistory, TriggerReindex"],
            ["cart/v1/cart.proto", "6", "GetCart, AddItem, UpdateItemQty, RemoveItem, ClearItems, SetItemsSelected"],
            ["notification/v1/notification.proto", "4", "ListNotifications, MarkRead, GetPreferences, UpdatePreferences"],
            ["Tổng cộng: 11 tệp .proto", "245", "Kèm chuẩn ánh xạ lỗi gRPC ↔ HTTP (InvalidArgument→400, Unauthenticated→401, PermissionDenied→403, NotFound→404, AlreadyExists/Aborted→409, Unavailable→503)."],
        ],
        col_widths=[4.6, 1.6, 9.8],
        table_num="3.20",
        caption="Tổng hợp 11 hợp đồng Protobuf gRPC nội bộ (245 thủ tục RPC)",
        font_size=9.5,
        align_cols=["L", "C", "L"],
    )

    add_code_block(
        doc,
        '{\n'
        '  "error": {\n'
        '    "code": "INSUFFICIENT_STOCK",\n'
        '    "message": "Sản phẩm đã hết tồn kho khả dụng cho biến thể đã chọn.",\n'
        '    "request_id": "req_01J9X7K2M4N8P",\n'
        '    "trace_id": "4bf92f3577b34da6a3ce929d0e0e4736",\n'
        '    "details": { "sku_id": "sku_ao_len_m_den", "available": 0 }\n'
        '  }\n'
        '}',
        caption="Mẫu cấu trúc phản hồi lỗi thống nhất (JSON Error Envelope) có gắn trace_id tại API Gateway",
    )

    # ------------------------------------------------------------------
    # 3.5 Thiết kế các luồng nghiệp vụ/kỹ thuật trọng yếu
    # ------------------------------------------------------------------
    add_h2(doc, "3.5. Thiết kế các luồng nghiệp vụ/kỹ thuật trọng yếu")

    # 3.5.1
    add_h3(doc, "3.5.1. Checkout, điều phối Saga, xử lý bù trừ và Máy trạng thái đơn hàng")
    add_para(
        doc,
        "Vì dữ liệu tồn kho (product_db), khuyến mãi/xu (promotion_db), đơn hàng (order_db), cước vận chuyển "
        "(shipping_db) và thanh toán (payment_db) nằm trên 05 cơ sở dữ liệu tách biệt, giao dịch phân tán hai "
        "pha (2PC) sẽ tạo điểm nghẽn khóa và giảm tính sẵn sàng. NexusMart áp dụng mẫu Orchestration Saga do "
        "dịch vụ order làm điều phối viên trung tâm: mỗi bước tiến đều gắn một hành động bù trừ tương ứng (Bảng "
        "3.21), kết hợp khóa Idempotency-Key ở bảng checkout_groups để người dùng nhấn đặt hàng nhiều lần khi "
        "mạng chậm vẫn chỉ nhận lại đúng 01 bản chụp kết quả duy nhất.",
    )
    add_styled_table(
        doc,
        headers=["Thứ tự", "Bước tiến Saga (Forward Action)", "Dịch vụ đích", "Hành động bù trừ khi bước sau lỗi (Compensation)"],
        rows=[
            ["1", "Kiểm tra & ghi nhận (buyer_id, idempotency_key)", "order_db", "Đánh dấu checkout_groups='FAILED', không tạo đơn mới."],
            ["2", "Tính phí vận chuyển theo trọng lượng & địa chỉ 34 tỉnh", "shipping (gRPC)", "Chỉ đọc (idempotent), không cần bù trừ trạng thái."],
            ["3", "Giữ tồn kho SKU bằng Optimistic Locking (ReserveStock)", "product (gRPC)", "Gọi product.ReleaseStock theo reservation_group_id (tạo stock_release_tombstones chống giải phóng trùng)."],
            ["4", "Giữ suất Flash Sale, lượt voucher & xu thưởng (Lua Redis)", "promotion (gRPC)", "Gọi promotion.ReleasePromotion hoàn trả suất Flash Sale, voucher và xu."],
            ["5", "Lưu orders, order_items và outbox_events (order.created)", "order_db (ACID)", "Cập nhật orders='CANCELLED' và ghi lý do hệ thống nếu bước thanh toán thất bại."],
            ["6", "Tạo phiên thanh toán COD / VietQR / ZaloPay (CreatePayment)", "payment (Rust gRPC)", "Gọi payment.CancelPayment nếu hủy đơn trước khi tiền về; Expiry Worker quét đơn quá hạn 15 phút."],
        ],
        col_widths=[1.4, 5.2, 2.8, 6.6],
        table_num="3.21",
        caption="Ma trận các bước tiến và hành động bù trừ của Checkout Saga",
        font_size=10.0,
        align_cols=["C", "L", "C", "L"],
    )
    add_para(
        doc,
        "Vòng đời đơn hàng sau khi tạo được kiểm soát nghiêm ngặt bằng máy trạng thái hữu hạn (Hình 3.4): chỉ "
        "những chuyển đổi hợp lệ theo đúng vai trò mới được chấp nhận trong transaction cập nhật bảng orders và "
        "ghi vết đồng thời vào order_timeline_events. Các đơn chờ thanh toán trực tuyến quá 15 phút được nền "
        "tảng tự động chuyển CANCELLED và giải phóng tồn kho + khuyến mãi; các đơn DELIVERED không có tranh chấp "
        "tự động hoàn tất để bắt đầu đồng hồ ký quỹ 72 giờ.",
    )
    add_diagram(
        doc,
        fig_key="fig_3_4_order_statemachine",
        fig_num="3.4",
        caption="Máy trạng thái vòng đời đơn hàng và quy trình đổi trả/hoàn tiền trên dịch vụ order",
        width_cm=15.6,
    )

    # 3.5.2
    add_h3(doc, "3.5.2. Tồn kho, biến thể SKU và Flash Sale nguyên tử")
    add_para(
        doc,
        "Bài toán tranh chấp ghi đồng thời lên tồn kho được giải quyết ở hai tầng tách biệt: (1) Ở tầng PostgreSQL "
        "của dịch vụ product, mỗi biến thể SKU có cột version cùng ràng buộc CHECK (reserved_stock <= stock) và "
        "tách bạch cột flash_sale_reserved_stock khỏi tồn kho bán thường, đảm bảo đơn đặt thường không bao giờ "
        "chiếm dụng suất đã duyệt cho Flash Sale; mọi lệnh trừ tồn dùng Optimistic Locking (WHERE id = $1 AND "
        "version = $2 AND stock - reserved_stock >= $3) và trả lỗi xung đột sạch nếu có tranh chấp. (2) Ở tầng "
        "Flash Sale chịu tải đột biến hàng nghìn yêu cầu cùng giây, dịch vụ promotion thực thi trực tiếp Lua "
        "script chạy đơn luồng nguyên tử trên Redis (đoạn mã dưới đây), kiểm tra đồng thời hạn mức mỗi người "
        "dùng (per_user_limit) và số suất còn lại trước khi giảm khoá, loại trừ hoàn toàn điều kiện đua (race "
        "condition) và đạt oversell = 0 trong kiểm thử 1.000 yêu cầu đồng thời cho 100 suất.",
    )
    add_code_block(
        doc,
        "-- Lua script nguyên tử giữ suất Flash Sale trên Redis (services/promotion)\n"
        "-- KEYS[1]: fs:rem:{item_id}   KEYS[2]: fs:user:{item_id}:{user_id}\n"
        "-- ARGV[1]: quantity          ARGV[2]: per_user_limit      ARGV[3]: ttl_seconds\n"
        "local qty = tonumber(ARGV[1])\n"
        "local limit = tonumber(ARGV[2])\n"
        "local rem = tonumber(redis.call('GET', KEYS[1]) or '-1')\n"
        "if rem < qty then return -1 end                     -- Hết suất Flash Sale\n"
        "local used = tonumber(redis.call('GET', KEYS[2]) or '0')\n"
        "if used + qty > limit then return -2 end            -- Vượt giới hạn mỗi người\n"
        "redis.call('DECRBY', KEYS[1], qty)\n"
        "redis.call('INCRBY', KEYS[2], qty)\n"
        "redis.call('EXPIRE', KEYS[2], tonumber(ARGV[3]))\n"
        "return rem - qty                                    -- Trả về số suất còn lại",
        caption="Thuật toán Lua script nguyên tử trên Redis bảo đảm oversell = 0 khi săn Flash Sale",
    )

    # 3.5.3
    add_h3(doc, "3.5.3. Thanh toán, Webhook an toàn và Sổ cái giao dịch ghi kép (Rust)")
    add_para(
        doc,
        "Dịch vụ payment được viết bằng Rust nhằm tận dụng hệ thống kiểu chặt (mọi số tiền dùng kiểu nguyên i64 "
        "đơn vị VND, tuyệt đối không dùng số thực dấu phẩy động f64 gây sai số làm tròn). Cơ chế phòng thủ "
        "Webhook gồm 04 lớp: (1) Xác minh chữ ký HMAC-SHA256 bằng phép so sánh hằng thời gian chống tấn công "
        "định thời; (2) Kiểm tra cửa sổ dấu thời gian <= 300 giây chống phát lại (replay attack); (3) Ràng buộc "
        "UNIQUE(provider_tx_id) trên bảng webhook_events đảm bảo gửi lặp 10 lần vẫn chỉ hạch toán đúng 01 lần; "
        "và (4) Hàm Config::validate() thất bại sớm (fail-fast) khi khởi động ở APP_ENV=production nếu thiếu "
        "khóa thật hoặc còn chứa giá trị placeholder mock (ZALOPAY_KEY1/KEY2, PAYMENT_WEBHOOK_SECRET, PAYOS/SEPAY).",
    )
    add_para(
        doc,
        "Mọi biến động dòng tiền được hạch toán vào sổ cái ghi kép (ledger_transactions và ledger_entries) thỏa "
        "mãn bất biến SUM(debit_vnd) == SUM(credit_vnd). Bảng 3.22 minh họa chuỗi định khoản thực tế cho một đơn "
        "hàng 1.000.000 VND có phí sàn 5% (50.000 VND) xuyên suốt 03 giai đoạn từ lúc thanh toán đến khi giải ngân.",
    )
    add_styled_table(
        doc,
        headers=["Giai đoạn sự kiện", "Tài khoản kế toán (ledger_accounts)", "Ghi Nợ (Debit VND)", "Ghi Có (Credit VND)", "Ý nghĩa kế toán"],
        rows=[
            ["1. Tiền về qua\nWebhook VietQR", "ASSET:GATEWAY_CLEARING\nLIAB:ORDER_HOLDING", "1.000.000\n0", "0\n1.000.000", "Ghi nhận tiền đã về cổng và nghĩa vụ giữ hộ cho đơn hàng."],
            ["2. Đơn COMPLETED\n(bắt đầu ký quỹ 72h)", "LIAB:ORDER_HOLDING\nREV:PLATFORM_FEE\nLIAB:SELLER_ESCROW:{shop}", "1.000.000\n0\n0", "0\n50.000\n950.000", "Khấu trừ phí sàn 5% (50k), đưa 950k vào tài khoản ký quỹ 72 giờ của shop."],
            ["3. Hết 72h & Duyệt\nchi trả người bán", "LIAB:SELLER_ESCROW:{shop}\nLIAB:SELLER_AVAILABLE:{shop}\nLIAB:SELLER_AVAILABLE:{shop}\nASSET:BANK_DISBURSEMENT", "950.000\n0\n950.000\n0", "0\n950.000\n0\n950.000", "Giải ngân sang số dư khả dụng và hạch toán chi trả khi kế toán duyệt payout."],
        ],
        col_widths=[2.6, 5.2, 2.2, 2.2, 3.8],
        table_num="3.22",
        caption="Ví dụ định khoản sổ cái ghi kép VND (Rust) qua 03 giai đoạn vòng đời dòng tiền",
        font_size=9.0,
        align_cols=["L", "L", "R", "R", "L"],
    )

    # 3.5.4
    add_h3(doc, "3.5.4. Transactional Outbox, Idempotency và xử lý message lỗi (DLQ)")
    add_para(
        doc,
        "Để giải quyết bài toán ghi kép không nguyên tử giữa PostgreSQL và NATS (tránh tình huống DB đã commit "
        "nhưng mất điện trước khi phát sự kiện lên hàng đợi, hoặc ngược lại), 06 dịch vụ phát sinh sự kiện "
        "(user, product, order, payment, shipping, chat) đều cài đặt mẫu Transactional Outbox kết hợp Idempotent "
        "Consumer và Dead-Letter Queue như Hình 3.5:",
    )
    add_bullet(doc, "Dữ liệu nghiệp vụ và bản ghi outbox_events (mang kèm trace_id và W3C traceparent) được chèn trong cùng 01 transaction ACID của PostgreSQL.", bold_prefix="Ghi nguyên tử: ")
    add_bullet(doc, "Outbox Relay quét các dòng chưa xuất bản bằng câu lệnh SELECT ... FOR UPDATE SKIP LOCKED (an toàn khi chạy nhiều bản sao pod), phát lên stream NEXUSMART của NATS JetStream kèm header Nats-Msg-Id = event.id để NATS tự khử trùng lặp trong cửa sổ 2 phút. Bên cạnh đó, NATSPublisher được gia cố khả năng tự khởi tạo lại stream NEXUSMART nếu phát hiện stream chưa tồn tại và kiểm tra trạng thái NATS trong endpoint /readyz.", bold_prefix="Phát tin tin cậy & tự phục hồi stream: ")
    add_bullet(doc, "Phía tiêu thụ (search, notification, order, promotion, payment, assistant) thực hiện kiểm tra bảng processed_events theo event_id trong cùng transaction xử lý để bảo đảm at-least-once delivery không gây trùng lặp nghiệp vụ. Khi gặp lỗi quá số lần thử lại theo chiến lược exponential backoff, thông điệp được chuyển sang stream NEXUSMART_DLQ (và lưu vào bảng dead_letter_events); riêng tại dịch vụ notification, bộ lọc che PII/OTP sẽ xóa mã OTP và thông tin nhạy cảm trước khi ghi vào DLQ.", bold_prefix="Tiêu thụ Idempotent & DLQ an toàn: ")
    add_diagram(
        doc,
        fig_key="fig_3_6_outbox_dlq",
        fig_num="3.5",
        caption="Kiến trúc Transactional Outbox, NATS JetStream, Idempotent Consumer và Dead-Letter Queue",
        width_cm=15.6,
    )

    # ------------------------------------------------------------------
    # 3.6 Thiết kế đa cửa hàng, storefront và cô lập dữ liệu
    # ------------------------------------------------------------------
    add_h2(doc, "3.6. Thiết kế đa cửa hàng, storefront và cô lập dữ liệu")
    add_para(
        doc,
        "Cốt lõi khác biệt của NexusMart là cơ chế đa đối tượng thuê theo tên miền (Host-Isolated Multi-Tenant "
        "Storefront) minh họa tại Hình 3.6. Khi một yêu cầu HTTP đi vào Next.js (web/src/middleware.ts), hệ "
        "thống trích xuất chuẩn hóa header Host và phân loại làm 02 nhánh: nếu là host nền tảng chính "
        "(nexusmart.localhost), cho phép truy cập cổng giới thiệu, danh bạ cửa hàng, /seller/* và /admin/*; "
        "ngược lại, nếu là tên miền phụ (*.nexusmart.localhost) hoặc tên miền riêng đã xác thực (bảng domains), "
        "middleware phân giải thành shop_id duy nhất, ánh xạ định tuyến nội bộ sang phân vùng storefront và chặn "
        "trả về 404 đối với mọi đường dẫn /api/seller/* hay /api/admin/*.",
    )
    add_diagram(
        doc,
        fig_key="fig_3_5_multitenant_host",
        fig_num="3.6",
        caption="Cơ chế phân giải HTTP Host, cô lập phiên/dữ liệu đa cửa hàng và xuất bản Site Studio JSON v2",
        width_cm=15.6,
    )
    add_para(
        doc,
        "Về định dạng mẫu giao diện, nhóm đã lập hồ sơ đánh giá 03 phương án (Declarative Theme JSON v2, Liquid "
        "DSL và MDX) tại ADR-0001 và thống nhất chọn Declarative Theme JSON v2 nhờ 04 ưu điểm: thuần dữ liệu "
        "(không mở rộng bề mặt tấn công thực thi mã), đồng bộ 2 chiều hoàn hảo giữa trình sửa trực quan và trình "
        "sửa mã JSON, tương thích ngược toàn bộ site v1 và cho phép kiểm định bảo mật chặt ở server trước khi "
        "lưu (kích thước <= 128 KiB, độ sâu JSON <= 8, cấm trùng khóa, chặn XSS/SVG/SSRF nội bộ, kiểm tra độ "
        "tương phản WCAG AA >= 4,5:1). Hệ thống cung cấp sẵn 08 mẫu giao diện phủ đủ 05 trang cốt lõi của mỗi "
        "storefront (Trang chủ, Danh sách sản phẩm/Tìm kiếm, Chi tiết sản phẩm, Bộ sưu tập, Trang nội dung) với "
        "05 bộ phông chữ Google Fonts chuẩn hóa (Bảng 3.23).",
    )
    add_styled_table(
        doc,
        headers=["STT", "Mã mẫu (Template ID)", "Tông nền", "Ngành hàng định hướng & Đặc trưng bố cục"],
        rows=[
            ["1", "editorial-craft", "Sáng", "Thủ công mỹ nghệ, thời trang thiết kế – bố cục tạp chí, hình ảnh lớn giàu cảm xúc."],
            ["2", "minimal-studio", "Sáng", "Nội thất, gốm sứ, đồ decor – tối giản nhiều khoảng trắng, nhấn mạnh lưới sản phẩm."],
            ["3", "modern-tech", "Sáng", "Điện tử, phụ kiện công nghệ – bố cục lưới kỹ thuật rõ ràng, khối thông số nổi bật."],
            ["4", "fresh-market", "Sáng", "Thực phẩm sạch, nông sản, đặc sản – thẻ danh mục trực quan, nhấn mạnh nút thêm nhanh."],
            ["5", "beauty-botanical", "Sáng", "Mỹ phẩm, chăm sóc sắc đẹp – bảng màu pastel ấm, khối đánh giá và bộ sưu tập theo nhu cầu."],
            ["6", "classic-boutique", "Sáng", "Thời trang ứng dụng, phụ kiện – thanh điều hướng đa tầng, dải khuyến mãi nổi bật."],
            ["7", "sport-active", "Tối (Dark)", "Đồ thể thao, streetwear – độ tương phản cao, nhịp thị giác mạnh, đạt chuẩn WCAG AA."],
            ["8", "luxury-maison", "Tối (Dark)", "Trang sức, đồng hồ, cao cấp – nền tối sang trọng, điểm nhấn ánh kim và typography cổ điển."],
        ],
        col_widths=[1.1, 3.6, 2.3, 9.0],
        table_num="3.23",
        caption="Danh mục 08 mẫu giao diện chuẩn Declarative Theme JSON v2 trên Site Studio",
        font_size=10.0,
        align_cols=["C", "L", "C", "L"],
    )

    # ------------------------------------------------------------------
    # 3.7 Thiết kế trợ lý AI/RAG và kiểm soát quyền công cụ
    # ------------------------------------------------------------------
    add_h2(doc, "3.7. Thiết kế trợ lý AI/RAG và kiểm soát quyền công cụ")
    add_para(
        doc,
        "Trợ lý AI của NexusMart (services/assistant) được thiết kế theo triết lý \"Hữu ích trong ranh giới an "
        "toàn tuyệt đối\", tập trung giải quyết 03 rủi ro cố hữu của chatbot thương mại điện tử: bịa thông tin "
        "sản phẩm (hallucination), rò rỉ dữ liệu giữa các gian hàng (cross-tenant leakage) và bị lợi dụng thực "
        "thi hành động trái phép (prompt injection / privilege escalation).",
    )
    add_para(
        doc,
        "Ở tầng truy xuất ngữ cảnh (RAG), thay vì nhân bản kho vector riêng, dịch vụ assistant gọi trực tiếp "
        "gRPC HybridSearch và SimilarProducts của dịch vụ search với tham số shop_id khóa cứng từ ngữ cảnh Host. "
        "Dịch vụ search kết hợp danh sách xếp hạng từ tìm kiếm toàn văn tiếng Việt (Meilisearch) và tìm kiếm "
        "ngữ nghĩa vector 256 chiều (pgvector HNSW) thông qua công thức Reciprocal Rank Fusion (RRF) với hằng số "
        "làm mượt k = 60: Score(d) = 1/(60 + rank_meili(d)) + 1/(60 + rank_vec(d)). Toàn bộ câu trả lời tư vấn "
        "chỉ được sinh dựa trên danh mục sản phẩm và chính sách đã truy xuất (grounding) kèm liên kết sản phẩm "
        "thật. Ở tầng thực thi công cụ, dịch vụ tuân thủ nguyên tắc Zero-Ambient-Authority: không sở hữu khóa "
        "đặc quyền riêng mà chuyển tiếp nguyên trạng JWT của người dùng cuối lên API Gateway (Bảng 3.24).",
    )
    add_styled_table(
        doc,
        headers=["Tên công cụ (Tool)", "Đối tượng phép dùng", "Cơ chế ủy quyền & Ràng buộc an toàn"],
        rows=[
            ["search_shop_products", "Khách / Người mua", "Gọi gRPC search kèm khóa cứng shop_id từ Host; không thể tìm sản phẩm cửa hàng khác."],
            ["get_shop_policies", "Khách / Người mua", "Đọc chính sách đổi trả/giao hàng công khai của chính cửa hàng đang mở."],
            ["get_order_status", "Người mua (có JWT)", "Chuyển tiếp JWT của người mua tới Gateway → order; order tự kiểm tra buyer_id và shop_id (chống BOLA)."],
            ["add_to_cart", "Người mua (có JWT)", "Thêm đúng 01 SKU đã xác nhận vào giỏ hàng qua JWT user; TUYỆT ĐỐI không có công cụ tự đặt hàng/thanh toán."],
            ["get_seller_report", "Người bán (có JWT)", "Chỉ kích hoạt tại Kênh Người Bán; chuyển tiếp JWT chủ shop để tổng hợp báo cáo doanh thu chính cửa hàng mình."],
            ["handoff_to_agent", "Người mua", "Tạo phiếu hỗ trợ trong assistant_handoff_tickets kèm bản tóm tắt ngữ cảnh cho /admin/support và bật cờ khóa AI tạm thời."],
        ],
        col_widths=[3.6, 3.1, 9.3],
        table_num="3.24",
        caption="Danh sách 06 công cụ (Tools) của Trợ lý AI và cơ chế kiểm soát quyền bằng JWT người dùng",
        font_size=10.0,
        align_cols=["L", "L", "L"],
    )
    add_para(
        doc,
        "Xuyên suốt luồng xử lý, dữ liệu đi qua hệ thống phòng thủ 04 lớp Guardrail và kiểm soát chi phí: "
        "(1) Lớp lọc đầu vào nhận diện các mẫu Direct Prompt Injection (ghi đè chỉ thị hệ thống, yêu cầu tiết lộ "
        "system prompt, giả mạo vai trò admin); (2) Lớp bao đóng ngữ cảnh tách biệt dữ liệu mô tả/đánh giá sản "
        "phẩm trong khối dữ liệu không tin cậy để vô hiệu hóa Indirect Prompt Injection ẩn trong nội dung người "
        "dùng tạo; (3) Lớp lọc đầu ra kiểm duyệt và che PII/số điện thoại/JWT/khóa nội bộ trước khi đẩy SSE và "
        "trước khi ghi log; và (4) Lớp hạn mức Redis Lua giới hạn 50.000 token/ngày và 500.000 VND/ngày nhằm "
        "chống lạm dụng chi phí mô hình ngôn ngữ.",
    )

    # ------------------------------------------------------------------
    # 3.8 Thiết kế bảo mật, triển khai và giám sát hệ thống
    # ------------------------------------------------------------------
    add_h2(doc, "3.8. Thiết kế bảo mật, triển khai và giám sát hệ thống")
    add_para(
        doc,
        "Thiết kế an toàn và vận hành của NexusMart kết hợp mô hình phòng thủ theo chiều sâu (Defense-in-Depth) "
        "với kiến trúc triển khai sẵn sàng mở rộng trên Kubernetes (Hình 3.7). Toàn bộ 15 Dockerfile của hệ thống "
        "được xây dựng theo mẫu multi-stage gọn nhẹ, chạy bằng định danh người dùng dạng số không có quyền root "
        "(UID 10001 cho Go/Rust và UID 1000 cho Next.js), kết hợp tệp .dockerignore tối ưu ngữ cảnh build (~560 KB). "
        "Trong cụm mạng, chỉ duy nhất 02 điểm vào công khai là Web (:3300) và API Gateway (:28080); toàn bộ 11 "
        "microservice nghiệp vụ, 10 CSDL, Redis, Meilisearch và NATS đều cách ly trong mạng nội bộ.",
    )
    add_diagram(
        doc,
        fig_key="fig_3_7_deployment_k8s",
        fig_num="3.7",
        caption="Sơ đồ triển khai Kubernetes/Helm, phân vùng mạng, cụm dữ liệu và stack Observability/AIOps",
        width_cm=15.6,
    )

    add_styled_table(
        doc,
        headers=["Trụ cột thiết kế", "Biện pháp kỹ thuật cụ thể trong NexusMart"],
        rows=[
            [
                "Xác thực, Phân quyền &\nMật mã hóa",
                "Mật khẩu băm Argon2id; JWT bất đối xứng Ed25519 tách rời bộ khóa (disjoint KIDs) giữa token người dùng cuối (15 phút) và token nội bộ từng service; Refresh Token xoay vòng kèm phát hiện tái sử dụng theo family_id; RBAC 6 vai trò / 56 capabilities; mã hóa AES-256-GCM cho tài khoản ngân hàng và khóa hãng vận chuyển; audit_logs có trigger chặn sửa/xóa.",
            ],
            [
                "Triển khai Kubernetes,\nHelm & CI/CD",
                "Đóng gói 14 Helm Chart (đã vượt qua 28/28 lượt helm lint --strict và kubeconform), cấu hình sẵn HorizontalPodAutoscaler (HPA) cho gateway/order/search và chiến lược RollingUpdate không gián đoạn (maxUnavailable=0). Kịch bản deploy/k8s/scripts/deploy.sh, lệnh make deploy và 03 workflow GitHub Actions (ci.yml, security.yml, deploy.yml chạy chế độ kích hoạt thủ công workflow_dispatch).",
            ],
            [
                "Sao lưu &\nPhục hồi dữ liệu",
                "Công cụ tools/backup/backup.sh sử dụng pg_dump nhất quán MVCC cho toàn bộ 09 CSDL PostgreSQL nghiệp vụ (kèm tùy chọn mã hóa AES-256-CBC và tải lên kho S3/SeaweedFS), đi cùng kịch bản diễn tập phục hồi tự động restore-drill.sh kiểm tra đối chiếu 100% số bảng và số dòng dữ liệu.",
            ],
            [
                "Khả năng quan sát\n(Observability 3 trụ cột)",
                "Toàn bộ dịch vụ Go/Rust tích hợp OpenTelemetry (chuẩn hóa OTEL_EXPORTER_OTLP_INSECURE trên 11/11 Go service) xuất: (1) Metrics RED về Prometheus (16/16 targets) kèm 24 luật SLO gửi Alertmanager → Telegram Relay; (2) JSON log có trace_id đã che PII/JWT/DSN thu gom bởi Promtail → Loki; (3) Distributed Trace về Tempo; hợp nhất trên 04 bảng điều khiển Grafana (:3400).",
            ],
            [
                "Giám sát thông minh\nAIOps Engine (Rust)",
                "Tiêu thụ chỉ ~20,83 MiB RAM; tách bạch 03 tầng: (1) Phát hiện bất thường thống kê thời gian thực bằng Z-score + EWMA trên các chỉ số RED; (2) Gom ngữ cảnh tương quan đa nguồn (Loki + Tempo + lịch sử triển khai), che PII và phân tích nguyên nhân gốc (RCA); (3) Tầng tự khắc phục an toàn khóa danh sách trắng (chỉ restart/scale), giới hạn <= 3 lần/giờ và mặc định dry-run=true.",
            ],
        ],
        col_widths=[3.6, 12.4],
        table_num="3.25",
        caption="Tổng hợp thiết kế bảo mật, triển khai, sao lưu và giám sát thông minh (Observability & AIOps)",
        font_size=10.0,
        align_cols=["L", "L"],
    )

    # ------------------------------------------------------------------
    # 3.9 Thiết kế giao diện các phân hệ chính
    # ------------------------------------------------------------------
    add_h2(doc, "3.9. Thiết kế giao diện các phân hệ chính")
    add_para(
        doc,
        "Giao diện người dùng của NexusMart được xây dựng thống nhất trên thư viện thành phần shadcn/ui và "
        "Tailwind CSS v4 theo kiến trúc biến thiết kế --ui-* (ADR-0011), giúp cùng một tập thành phần cốt lõi "
        "(thẻ sản phẩm, bộ lọc tìm kiếm, ngăn kéo giỏ hàng, khung chat, khung Trợ lý AI) tự động thích ứng mượt "
        "mà giữa 08 mẫu giao diện sáng/tối mà không phải lặp mã nguồn. Toàn bộ 65 trang ứng dụng (page.tsx) được "
        "phân thành 04 phân khu rõ ràng tại Bảng 3.26, bảo đảm tương thích đa thiết bị (Desktop và Mobile).",
    )
    add_styled_table(
        doc,
        headers=["Phân khu giao diện", "Số trang", "Tuyến URL đại diện", "Trọng tâm trải nghiệm người dùng"],
        rows=[
            ["Cổng nền tảng &\nDanh bạ cửa hàng", "8", "/, /about, /help, /shops, /register, /login, /forgot-password, /reset-password", "Giới thiệu nền tảng đa cửa hàng, khám phá 14 cửa hàng trưng bày (4 may mặc + 10 đa ngành) và cổng xác thực đăng nhập/đăng ký."],
            ["Storefront cửa hàng\n(Cô lập theo Host)", "22", "http://<slug>.nexusmart.localhost:3300/\n/products, /products/[slug], /search, /cart, /checkout, /orders, /account, /collections/[slug], /pages/[slug]", "Giao diện thương hiệu riêng theo 8 mẫu JSON v2, tìm kiếm hybrid tức thì, chọn SKU, Checkout 34 tỉnh & VietQR SSE, đổi trả, quản lý phiên/đổi email (/account), Chat WS và Trợ lý AI SSE."],
            ["Kênh Người Bán &\nSite Studio", "24", "/seller, /seller/products, /seller/orders, /seller/site, /seller/promotions, /seller/chat, /seller/finance, /seller/customers", "Bảng điều khiển vận hành cửa hàng: nhập CSV hàng loạt, in nhãn vận đơn PDF, trình sửa trực quan ↔ JSON Site Studio, CRM khách hàng và sổ dư/rút tiền."],
            ["Trang Quản Trị\n(6 vai trò nội bộ)", "11", "/admin, /admin/shops, /admin/moderation, /admin/sites, /admin/flash-sale, /admin/reconciliation, /admin/disputes, /admin/support, /admin/settings, /admin/policies, /admin/audit-log", "Điều hướng động theo capabilities của từng vai trò: duyệt KYC, tạm ngưng 2 người, phân xử khiếu nại, hàng đợi phiếu hỗ trợ CSKH (/admin/support), đối soát và audit log."],
        ],
        col_widths=[3.2, 1.5, 4.7, 6.6],
        table_num="3.26",
        caption="Sơ đồ phân khu thiết kế giao diện 65 trang của ứng dụng Web NexusMart",
        font_size=10.0,
        align_cols=["L", "C", "L", "L"],
    )

    add_para(
        doc,
        "Dưới đây là 04 khung minh họa thiết kế bố cục đại diện cho 04 phân khu giao diện trọng tâm (cấu trúc "
        "bố cục chi tiết của từng màn hình cài đặt hoàn chỉnh được thể hiện tiếp ở Mục 4.2).",
    )
    add_screenshot_placeholder(
        doc,
        fig_num="3.8",
        caption="Thiết kế bố cục Storefront độc lập theo mẫu Declarative Theme JSON v2 (nhánh người mua)",
        route_url="http://bach-dang.nexusmart.localhost:3300/",
        viewport="Desktop 1440×900 & Mobile 390×844",
        capture_notes="Thể hiện thanh điều hướng thương hiệu riêng, Hero Banner, khối bộ sưu tập, lưới sản phẩm SKU và nút nổi Trợ lý AI + Chat.",
    )
    add_screenshot_placeholder(
        doc,
        fig_num="3.9",
        caption="Thiết kế bố cục luồng Checkout đa phương thức (34 tỉnh 2 cấp, 6 tầng giảm giá & VietQR SSE)",
        route_url="http://bach-dang.nexusmart.localhost:3300/checkout",
        viewport="Desktop 1440×900",
        capture_notes="Thể hiện form chọn tỉnh/phường xã 2 cấp, tóm tắt 6 tầng khuyến mãi/xu, chọn COD/VietQR/ZaloPay và hộp mã QR chờ SSE.",
    )
    add_screenshot_placeholder(
        doc,
        fig_num="3.10",
        caption="Thiết kế bố cục Site Studio hai chế độ (Trình sửa trực quan ↔ Trình sửa mã JSON v2 kèm xem trước)",
        route_url="http://nexusmart.localhost:3300/seller/site",
        viewport="Desktop 1440×900",
        capture_notes="Thể hiện bộ chọn 8 mẫu giao diện (sáng/tối), bảng tùy biến màu sắc kiểm WCAG, trình sửa JSON báo lỗi Dòng/Cột và nút Xuất bản.",
    )
    add_screenshot_placeholder(
        doc,
        fig_num="3.11",
        caption="Thiết kế bố cục Trang Quản Trị phân quyền theo vai trò và Nhật ký kiểm toán",
        route_url="http://nexusmart.localhost:3300/admin",
        viewport="Desktop 1440×900",
        capture_notes="Thể hiện thanh bên RBAC theo vai trò, thẻ thống kê toàn nền tảng, bảng duyệt KYC/đối soát và bộ lọc Audit Log.",
    )

    add_callout(
        doc,
        "Tóm lược Chương III",
        [
            "Chương III đã trình bày trọn vẹn bản thiết kế kỹ thuật của NexusMart: tập công nghệ đồng nhất Go/Rust/Next.js, "
            "kiến trúc 13 dịch vụ backend, mô hình dữ liệu 10 CSDL cô lập kèm 16 bảng từ điển cốt lõi, 11 hợp đồng Protobuf "
            "(245 RPC), 04 cơ chế kỹ thuật lõi (Checkout Saga, Flash Sale Lua, Sổ cái ghi kép Rust, Outbox/DLQ), cơ chế cô "
            "lập đa cửa hàng theo Host, Trợ lý AI/RAG có Guardrail và kiến trúc triển khai K8s/Observability/AIOps. Chương IV "
            "sẽ trình bày kết quả cài đặt thực tế và toàn bộ bằng chứng kiểm thử định lượng.",
        ],
    )
