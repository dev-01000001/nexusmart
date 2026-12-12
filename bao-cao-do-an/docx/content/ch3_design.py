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
    add_screenshot,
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
        "Bảng 3.1 liệt kê các công nghệ, phiên bản và công cụ dùng trực tiếp trong NexusMart cùng lý do chọn. "
        "Các quyết định lớn được ghi trong hồ sơ ADR ở thư mục docs/adr/.",
    )
    add_styled_table(
        doc,
        headers=["Nhóm tầng", "Công nghệ & Phiên bản", "Vai trò trong NexusMart & Lý do lựa chọn"],
        rows=[
            [
                "Frontend &\nLớp BFF",
                "Next.js 15.5.29 (App Router), React 19, TypeScript, Tailwind CSS v4, shadcn/ui",
                "Một ứng dụng web gồm 65 trang và 254 BFF route (/api/*): render phía server cho SEO của storefront, phân giải Host trong middleware.ts, giữ cookie phiên HttpOnly phía server, dùng chung bộ biến giao diện --ui-* (ADR-0011).",
            ],
            [
                "Backend\nMicroservices",
                "Go 1.22 (Gateway + 10 dịch vụ nghiệp vụ)",
                "Biên dịch ra binary tĩnh, goroutine nhẹ cho tải đồng thời (chat, Checkout, tìm kiếm), có sẵn thư viện gRPC, PostgreSQL (pgxpool) và OpenTelemetry.",
            ],
            [
                "Tài chính &\nAIOps",
                "Rust (Axum, Tonic, Tokio, SQLx) cho payment & aiops",
                "An toàn bộ nhớ được kiểm ở lúc biên dịch, không có garbage collector gây trễ đột biến, kiểu i64 cho tiền VND trong sổ cái; AIOps đo được khoảng 20,83 MiB RAM.",
            ],
            [
                "Cơ sở dữ liệu\n& Lưu trữ",
                "PostgreSQL 16 (10 DB), pgvector 0.8.7-pg16 (search_db), SeaweedFS 4.55 (S3)",
                "Database-per-Service với 11 CSDL và 131 tệp migration; có ACID, JSONB, trigger cho nhật ký kiểm toán và chỉ mục vector HNSW 1536 chiều ngay trong PostgreSQL. SeaweedFS lưu ảnh và bản sao lưu qua giao diện S3.",
            ],
            [
                "Tìm kiếm &\nBộ nhớ đệm",
                "Meilisearch v1.58, Redis 7",
                "Meilisearch tìm kiếm toàn văn, chịu lỗi gõ sai. Redis 7 có 5 vai trò: giỏ hàng, Lua script nguyên tử cho Flash Sale và hạn mức AI, rate limit ở Gateway, lưu OTP và ws-ticket, Pub/Sub và presence cho chat nhiều bản sao.",
            ],
            [
                "Giao tiếp\nliên dịch vụ",
                "gRPC / Protocol Buffers (11 tệp .proto, 284 RPC), NATS JetStream 2.10, SSE, WebSocket",
                "gRPC cho hợp đồng có kiểu chặt qua HTTP/2, dùng cho lời gọi đồng bộ (Saga). NATS JetStream (stream NEXUSMART với 9 nhóm subject và NEXUSMART_DLQ) lưu bền sự kiện bất đồng bộ, đi cùng Transactional Outbox.",
            ],
            [
                "Bảo mật &\nMật mã học",
                "Argon2id, Ed25519 JWT, AES-256-GCM, HMAC-SHA256, JSON Schema v2",
                "Argon2id làm chậm dò mật khẩu bằng GPU/ASIC; Ed25519 với cặp khoá riêng cho người dùng và cho từng dịch vụ (KID không trùng nhau); AES-256-GCM cho tài khoản ngân hàng và khoá hãng vận chuyển; Theme JSON v2 chỉ chứa dữ liệu, không cho chạy mã tuỳ ý trên storefront (ADR-0001).",
            ],
            [
                "Quan sát,\nTriển khai &\nKiểm thử",
                "OpenTelemetry, Prometheus, Alertmanager, Loki, Promtail, Tempo, Grafana, Docker, Kubernetes (kind), Helm (14 charts), GitHub Actions, k6, Playwright",
                "Metrics, logs, traces nối với nhau qua trace_id; image build nhiều giai đoạn, chạy user không phải root; Helm có HPA và rollback (ADR-0008); kiểm thử tự động từ unit, DB, E2E tới tải k6 và chaos.",
            ],
        ],
        col_widths=[2.4, 4.3, 9.3],
        table_num="3.1",
        caption="Công nghệ và công cụ sử dụng trong NexusMart",
        font_size=10.0,
        align_cols=["L", "L", "L"],
    )

    # ------------------------------------------------------------------
    # 3.2 Kiến trúc tổng thể và phân rã microservice
    # ------------------------------------------------------------------
    add_h2(doc, "3.2. Kiến trúc tổng thể và phân rã microservice")
    add_para(
        doc,
        "Kiến trúc NexusMart (Hình 3.1) có 04 tầng: (1) web và BFF (Next.js) phân giải cửa hàng theo Host và "
        "giữ cookie phiên HttpOnly; (2) API Gateway (Go) giới hạn tần suất, xác thực JWT, kiểm quyền và chuyển "
        "tiếp REST, SSE, WebSocket; (3) 11 dịch vụ nghiệp vụ gọi nhau qua gRPC và NATS JetStream, không mở cổng "
        "ra ngoài; (4) tầng dữ liệu, cùng stack giám sát và dịch vụ AIOps (Rust).",
    )
    add_diagram(
        doc,
        fig_key="fig_3_1_arch_overview",
        fig_num="3.1",
        caption="Kiến trúc tổng thể: 13 dịch vụ backend, Web BFF, tầng dữ liệu, giám sát và AIOps",
        width_cm=15.6,
    )

    add_para(
        doc,
        "Biểu đồ thành phần (Hình 3.2) cho thấy giao diện cung cấp và sử dụng giữa các thành phần. Web BFF gọi "
        "API Gateway qua mạng nội bộ bff, kèm header W3C traceparent. Dịch vụ order là bộ điều phối "
        "(orchestrator), gọi đồng bộ product, promotion, shipping và payment trong Checkout Saga và Refund Saga. "
        "Dịch vụ assistant dùng lại tìm kiếm lai của search qua gRPC (không giữ kho vector riêng) và gọi công "
        "cụ qua API Gateway bằng JWT của người dùng.",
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
            ["web", "TypeScript /\nNext.js 15", "— / :3300\n(Public)", "Stateless BFF", "Storefront đa cửa hàng theo Host, 65 trang (shop/site/seller/admin), 254 BFF route, 8 mẫu giao diện."],
            ["gateway", "Go 1.22", "— / :8080\n(Public)", "Redis (rate limit)", "Cổng REST/SSE/WS duy nhất, xác thực JWT Ed25519, kiểm 56 quyền, rate limit theo IP và người dùng, truyền W3C traceparent."],
            ["user", "Go 1.22", ":50051 / :8081", "user_db + Redis", "Auth Argon2id, rotating refresh, quản lý phiên & đổi email OTP (UC-B19), RBAC, KYC shop, audit_logs, Site/Domain."],
            ["product", "Go 1.22", ":50052 / :8082", "product_db", "Danh mục, sản phẩm/SKU, optimistic lock tồn kho, tách tồn Flash Sale, nhập CSV, từ khóa cấm, outbox product.*."],
            ["cart", "Go 1.22", ":50053 / :8083", "Redis", "Giỏ hàng phân tách theo cửa hàng/người mua, kiểm tra tồn kho và giá thực thời gian thực."],
            ["promotion", "Go 1.22", ":50054 / :8084", "promotion_db +\nRedis Lua", "Voucher sàn/shop/freeship, xu thưởng, Flash Sale nguyên tử Lua Redis, chương trình giảm giá shop."],
            ["order", "Go 1.22", ":50055 / :8085", "order_db", "Checkout Saga & Refund Saga, Idempotency-Key, máy trạng thái đơn & đổi trả, khiếu nại, outbox order.*."],
            ["payment", "Rust\n(Axum/Tonic)", ":50056 / :8086", "payment_db", "Tiền nguyên VND, sổ cái ghi kép, COD/VietQR/ZaloPay v2, webhook có HMAC, chống phát lại, idempotent, đối soát và chi trả."],
            ["shipping", "Go 1.22", ":50057 / :8087", "shipping_db", "Adapter GHN/GHTK/Mock có circuit breaker, tạo vận đơn/nhãn PDF, 34 tỉnh 2 cấp & map 63→34, webhook giao vận."],
            ["notification", "Go 1.22", ":50058 / :8088", "notification_db\n+ Mailpit", "Consumer NATS idempotent gửi email OTP/cảnh báo/đơn hàng, thông báo chat offline (UC-B14), DLQ che OTP/PII."],
            ["search", "Go 1.22", ":50059 / :8089", "search_db (pgvector)\n+ Meilisearch", "Chuẩn hoá dấu tiếng Việt, tìm kiếm lai Meilisearch + pgvector (1536 chiều), gộp RRF k = 60, facet, gợi ý, SimilarProducts."],
            ["chat", "Go 1.22", ":50060 / :8090", "chat_db +\nRedis Pub/Sub", "WebSocket đa replica qua Redis Pub/Sub, vé ws-ticket dùng 1 lần, presence + outbox chat.message_created (UC-B14)."],
            ["assistant", "Go 1.22", ":50061 / :8091", "assistant_db +\nRedis Lua", "SSE streaming, RAG sản phẩm/chính sách theo shop_id, 6 tool dùng JWT user, 4 lớp Guardrail, handoff CSKH (UC-AI12)."],
            ["aiops", "Rust\n(Tokio/Axum)", "— / :8092", "aiops_db\n(+ Prom/Loki/Tempo)", "Phát hiện bất thường bằng z-score và EWMA, gom ngữ cảnh đã che PII, RCA, lưu sự cố và phản hồi RCA, tự khắc phục theo allowlist (mặc định dry-run)."],
        ],
        col_widths=[2.1, 2.0, 2.3, 3.0, 6.6],
        table_num="3.2",
        caption="Phân rã 13 dịch vụ backend và ứng dụng Web BFF",
        font_size=9.5,
        align_cols=["L", "L", "C", "L", "L"],
    )

    # ------------------------------------------------------------------
    # 3.3 Thiết kế cơ sở dữ liệu và mô hình dữ liệu
    # ------------------------------------------------------------------
    add_h2(doc, "3.3. Thiết kế cơ sở dữ liệu và mô hình dữ liệu")
    add_para(
        doc,
        "Dữ liệu theo mẫu Database-per-Service. 10 dịch vụ dùng 10 CSDL riêng trên container postgres "
        "(PostgreSQL 16). Dịch vụ search dùng search_db trên một container riêng có pgvector (search-postgres), "
        "để truy vấn vector HNSW không tranh tài nguyên với giao dịch đơn hàng và thanh toán. Có 131 tệp "
        "migration SQL, chạy theo thứ tự khi dịch vụ khởi động. Hình 3.3 là sơ đồ thực thể – liên kết (ERD) "
        "của các thực thể chính; liên kết giữa các CSDL dùng mã định danh, không dùng khoá ngoại chéo CSDL.",
    )
    add_diagram(
        doc,
        fig_key="fig_3_3_domain_erd",
        fig_num="3.3",
        caption="Sơ đồ thực thể – liên kết (ERD) các bảng chính giữa các miền dịch vụ",
        width_cm=15.6,
    )

    add_styled_table(
        doc,
        headers=["Cơ sở dữ liệu", "Dịch vụ sở hữu", "Số Migration", "Các bảng dữ liệu chính trong CSDL"],
        rows=[
            ["user_db", "user", "20", "users, user_oauth_identities, refresh_tokens, password_resets, addresses, shops, shop_followers, shop_violations, shop_bank_accounts, shop_suspension_approvals, sites, site_versions, site_pages, site_templates, domains, cod_rejections, audit_logs, user_activity_logs, outbox_events"],
            ["product_db", "product", "17", "categories, category_fee_schedules, products, skus, stock_reservations, flash_sale_stock_reservations, stock_release_tombstones, stock_history, sku_price_history, product_reviews, banned_keywords, product_import_jobs/rows, shop_collections, shop_collection_products, shop_suspension_state, outbox_events, processed_events, dead_letter_events"],
            ["order_db", "order", "26", "checkout_groups, orders, order_items, order_timeline_events, order_address_changes, return_requests, return_events, complaints, shop_customer_notes, order_daily_rollups, order_daily_rollup_days, outbox_events, processed_events, dead_letter_events"],
            ["payment_db", "payment (Rust)", "25", "ledger_accounts, ledger_transactions, ledger_entries, payments, payment_shop_allocations, webhook_events, refunds, cod_fee_adjustments, reconciliation_queue/runs/items, seller_payouts, payment_fee_configs, payment_method_configs, payment_credential_audit_logs, outbox_events, processed_nats_events, dead_letter_events"],
            ["shipping_db", "shipping", "12", "provinces (34), wards (3.321), address_catalog_meta, legacy_address_mappings, shipments, shipment_events, shipment_create_jobs, webhook_events, shop_shipping_settings, carrier_configs, fallback_rates, outbox_events, processed_events, dead_letter_events"],
            ["promotion_db", "promotion", "8", "vouchers, user_vouchers, flash_sales, flash_sale_items, coin_accounts, coin_transactions, promotion_reservations, promotion_user_usage, shop_discount_programs/items, shop_suspension_state, outbox_events, processed_events, dead_letter_events"],
            ["notification_db", "notification", "7", "notifications, notification_preferences, notification_email_dedups, push_subscriptions, user_contacts, order_participants, shop_owners, processed_events, dead_letter_events"],
            ["search_db (pgvector)", "search", "7", "product_documents, product_embeddings (vector 1536 chiều, HNSW), search_categories, search_shops, search_history, reindex_jobs, processed_events, dead_letter_events"],
            ["chat_db", "chat", "4", "chat_conversations, chat_messages (seq BIGSERIAL), chat_shop_auto_replies, chat_blocked_buyers, outbox_events"],
            ["assistant_db", "assistant", "4", "assistant_conversations, assistant_messages, assistant_feedback, assistant_reviews, assistant_review_summaries, assistant_reply_suggestions, assistant_policy_docs, assistant_shop_settings, assistant_handoff_tickets, assistant_usage_logs, assistant_processed_events, outbox_events"],
            ["aiops_db", "aiops (Rust)", "1", "incidents, rca_reports, deploy_events, maintenance_windows"],
            ["Tổng cộng: 11 CSDL", "11 dịch vụ có trạng thái", "131", "cart chỉ dùng Redis; gateway không có CSDL quan hệ."],
        ],
        col_widths=[2.8, 2.4, 2.0, 8.8],
        table_num="3.3",
        caption="11 CSDL tách biệt và số tệp migration SQL của từng CSDL",
        font_size=9.5,
        align_cols=["L", "L", "C", "L"],
    )

    add_para(
        doc,
        "Bảng 3.4 đến Bảng 3.19 mô tả cột, kiểu dữ liệu và ràng buộc của 16 bảng tiêu biểu (mẫu 04 cột). Danh "
        "sách 131 tệp migration được tóm tắt ở Phụ lục C.",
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
            ("shipping_fee_vnd / total_payable_vnd", "BIGINT", "NOT NULL", "Phí vận chuyển và tổng tiền phải trả cuối cùng của đơn hàng"),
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
            ("vouchers.discount_type / value_vnd", "TEXT / BIGINT", "NOT NULL", "FIXED (value_vnd) hoặc PERCENT (discount_percent <= 100, max_discount_vnd)"),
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
        "Trình duyệt không giữ token trong localStorage (dễ bị lấy cắp khi có lỗ hổng XSS) mà gọi 254 tuyến "
        "BFF /api/* của Next.js. Lớp BFF đọc cookie HttpOnly theo Host, gắn Authorization: Bearer <JWT>, cố "
        "định shop_id của storefront đang mở, kiểm tra Origin chống CSRF rồi chuyển tiếp sang API Gateway qua "
        "mạng nội bộ.",
        bold_prefix="Tầng 1 – Web BFF REST/SSE (254 route /api/*): ",
    )
    add_bullet(
        doc,
        "API Gateway (:8080) cung cấp API /v1/* cho BFF và bộ kiểm thử E2E. Gateway xác minh chữ ký Ed25519 "
        "của JWT, kiểm tra quyền RBAC, giới hạn tốc độ theo IP/người dùng trên Redis (mặc định "
        "RATE_LIMIT_USER_PER_MIN = 180) và dịch yêu cầu REST sang gRPC tới 11 dịch vụ nghiệp vụ. Hợp đồng gRPC "
        "gồm 11 tệp .proto với 284 RPC (Bảng 3.20, Phụ lục B); cuộc gọi gRPC nội bộ phải mang service JWT.",
        bold_prefix="Tầng 2 – API Gateway & hợp đồng gRPC nội bộ (11 .proto / 284 RPC): ",
    )
    add_bullet(
        doc,
        "Các cập nhật không cần trả về ngay (đồng bộ chỉ mục tìm kiếm, gửi email OTP, thông báo chat offline, "
        "hạch toán sau Webhook) chạy bất đồng bộ qua stream NEXUSMART của NATS JetStream với 09 nhóm subject: "
        "user.>, product.>, order.>, payment.>, shipment.>, promotion.>, review.>, chat.> và assistant.>; "
        "thông điệp xử lý lỗi nhiều lần được chuyển sang stream NEXUSMART_DLQ (subject dlq.>).",
        bold_prefix="Tầng 3 – Sự kiện qua NATS JetStream (9 nhóm subject + DLQ): ",
    )

    add_styled_table(
        doc,
        headers=["Tệp hợp đồng Protobuf (.proto)", "Số RPC", "Nhóm thủ tục đại diện"],
        rows=[
            ["user/v1/user.proto", "83", "Register, VerifyOTP, Login, RefreshToken, ListSessions, RevokeOtherSessions, RequestEmailChange, Sites/Templates/Domains, RBAC, AuditLogs"],
            ["product/v1/product.proto", "42", "CreateCategory, SetCategoryFeeSchedule, CreateProduct, ReserveStock, ReleaseStock, ConfirmStock, ImportProductsCSV, Reviews, BannedKeywords"],
            ["order/v1/order.proto", "32", "CreateCheckout, GetOrder, ListOrders, CancelOrder, SellerConfirmOrder, CreateReturnRequest, DecideReturn, Complaints, ShopCustomerNotes"],
            ["payment/v1/payment.proto", "28", "CreatePayment, GetPayment, CreateRefund, GetLedgerSummary, GetSellerBalance, CreateSellerPayout, DecidePayout, Reconciliation"],
            ["promotion/v1/promotion.proto", "28", "CreateVoucher, SaveVoucher, ReservePromotion, ReleasePromotion, CreateFlashSale, ApproveFlashSaleItem, ShopDiscountPrograms, Coins"],
            ["assistant/v1/assistant.proto", "18", "Handoff, ListHandoffTickets, UpdateHandoffTicket, SellerReport, DescribeProduct, SuggestReply, GetReviewSummary"],
            ["chat/v1/chat.proto", "17", "CreateOrGetConversation, ListConversations, ListMessages, SendMessage, MarkRead, IssueWsTicket, AutoReplySettings"],
            ["shipping/v1/shipping.proto", "15", "ListProvinces, ListWards, MapLegacyAddress, CalculateFee, CreateShipment, CancelShipment, CreateReturnShipment, CarrierConfigs"],
            ["search/v1/search.proto", "8", "SearchProducts, HybridSearch, Suggest, SimilarProducts, ListSearchHistory, TriggerReindex"],
            ["notification/v1/notification.proto", "7", "ListNotifications, MarkRead, GetPreferences, UpdatePreferences"],
            ["cart/v1/cart.proto", "6", "GetCart, AddItem, UpdateItemQty, RemoveItem, ClearItems, SetItemsSelected"],
            ["Tổng cộng: 11 tệp .proto", "284", "Lỗi gRPC được ánh xạ sang HTTP: InvalidArgument→400, Unauthenticated→401, PermissionDenied→403, NotFound→404, AlreadyExists/Aborted→409, Unavailable→503."],
        ],
        col_widths=[4.6, 1.6, 9.8],
        table_num="3.20",
        caption="Tổng hợp 11 hợp đồng Protobuf gRPC nội bộ (284 RPC)",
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
        "Tồn kho (product_db), khuyến mãi/xu (promotion_db), đơn hàng (order_db), cước vận chuyển (shipping_db) "
        "và thanh toán (payment_db) nằm trên 05 CSDL riêng. Giao dịch phân tán hai pha (2PC) sẽ giữ khóa lâu và "
        "giảm tính sẵn sàng, nên nhóm dùng Orchestration Saga với dịch vụ order làm điều phối: mỗi bước tiến có "
        "một hành động bù trừ (Bảng 3.21). Khóa Idempotency-Key lưu ở bảng checkout_groups giúp người dùng bấm "
        "đặt hàng nhiều lần khi mạng chậm vẫn chỉ tạo một nhóm đơn.",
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
        "Vòng đời đơn hàng do máy trạng thái hữu hạn quản lý (Hình 3.4): chỉ chuyển đổi hợp lệ với vai trò "
        "tương ứng mới được chấp nhận, và mỗi lần cập nhật bảng orders đều ghi kèm một dòng order_timeline_events "
        "trong cùng transaction. Đơn chờ thanh toán trực tuyến quá 15 phút bị hủy tự động, trả lại tồn kho và "
        "khuyến mãi. Đơn DELIVERED không phát sinh yêu cầu đổi trả sẽ tự hoàn tất sau 7 ngày, khi đó bắt đầu "
        "thời gian giữ tiền 72 giờ của người bán.",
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
        "Ghi đồng thời lên tồn kho được xử lý ở hai tầng. (1) Trong CSDL của dịch vụ product, mỗi biến thể SKU "
        "có cột version, ràng buộc CHECK (reserved_stock <= stock) và cột flash_sale_reserved_stock tách khỏi "
        "tồn kho bán thường, để đơn thường không lấy mất suất đã duyệt cho Flash Sale. Lệnh giữ tồn dùng khóa "
        "lạc quan (WHERE id = $1 AND version = $2 AND stock - reserved_stock >= $3) và trả lỗi xung đột khi có "
        "tranh chấp. (2) Với Flash Sale, dịch vụ promotion chạy Lua script trên Redis (reserve_atomic.lua). "
        "Redis thực thi script đơn luồng nên bước kiểm tra suất còn lại, hạn mức mỗi người (per_user_limit) và "
        "bước trừ suất không bị xen ngang. Kiểm thử TestFlashSale_1000Concurrent_100Slots_ExactNoOversell "
        "(1.000 yêu cầu đồng thời cho 100 suất) cho kết quả bán đúng 100 suất, không bán vượt.",
    )
    add_code_block(
        doc,
        "-- Trích rút gọn từ services/promotion/internal/lua/reserve_atomic.lua (một sản phẩm Flash Sale)\n"
        "-- KEYS: promo:res:<order_id>, promo:flash:<item_id>:remaining, promo:flash:<item_id>:user:<user_id>\n"
        "if redis.call('GET', resKey) then return {'ALREADY_RESERVED'} end   -- idempotent theo order_id\n"
        "-- Pha 1: kiểm tra toàn bộ, chưa ghi gì\n"
        "local rem = tonumber(redis.call('GET', remKey))\n"
        "if rem == nil then return {'ERR', 'FLASH_NOT_INITIALIZED'} end\n"
        "if rem < qty then return {'ERR', 'FLASH_SOLD_OUT'} end\n"
        "local used = tonumber(redis.call('GET', userKey) or '0')\n"
        "if used + qty > per_user_limit then return {'ERR', 'FLASH_USER_LIMIT_EXCEEDED'} end\n"
        "-- Pha 2: chỉ ghi khi mọi điều kiện đều đạt\n"
        "redis.call('DECRBY', remKey, qty)\n"
        "redis.call('INCRBY', userKey, qty)\n"
        "redis.call('SET', resKey, payload)",
        caption="Trích rút gọn Lua script giữ suất Flash Sale nguyên tử trên Redis",
    )

    # 3.5.3
    add_h3(doc, "3.5.3. Thanh toán, Webhook an toàn và Sổ cái giao dịch ghi kép (Rust)")
    add_para(
        doc,
        "Dịch vụ payment viết bằng Rust; mọi số tiền dùng số nguyên i64 đơn vị VND, không dùng số thực f64 để "
        "tránh sai số làm tròn. Webhook được bảo vệ bởi 04 lớp: (1) xác minh chữ ký HMAC-SHA256 bằng phép so "
        "sánh thời gian hằng; (2) từ chối dấu thời gian lệch quá 300 giây (WEBHOOK_REPLAY_WINDOW_SECS) để chống "
        "phát lại; (3) ràng buộc UNIQUE(provider_tx_id) trên webhook_events nên một giao dịch gửi lặp nhiều lần "
        "chỉ được hạch toán một lần; (4) Config::validate() dừng dịch vụ ngay khi khởi động ở APP_ENV=production "
        "nếu khóa còn để trống hoặc còn giá trị mẫu (ZALOPAY_KEY1/KEY2, PAYMENT_WEBHOOK_SECRET, PAYOS/SEPAY).",
    )
    add_para(
        doc,
        "Mọi biến động tiền được ghi vào sổ cái ghi kép (ledger_transactions, ledger_entries); mỗi giao dịch phải "
        "thỏa SUM(debit_vnd) = SUM(credit_vnd) trước khi lưu. Bảng 3.22 lấy ví dụ một đơn 1.000.000 VND thanh "
        "toán VietQR, giả sử phí sàn 5% (50.000 VND) và bỏ qua phí vận chuyển, với các bút toán do "
        "services/payment/src/ledger.rs sinh ra qua 04 giai đoạn.",
    )
    add_styled_table(
        doc,
        headers=["Giai đoạn sự kiện", "Tài khoản kế toán (ledger_accounts)", "Ghi Nợ (Debit VND)", "Ghi Có (Credit VND)", "Ý nghĩa kế toán"],
        rows=[
            ["1. Webhook VietQR\nxác nhận tiền về", "gateway_clearing\nescrow_liability", "1.000.000\n0", "0\n1.000.000", "Tiền đã về cổng; sàn ghi nhận nghĩa vụ giữ hộ cho đơn."],
            ["2. Đơn COMPLETED\n(escrow_settle)", "escrow_liability\nplatform_fee_revenue\nseller_pending:{shop}", "1.000.000\n0\n0", "0\n50.000\n950.000", "Trích phí sàn; phần còn lại vào số dư chờ của shop, giữ 72 giờ."],
            ["3. Hết 72 giờ\n(escrow release)", "seller_pending:{shop}\nseller_available:{shop}", "950.000\n0", "0\n950.000", "Chuyển sang số dư khả dụng, người bán được yêu cầu rút."],
            ["4. Rút tiền: giữ\nrồi kế toán duyệt", "seller_available:{shop}\nseller_payout_hold:{shop}\nseller_payout_hold:{shop}\ngateway_clearing", "950.000\n0\n950.000\n0", "0\n950.000\n0\n950.000", "Khóa số tiền khi tạo yêu cầu; khi duyệt thì chi ra. Nếu từ chối, tiền trả về seller_available."],
        ],
        col_widths=[2.8, 4.6, 2.2, 2.2, 4.2],
        table_num="3.22",
        caption="Ví dụ định khoản sổ cái ghi kép cho một đơn VietQR 1.000.000 VND",
        font_size=9.0,
        align_cols=["L", "L", "R", "R", "L"],
    )

    # 3.5.4
    add_h3(doc, "3.5.4. Transactional Outbox, Idempotency và xử lý message lỗi (DLQ)")
    add_para(
        doc,
        "Ghi vào PostgreSQL rồi phát lên NATS là hai thao tác không nguyên tử: CSDL có thể đã commit nhưng tiến "
        "trình dừng trước khi phát sự kiện, hoặc ngược lại. Vì vậy 07 dịch vụ phát sự kiện (user, product, order, "
        "payment, shipping, chat, assistant) dùng mẫu Transactional Outbox, kết hợp Idempotent Consumer và "
        "Dead-Letter Queue như Hình 3.5:",
    )
    add_bullet(doc, "Dữ liệu nghiệp vụ và bản ghi outbox_events (mang kèm trace_id và W3C traceparent) được chèn trong cùng 01 transaction ACID của PostgreSQL.", bold_prefix="Ghi nguyên tử: ")
    add_bullet(doc, "Outbox Relay lấy các dòng chưa phát bằng SELECT ... FOR UPDATE SKIP LOCKED (nhiều pod chạy song song không lấy trùng), phát lên stream NEXUSMART kèm header Nats-Msg-Id = event.id để JetStream tự loại bản trùng trong cửa sổ khử trùng. Publisher tạo lại stream nếu stream chưa tồn tại, và /readyz có kiểm tra kết nối NATS.", bold_prefix="Phát sự kiện: ")
    add_bullet(doc, "NATS giao tin theo kiểu at-least-once nên một sự kiện có thể đến nhiều lần. Bên tiêu thụ ghi event_id vào bảng processed_events (payment dùng processed_nats_events) trong cùng transaction xử lý, sự kiện đã có thì bỏ qua. Thông điệp lỗi quá số lần thử lại (backoff tăng dần) được chuyển sang stream NEXUSMART_DLQ và lưu vào dead_letter_events; dịch vụ notification xóa mã OTP và dữ liệu cá nhân trước khi ghi DLQ.", bold_prefix="Tiêu thụ idempotent và DLQ: ")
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
        "Điểm khác của NexusMart so với một sàn thông thường là mỗi cửa hàng có storefront riêng theo tên miền "
        "(Hình 3.6). Khi yêu cầu HTTP đến Next.js (web/src/middleware.ts), hệ thống chuẩn hóa header Host và "
        "chia thành 02 nhánh. Host nền tảng (nexusmart.localhost) phục vụ trang giới thiệu, danh bạ cửa hàng, "
        "/seller/* và /admin/*. Tên miền phụ (*.nexusmart.localhost) hoặc tên miền riêng đã xác minh (bảng "
        "domains) được phân giải thành một shop_id duy nhất và định tuyến nội bộ sang phân vùng storefront; trên "
        "các host này, /seller, /admin, /api/seller/* và /api/admin/* đều trả 404.",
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
        "Về định dạng mẫu giao diện, ADR-0001 so sánh 03 phương án (Declarative Theme JSON v2, Liquid-subset DSL "
        "và MDX giới hạn thành phần) và chọn JSON v2. Lý do chính: JSON v2 là dữ liệu thuần nên không phải tự "
        "viết trình phân tích cú pháp; trình sửa trực quan và trình sửa JSON dùng chung một cấu trúc; site v1 cũ "
        "vẫn đọc được; và server kiểm tra được trước khi lưu (tối đa 128 KiB, độ sâu JSON 8, cấm khóa trùng, "
        "chặn XSS/SVG/SSRF, độ tương phản màu tối thiểu 4,5:1). Hệ thống có 08 mẫu dựng sẵn (Bảng 3.23), dùng "
        "chung các trang Trang chủ, Danh mục/Tìm kiếm, Chi tiết sản phẩm, Giỏ hàng và Trang nội dung. Sau đợt "
        "thống nhất giao diện, người bán tùy biến màu nhấn (được tự chỉnh để đạt tương phản 4,5:1), phông chữ "
        "trong 05 phông cho phép, chế độ sáng/tối và nội dung từng khối; bo góc và mật độ dùng giá trị chung.",
    )
    add_styled_table(
        doc,
        headers=["STT", "Mã mẫu (tên hiển thị)", "Tông nền", "Ngành hàng & đặc trưng bố cục"],
        rows=[
            ["1", "minimal-fashion\n(Thời trang tối giản)", "Sáng", "Thời trang: Ảnh đứng giữa, chữ tinh gọn, lưới 3 cột so le độ cao."],
            ["2", "editorial\n(Tạp chí Editorial)", "Sáng", "Biên tập & Bộ ảnh: Đầu trang tạp chí căn giữa, tiêu đề lớn chồng ảnh lệch tầng."],
            ["3", "dense-grid\n(Lưới dày hiệu suất)", "Sáng", "Bán lẻ nhanh: Ô tìm kiếm lớn ngay đầu trang, bộ lọc cố định, lưới 5 cột."],
            ["4", "craft-atelier\n(Xưởng thủ công)", "Sáng", "Xưởng sản xuất: Ảnh sản phẩm tràn màn, chữ góc dưới trái, dải công đoạn."],
            ["5", "sport-active\n(Thể thao năng động)", "Tối", "Thể thao & Vận động: Tiêu đề đậm kiểu áp phích, ảnh cắt chéo mở theo cuộn."],
            ["6", "luxury-maison\n(Cao cấp Maison)", "Tối", "Cao cấp & Tuyển chọn: Ảnh đóng khung giữa khoảng trống rộng, lưới 2 cột lớn."],
            ["7", "one-page-launch\n(Một trang ra mắt)", "Sáng", "Ra mắt sản phẩm: Một sản phẩm giữ giữa màn, 3 chặng cuộn, nút mua luôn hiển thị."],
            ["8", "multi-sku-catalog\n(Danh mục nhiều SKU)", "Sáng", "Kho sỉ & Đa biến thể: Danh sách theo hàng, di chuột xem ảnh, bảng SKU đặt nhanh."],
        ],
        col_widths=[1.1, 3.6, 2.3, 9.0],
        table_num="3.23",
        caption="08 mẫu giao diện Declarative Theme JSON v2 trong Site Studio (web/src/features/site/templateCatalog.ts)",
        font_size=10.0,
        align_cols=["C", "L", "C", "L"],
    )

    # ------------------------------------------------------------------
    # 3.7 Thiết kế trợ lý AI/RAG và kiểm soát quyền công cụ
    # ------------------------------------------------------------------
    add_h2(doc, "3.7. Thiết kế trợ lý AI/RAG và kiểm soát quyền công cụ")
    add_para(
        doc,
        "Trợ lý AI (services/assistant) được thiết kế để xử lý 03 rủi ro thường gặp của chatbot thương mại "
        "điện tử: bịa thông tin sản phẩm (hallucination), lộ dữ liệu giữa các cửa hàng (cross-tenant leakage) "
        "và bị dụ thực hiện hành động ngoài quyền (prompt injection, leo thang đặc quyền).",
    )
    add_para(
        doc,
        "Ở bước truy xuất ngữ cảnh (RAG), assistant không giữ kho vector riêng mà gọi gRPC HybridSearch và "
        "SimilarProducts của dịch vụ search, với shop_id lấy từ Host. Dịch vụ search ghép kết quả tìm kiếm toàn "
        "văn tiếng Việt (Meilisearch) và tìm kiếm ngữ nghĩa trên vector 1536 chiều (pgvector, chỉ mục HNSW) "
        "bằng Reciprocal Rank Fusion (RRF) với k = 60: Score(d) = 1/(60 + rank_meili(d)) + 1/(60 + rank_vec(d)). "
        "Câu trả lời chỉ dựa trên sản phẩm và chính sách vừa truy xuất, kèm liên kết sản phẩm thật. Khi gọi công "
        "cụ, assistant không có khóa đặc quyền riêng mà chuyển tiếp JWT của chính người dùng lên API Gateway, nên "
        "quyền của công cụ không vượt quyền người dùng (Bảng 3.24).",
    )
    add_styled_table(
        doc,
        headers=["Tên công cụ (Tool)", "Đối tượng phép dùng", "Cơ chế ủy quyền & Ràng buộc an toàn"],
        rows=[
            ["search_products", "Khách / Người mua", "Gọi dịch vụ search với shop_id cố định theo Host; không tìm được sản phẩm của cửa hàng khác."],
            ["search_policies", "Khách / Người mua", "Tra tài liệu chính sách của nền tảng (đổi trả, vận chuyển, thanh toán, COD, phí, voucher, Flash Sale, bảo mật); câu trả lời phải trích nguồn."],
            ["get_order_status", "Người mua (có JWT)", "Chuyển tiếp JWT của người mua; dịch vụ order tự kiểm tra buyer_id và shop_id (chống BOLA)."],
            ["add_to_cart", "Người mua (có JWT)", "Thêm SKU vào giỏ sau khi người mua xác nhận. Không có công cụ đặt hàng hay thanh toán."],
            ["get_seller_report", "Người bán (có JWT)", "Chỉ có ở Kênh Người Bán; chuyển tiếp JWT chủ shop để lấy báo cáo của chính cửa hàng đó."],
            ["handoff_to_agent", "Người mua", "Tạo phiếu hỗ trợ (#HT-...) kèm tóm tắt hội thoại và mở hội thoại tin nhắn với cửa hàng."],
        ],
        col_widths=[3.6, 3.1, 9.3],
        table_num="3.24",
        caption="06 công cụ của Trợ lý AI và cách kiểm soát quyền (services/assistant/internal/tools/registry.go)",
        font_size=10.0,
        align_cols=["L", "L", "L"],
    )
    add_para(
        doc,
        "Ngoài ra, luồng xử lý có 04 lớp kiểm soát: (1) lọc đầu vào, nhận diện các mẫu prompt injection trực "
        "tiếp (yêu cầu bỏ qua chỉ thị hệ thống, đòi xem system prompt, giả làm admin); (2) đặt mô tả và đánh giá "
        "sản phẩm vào khối dữ liệu không tin cậy để giảm prompt injection gián tiếp nằm trong nội dung người dùng "
        "tạo; (3) lọc đầu ra, che số điện thoại, JWT và khóa nội bộ trước khi gửi SSE và trước khi ghi log; (4) "
        "hạn mức trên Redis: 50.000 token mỗi người dùng mỗi ngày (ASSISTANT_DAILY_USER_TOKEN_LIMIT) và trần chi "
        "phí 500.000 VND mỗi ngày cho toàn hệ thống (ASSISTANT_DAILY_COST_LIMIT_VND).",
    )

    # ------------------------------------------------------------------
    # 3.8 Thiết kế bảo mật, triển khai và giám sát hệ thống
    # ------------------------------------------------------------------
    add_h2(doc, "3.8. Thiết kế bảo mật, triển khai và giám sát hệ thống")
    add_para(
        doc,
        "Phần bảo mật và vận hành theo hướng phòng thủ nhiều lớp, triển khai được trên Kubernetes (Hình 3.7). "
        "Các Dockerfile dùng build nhiều giai đoạn; 13 dịch vụ và web chạy bằng người dùng không phải root "
        "(UID 10001), kèm .dockerignore để thu gọn ngữ cảnh build. Chỉ 02 điểm vào được mở ra ngoài là Web "
        "(:3300) và API Gateway (:8080); 11 dịch vụ nghiệp vụ, các CSDL, Redis, Meilisearch và NATS chỉ nằm "
        "trong mạng nội bộ.",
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
                "Xác thực, phân quyền\nvà mã hóa",
                "Mật khẩu băm Argon2id; JWT ký Ed25519, khóa của token người dùng (hạn 15 phút) tách khỏi khóa service JWT; refresh token xoay vòng, phát hiện dùng lại theo family_id; RBAC 6 vai trò / 56 capability; số tài khoản ngân hàng, khóa cổng thanh toán và hãng vận chuyển được mã hóa AES-256-GCM khi lưu; trigger trên audit_logs chặn sửa và xóa.",
            ],
            [
                "Kubernetes, Helm\nvà CI/CD",
                "14 Helm chart, mỗi chart có HorizontalPodAutoscaler và RollingUpdate với maxUnavailable cấu hình được. Triển khai qua deploy/k8s/scripts/deploy.sh hoặc make deploy, có sẵn cấu hình cụm thử nghiệm kind (deploy/k8s/kind-config.yaml). 03 workflow GitHub Actions: ci.yml, security.yml và deploy.yml (chỉ chạy thủ công bằng workflow_dispatch).",
            ],
            [
                "Sao lưu và\nkhôi phục",
                "tools/backup/backup.sh dùng pg_dump (bản chụp nhất quán theo MVCC) cho mọi CSDL trên postgres và search_db trên search-postgres; tùy chọn mã hóa AES-256-CBC và tải lên S3/SeaweedFS. restore-drill.sh khôi phục vào môi trường tạm, kiểm tra SHA-256 và so khớp số dòng của từng bảng; pitr-drill.sh diễn tập khôi phục theo thời điểm.",
            ],
            [
                "Khả năng quan sát",
                "Dịch vụ Go/Rust dùng OpenTelemetry: (1) metric RED về Prometheus, có luật SLO (slo.yml: 17 recording rule, 8 cảnh báo), luật cho trợ lý AI và sao lưu, gửi Alertmanager → Telegram Relay; (2) log JSON có trace_id, đã che PII/JWT/DSN, gom qua Promtail → Loki; (3) trace phân tán về Tempo. Grafana (:3400) có 05 dashboard.",
            ],
            [
                "AIOps (Rust)",
                "03 tầng: (1) phát hiện bất thường trên chỉ số RED bằng Z-score (ngưỡng 3,0) và EWMA; (2) gom ngữ cảnh từ Loki, Tempo và lịch sử triển khai, che PII rồi phân tích nguyên nhân; (3) khắc phục theo danh sách cho phép (restart, scale), tối đa 3 lần/giờ mỗi dịch vụ và 9 lần/giờ toàn cụm; mặc định dry_run = true, auto_remediate = false.",
            ],
        ],
        col_widths=[3.6, 12.4],
        table_num="3.25",
        caption="Tổng hợp thiết kế bảo mật, triển khai, sao lưu, giám sát và AIOps",
        font_size=10.0,
        align_cols=["L", "L"],
    )

    # ------------------------------------------------------------------
    # 3.9 Thiết kế giao diện các phân hệ chính
    # ------------------------------------------------------------------
    add_h2(doc, "3.9. Thiết kế giao diện các phân hệ chính")
    add_para(
        doc,
        "Giao diện dùng chung thư viện thành phần shadcn/ui và Tailwind CSS v4 với hệ biến thiết kế --ui-* "
        "(ADR-0011), nhờ đó cùng một bộ thành phần (thẻ sản phẩm, bộ lọc, ngăn kéo giỏ hàng, khung chat, khung "
        "trợ lý AI) hiển thị được với cả 08 mẫu giao diện sáng/tối mà không phải viết lại. 65 trang (page.tsx) "
        "chia thành 04 nhóm route (Bảng 3.26), hiển thị được trên máy tính và điện thoại.",
    )
    add_styled_table(
        doc,
        headers=["Phân khu giao diện", "Số trang", "Tuyến URL đại diện", "Trọng tâm trải nghiệm người dùng"],
        rows=[
            ["Cổng nền tảng &\nDanh bạ cửa hàng", "8", "/, /about, /help, /shops, /register, /login, /forgot-password, /reset-password", "Giới thiệu nền tảng, danh bạ cửa hàng (dữ liệu mẫu có 14 cửa hàng: 4 may mặc, 10 đa ngành), đăng nhập và đăng ký."],
            ["Storefront cửa hàng\n(tách theo Host)", "22", "http://<subdomain>.nexusmart.localhost:3300/\n/products, /products/[slug], /search, /cart, /checkout, /orders, /account, /collections/[slug], /pages/[slug], /flash-sale, /vouchers, /track-order", "Giao diện riêng theo 8 mẫu JSON v2, tìm kiếm hybrid, chọn SKU, checkout với địa chỉ 34 tỉnh và VietQR (SSE), đổi trả, quản lý phiên và email (/account), chat WebSocket, trợ lý AI (SSE)."],
            ["Kênh Người Bán\nvà Site Studio", "24", "/seller, /seller/products, /seller/orders, /seller/site, /seller/promotions, /seller/chat, /seller/finance, /seller/customers", "Vận hành cửa hàng: nhập sản phẩm bằng CSV, in nhãn vận đơn PDF, Site Studio (trình sửa trực quan và JSON), ghi chú khách hàng, số dư và rút tiền."],
            ["Trang quản trị\n(6 vai trò nội bộ)", "11", "/admin, /admin/shops, /admin/moderation, /admin/sites, /admin/flash-sale, /admin/reconciliation, /admin/disputes, /admin/support, /admin/settings, /admin/policies, /admin/audit-log", "Menu hiển thị theo capability của vai trò: duyệt KYC, tạm ngưng cửa hàng, phân xử khiếu nại, phiếu hỗ trợ (/admin/support), đối soát và nhật ký kiểm toán."],
        ],
        col_widths=[3.2, 1.5, 4.7, 6.6],
        table_num="3.26",
        caption="Phân nhóm 65 trang của ứng dụng web NexusMart",
        font_size=10.0,
        align_cols=["L", "C", "L", "L"],
    )

    add_para(
        doc,
        "Ảnh chụp giao diện thực tế của các nhóm trang trên bản triển khai được trình bày ở Mục 4.2.",
    )

    add_callout(
        doc,
        "Tóm lược Chương III",
        [
            "Chương III trình bày thiết kế kỹ thuật của NexusMart: công nghệ Go/Rust/Next.js, kiến trúc 13 dịch vụ "
            "backend, 11 CSDL tách riêng với các bảng chính, 11 hợp đồng Protobuf (284 RPC), 04 cơ chế lõi (Checkout "
            "Saga, Flash Sale bằng Lua, sổ cái ghi kép, Outbox/DLQ), cơ chế tách cửa hàng theo Host, trợ lý AI/RAG "
            "có guardrail và kiến trúc triển khai K8s, giám sát, AIOps. Chương IV trình bày kết quả cài đặt và "
            "kiểm thử.",
        ],
    )
