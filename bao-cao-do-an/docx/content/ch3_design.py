"""
CHƯƠNG III. THIẾT KẾ HỆ THỐNG (đúng khung templates.md):
3.1. Công nghệ và công cụ sử dụng (01 mục tổng hợp duy nhất)
3.2. Kiến trúc tổng thể và phân rã microservice (Hình 3.1, 3.2)
3.3. Thiết kế cơ sở dữ liệu và mô hình dữ liệu (Hình 3.3 + 16 bảng từ điển chuẩn 4 cột)
3.4. Thiết kế API và cơ chế giao tiếp giữa các dịch vụ
3.5. Thiết kế các luồng nghiệp vụ/kỹ thuật trọng yếu (4 tiểu mục, Hình 3.4 & 3.5)
3.6. Thiết kế đa cửa hàng, storefront và cô lập dữ liệu (Hình 3.6)
3.7. Thiết kế trợ lý AI/RAG và kiểm soát quyền công cụ
3.8. Thiết kế bảo mật, triển khai và giám sát hệ thống (Hình 3.7)
3.9. Thiết kế giao diện các phân hệ chính (Bảng 3.26)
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
        "Bảng 3.1 tổng hợp công nghệ, phiên bản và vai trò trong NexusMart; 13 quyết định kiến trúc lớn lưu tại "
        "docs/adr/ (0001–0012, có hai tệp 0001).",
    )
    add_styled_table(
        doc,
        headers=["Nhóm tầng", "Công nghệ & Phiên bản", "Vai trò & Lý do lựa chọn"],
        rows=[
            [
                "Frontend &\nBFF",
                "Node.js 24, Next.js 15.5.29, React 19.3.1, TypeScript 5.9, Tailwind CSS 4.3.5, shadcn/ui (radix-ui 1.8.1)",
                "67 trang và 263 BFF route (/api/*): kết xuất phía máy chủ cho SEO, phân giải Host, giữ cookie HttpOnly, dùng chung biến --ui-* (ADR-0011).",
            ],
            [
                "Backend\nGo",
                "Go 1.22 (Gateway + 10 dịch vụ; golang:1.22-alpine)",
                "Tệp thực thi tĩnh, goroutine nhẹ cho tải đồng thời, hỗ trợ sẵn gRPC, pgxpool và OpenTelemetry.",
            ],
            [
                "Tài chính &\nAIOps",
                "Rust 2021 (Axum 0.8, Tonic 0.12, Tokio 1.43, SQLx 0.8)",
                "An toàn bộ nhớ lúc biên dịch, kiểu nguyên i64 VND cho sổ cái payment; aiops chạy HTTP (OTLP/Tonic), dùng 20,83 MiB RAM cục bộ.",
            ],
            [
                "CSDL &\nLưu trữ",
                "PostgreSQL 16 (10 DB), pgvector 0.8.7-pg16 (search_db), SeaweedFS 4.55 (S3)",
                "11 CSDL tách riêng (137 migration SQL), ACID, JSONB, chỉ mục HNSW 1536 chiều; SeaweedFS lưu ảnh, KYC riêng tư và sao lưu.",
            ],
            [
                "Tìm kiếm &\nĐệm",
                "Meilisearch v1.58.0, Redis 7",
                "Meilisearch tìm toàn văn tiếng Việt chịu lỗi gõ; Redis lưu giỏ hàng, Lua Flash Sale/mã giảm giá, rate limit, OTP, ws-ticket, thu hồi phiên và Pub/Sub.",
            ],
            [
                "Giao tiếp",
                "gRPC / Protobuf (11 .proto, 293 RPC), NATS JetStream 2.10, SSE, WebSocket",
                "gRPC cho lời gọi đồng bộ (Saga); NATS JetStream (NEXUSMART 9 subject + NEXUSMART_DLQ) cho sự kiện bất đồng bộ kèm Outbox.",
            ],
            [
                "Bảo mật &\nMật mã",
                "Argon2id, Ed25519 JWT, AES-256-GCM, HMAC-SHA256, Theme JSON v2",
                "Argon2id cho mật khẩu; Ed25519 tách khóa người dùng/dịch vụ; AES-256-GCM cho tài khoản ngân hàng/khóa đối tác; JSON v2 thuần dữ liệu (ADR-0001).",
            ],
            [
                "Quan sát &\nTriển khai",
                "OTel 0.108, Prometheus 2.54, Alertmanager 0.27, Loki/Promtail 3.1, Tempo 2.6, Grafana 11.2, Docker Compose, Helm (14 chart), kind, k6, Playwright",
                "14 Dockerfile non-root (UID 10001); vận hành thật trên 1 máy chủ bằng Compose + Cloudflare Tunnel; 14 Helm chart kiểm trên kind (ADR-0008).",
            ],
        ],
        col_widths=[2.2, 4.8, 9.0],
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
        "Kiến trúc NexusMart (Hình 3.1) gồm 04 tầng: Web BFF (Next.js) phân giải website cửa hàng theo Host "
        "và gọi API Gateway qua mạng nội bộ bff (172.31.250.0/28, gateway-bff:8080); API Gateway (Go) xác thực "
        "JWT, kiểm quyền và định tuyến REST/SSE/WS; 11 dịch vụ nghiệp vụ giao tiếp nội bộ qua gRPC và NATS "
        "JetStream; tầng dữ liệu 11 CSDL tách biệt. Stack giám sát và aiops (Rust) chạy cục bộ ở profile obs "
        "(make obs-up), không chạy trên môi trường vận hành hiện tại.",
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
        "Biểu đồ thành phần (Hình 3.2) thể hiện phụ thuộc gRPC, HTTP và NATS: BFF gắn W3C traceparent qua mạng "
        "bff; order điều phối đồng bộ product, promotion, shipping, payment trong Checkout Saga và hoàn tiền; "
        "assistant dùng tìm kiếm lai của search qua gRPC, đọc chính sách cửa hàng qua user và gọi công cụ qua "
        "Gateway bằng JWT người dùng. Phân rã 13 dịch vụ và Web BFF tóm tắt ở Bảng 3.2.",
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
        headers=["Thành phần", "Ngôn ngữ", "Cổng nội bộ\n(gRPC / HTTP)", "Hạ tầng riêng", "Trách nhiệm cốt lõi"],
        rows=[
            ["web", "Next.js 15", "— / :3300→:3000", "Stateless BFF", "67 trang, 263 BFF route, 8 mẫu giao diện; phân giải Host, gọi gateway-bff."],
            ["gateway", "Go 1.22", "— / :8080", "Redis", "Cổng /api/v1/*, SSE, WS; JWT Ed25519, 56 quyền RBAC, rate limit, tin IP mạng bff."],
            ["user", "Go 1.22", ":50051 / :8081", "user_db, Redis", "Argon2id, refresh token có hạn trần, KYC cửa hàng, audit_logs, Website/Tên miền (DNS mock)."],
            ["product", "Go 1.22", ":50052 / :8082", "product_db", "Danh mục/biểu phí, SKU khóa lạc quan, tồn Flash Sale, nhập CSV, từ khóa cấm, outbox."],
            ["cart", "Go 1.22", ":50053 / :8083", "Redis", "Giỏ hàng cô lập theo cửa hàng và người mua, kiểm tồn kho và giá hiệu lực."],
            ["promotion", "Go 1.22", ":50054 / :8084", "promotion_db, Redis", "Mã giảm giá, xu, Flash Sale Lua Redis, hàng chờ, giảm giá cửa hàng, outbox."],
            ["order", "Go 1.22", ":50055 / :8085", "order_db", "Checkout Saga, hoàn tiền từng khoản, Idempotency-Key, trạng thái đơn/trả/đổi, outbox."],
            ["payment", "Rust", ":50056 / :8086", "payment_db", "Sổ cái kép i64 VND, COD/VietQR/ZaloPay (mock), webhook HMAC, ký quỹ 72h, đối soát, chi trả."],
            ["shipping", "Go 1.22", ":50057 / :8087", "shipping_db", "Adapter GHN/GHTK/Mock (mock) có circuit breaker, vận đơn/PDF, 34 tỉnh/3.321 xã, outbox."],
            ["notification", "Go 1.22", ":50058 / :8088", "notification_db", "Thông báo in-app, email (Resend prod / Mailpit cục bộ), Web Push chống SSRF, che PII DLQ."],
            ["search", "Go 1.22", ":50059 / :8089", "search_db, Meili, Redis", "Tìm lai Meilisearch + pgvector (embedding mock) RRF k=60, gợi ý, dựng lại chỉ mục."],
            ["chat", "Go 1.22", ":50060 / :8090", "chat_db, Redis", "WebSocket đa bản sao Pub/Sub, ws-ticket, kiểm ảnh SSRF, lời chào 24h, outbox."],
            ["assistant", "Go 1.22", ":50061 / :8091", "assistant_db, Redis", "SSE, RAG sản phẩm/chính sách/câu hỏi thường gặp, 7 công cụ JWT, guardrail, hồ sơ AI."],
            ["aiops", "Rust", "— / :8092 (obs)", "aiops_db", "Z-score/EWMA, gom ngữ cảnh che PII, RCA, khắc phục allowlist (dry-run); chạy cục bộ."],
        ],
        col_widths=[2.0, 1.7, 2.5, 2.7, 7.1],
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
        "Hệ thống dùng mẫu Database-per-Service: 10 CSDL trên container postgres (PostgreSQL 16) và search_db "
        "trên search-postgres (pgvector 0.8.7-pg16) để tách truy vấn HNSW khỏi giao dịch đơn hàng/thanh toán. "
        "Tổng cộng 137 tệp migration SQL tiến tới (Bảng 3.3); liên kết chéo dịch vụ chỉ dùng định danh logic "
        "(Hình 3.3). Bảng 3.4 đến Bảng 3.19 mô tả các cột chính ở trạng thái migration cuối (chi tiết 137 tệp "
        "xem Phụ lục C).",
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
        headers=["CSDL", "Dịch vụ", "Migration", "Các bảng dữ liệu chính"],
        rows=[
            ["user_db", "user", "21", "users, refresh_tokens, shops, sites, site_versions, site_pages, domains, shop_bank_accounts, audit_logs, outbox_events (19 bảng)"],
            ["product_db", "product", "17", "categories, category_fee_schedules, products, skus, stock_reservations, flash_sale_stock_reservations, product_reviews, banned_keywords, shop_collections, outbox/processed/dlq (19 bảng)"],
            ["order_db", "order", "28", "checkout_groups, orders, order_items, order_timeline_events, order_address_changes, return_requests, return_events, complaints, shop_customer_notes, order_daily_rollups, outbox/processed/dlq (14 bảng)"],
            ["payment_db", "payment", "25", "ledger_accounts, ledger_transactions, ledger_entries, payments, payment_shop_allocations, webhook_events, refunds, reconciliation_*, seller_payouts, outbox/processed_nats/dlq (18 bảng)"],
            ["shipping_db", "shipping", "12", "provinces (34), wards (3.321), legacy_address_mappings, shipments, shipment_events, webhook_events, carrier_configs, fallback_rates, outbox/processed/dlq (14 bảng)"],
            ["promotion_db", "promotion", "8", "vouchers, user_vouchers, flash_sales, flash_sale_items, coin_accounts, promotion_reservations, shop_discount_programs/items, outbox/processed/dlq (14 bảng)"],
            ["notification_db", "notification", "7", "notifications, notification_preferences, notification_email_dedups, push_subscriptions, user_contacts, order_participants, processed/dlq (9 bảng)"],
            ["search_db", "search", "7", "product_documents, product_embeddings (vector 1536, HNSW), search_categories, search_shops, search_history, reindex_jobs, processed/dlq (8 bảng)"],
            ["chat_db", "chat", "5", "chat_conversations, chat_messages (seq BIGSERIAL), chat_shop_auto_replies, chat_blocked_buyers, outbox_events (5 bảng)"],
            ["assistant_db", "assistant", "6", "assistant_conversations, assistant_messages, assistant_policy_docs, assistant_shop_profiles, assistant_shop_knowledge, assistant_handoff_tickets, assistant_usage_logs, outbox_events (14 bảng)"],
            ["aiops_db", "aiops", "1", "incidents, rca_reports, deploy_events, maintenance_windows (4 bảng)"],
            ["Tổng: 11 CSDL", "11 dịch vụ", "137", "cart chỉ dùng Redis; gateway không có CSDL quan hệ."],
        ],
        col_widths=[2.5, 2.1, 1.7, 9.7],
        table_num="3.3",
        caption="11 CSDL tách biệt và số tệp migration SQL của từng CSDL",
        font_size=9.5,
        align_cols=["L", "L", "C", "L"],
    )

    # 16 Core DB Tables (compact, verified against final SQL migrations at HEAD)
    add_db_schema_table(
        doc, "3.4", "user_db", "users", "Tài khoản, vai trò và rủi ro COD",
        [
            ("id", "UUID", "NOT NULL", "PRIMARY KEY – Định danh người dùng"),
            ("email / full_name", "TEXT", "NOT NULL", "UNIQUE email (không phân biệt hoa/thường)"),
            ("phone / phone_verified", "TEXT / BOOL", "NOT NULL", "Số điện thoại và cờ xác thực OTP"),
            ("password_hash", "TEXT", "NOT NULL", "Chuỗi băm Argon2id kèm salt"),
            ("role / status", "TEXT", "NOT NULL", "buyer|seller|6 vai trò; PENDING_VERIFICATION|ACTIVE|LOCKED"),
            ("shop_id / cod_rejected_count", "UUID / INT", "NULL (shop)", "Cửa hàng sở hữu; đếm bom COD (>= 3 chặn COD)"),
        ],
    )

    add_db_schema_table(
        doc, "3.5", "user_db", "refresh_tokens", "Phiên đăng nhập và hạn trần phiên chuyển đăng nhập",
        [
            ("id / user_id", "UUID", "NOT NULL", "PK; FK REFERENCES users(id) ON DELETE CASCADE"),
            ("family_id / replaced_by_id", "UUID", "NULL (repl.)", "Chuỗi xoay vòng để thu hồi cả nhánh khi dùng lại"),
            ("token_hash", "TEXT", "NOT NULL", "UNIQUE – Băm SHA-256 của Refresh Token"),
            ("expires_at / revoked_at", "TIMESTAMPTZ", "NULL (rev.)", "Hạn hiện tại (mặc định 7 ngày) và mốc thu hồi"),
            ("expires_cap_at", "TIMESTAMPTZ", "NULL", "Hạn trần từ phiên nguồn cho login handoff (mig. 0021)"),
            ("user_agent / ip_address", "TEXT", "NOT NULL", "Thiết bị và IP hiển thị ở quản lý phiên"),
        ],
    )

    add_db_schema_table(
        doc, "3.6", "user_db", "shops", "Hồ sơ KYC và trạng thái cửa hàng",
        [
            ("id / owner_user_id", "UUID", "NOT NULL", "PK shop_id; FK REFERENCES users(id)"),
            ("name / slug", "TEXT", "NOT NULL", "Tên cửa hàng và slug duy nhất"),
            ("pickup_address_id", "TEXT", "NOT NULL", "Mã địa chỉ kho lấy hàng chuẩn 34 tỉnh"),
            ("kyc_doc_keys", "TEXT[]", "NOT NULL", "Khóa hồ sơ KYC trên bucket riêng tư SeaweedFS"),
            ("status / status_version", "TEXT / BIGINT", "NOT NULL", "PENDING|ACTIVE|REJECTED|SUSPENDED; kèm vacation_mode"),
            ("suspended_reason", "TEXT", "NOT NULL", "Lý do từ chối KYC hoặc tạm khóa cửa hàng"),
        ],
    )

    add_db_schema_table(
        doc, "3.7", "user_db", "sites", "Website cửa hàng và xuất bản Theme JSON v2",
        [
            ("id / shop_id", "UUID", "NOT NULL", "PK; UNIQUE FK REFERENCES shops(id) (1–1)"),
            ("subdomain", "TEXT", "NOT NULL", "UNIQUE LOWER(subdomain) dùng phân giải Host"),
            ("template_id / status", "TEXT", "NULL (tpl)", "1 trong 8 mẫu; CHECK IN (DRAFT, PUBLISHED, SUSPENDED)"),
            ("draft_config", "JSONB", "NOT NULL", "Bản nháp Theme JSON v2 (<= 128 KiB, sâu <= 8)"),
            ("published_version_id", "UUID", "NULL", "FK REFERENCES site_versions(id) – Bản đang chạy"),
            ("published_at / suspended_reason", "TIMESTAMPTZ / TEXT", "NULL (pub)", "Mốc xuất bản gần nhất và lý do tạm khóa"),
        ],
    )

    add_db_schema_table(
        doc, "3.8", "user_db", "audit_logs", "Nhật ký hoạt động quản trị chỉ ghi thêm",
        [
            ("id", "UUID", "NOT NULL", "PRIMARY KEY – Định danh bản ghi"),
            ("actor_id / actor_role", "TEXT", "NOT NULL", "Nhân viên quản trị và vai trò lúc thực thi"),
            ("action", "TEXT", "NOT NULL", "Mã hành động (vd: shop.suspend.approve, payout.approve)"),
            ("target_type / target_id", "TEXT", "NOT NULL", "Loại và định danh đối tượng bị tác động"),
            ("before_json / after_json", "TEXT", "NOT NULL", "DEFAULT '{}' – Trạng thái trước và sau thay đổi"),
            ("reason / ip_address", "TEXT", "NOT NULL", "Lý do và IP; trigger chặn UPDATE và DELETE"),
        ],
    )

    add_db_schema_table(
        doc, "3.9", "product_db", "products", "Thông tin gốc sản phẩm và kiểm duyệt",
        [
            ("id / shop_id", "TEXT", "NOT NULL", "PK; INDEX shop_id phân tách dữ liệu cửa hàng"),
            ("category_id", "TEXT", "NOT NULL", "FK REFERENCES categories(id) ON DELETE RESTRICT"),
            ("name / slug / description", "TEXT", "NOT NULL", "Tên, slug duy nhất và mô tả (lọc banned_keywords)"),
            ("images", "JSONB", "NOT NULL", "DEFAULT '[]' – URL ảnh trên SeaweedFS"),
            ("status / shop_suspended", "TEXT / BOOL", "NOT NULL", "PENDING|APPROVED|REJECTED|HIDDEN|OUT_OF_STOCK"),
            ("min/max_price_vnd / deleted_at", "BIGINT / TIMESTAMPTZ", "NULL (del)", "Khoảng giá VND từ skus; xóa mềm giữ lịch sử đơn"),
        ],
    )

    add_db_schema_table(
        doc, "3.10", "product_db", "skus", "Biến thể SKU, giá VND và khóa lạc quan tồn kho",
        [
            ("id / product_id", "TEXT", "NOT NULL", "PK; FK REFERENCES products(id) ON DELETE CASCADE"),
            ("sku_code / attributes", "TEXT / JSONB", "NOT NULL", "UNIQUE (product_id, sku_code); thuộc tính màu/cỡ"),
            ("price_vnd / weight_grams", "BIGINT / INT", "NOT NULL", "CHECK price_vnd > 0; khối lượng tính phí vận chuyển"),
            ("stock / reserved_stock", "INT", "NOT NULL", "CHECK >= 0 – Tổng tồn và tồn giữ cho đơn thường"),
            ("flash_sale_reserved_stock", "INT", "NOT NULL", "CHECK reserved_stock + flash_sale_reserved_stock <= stock"),
            ("version / status", "BIGINT / TEXT", "NOT NULL", "Version Optimistic Lock; ACTIVE|OUT_OF_STOCK|INACTIVE"),
        ],
    )

    add_db_schema_table(
        doc, "3.11", "order_db", "checkout_groups", "Nhóm phiên thanh toán và khóa Idempotency",
        [
            ("id / buyer_id", "TEXT", "NOT NULL", "PK phiên Checkout Saga và định danh người mua"),
            ("idempotency_key", "TEXT", "NOT NULL", "Partial UNIQUE (buyer_id, idempotency_key)"),
            ("status", "TEXT", "NOT NULL", "Trạng thái điều phối: IN_PROGRESS | COMPLETED | FAILED"),
            ("sales_channel / storefront_shop_id", "TEXT", "NOT NULL", "CHECK IN (MARKETPLACE, STOREFRONT) khớp cửa hàng"),
            ("payment_method / payment_id", "TEXT", "NOT NULL", "CHECK IN (COD, VIETQR, ZALOPAY); tham chiếu payment"),
            ("qr_url / pay_url / expires_at", "TEXT / TIMESTAMPTZ", "NULL (exp)", "QR/link thanh toán; hạn 15 phút (Flash Sale 5 phút)"),
            ("total_payable_vnd / snapshot", "BIGINT / JSONB", "NULL (snap)", "Tổng tiền VND; bản chụp JSON trả khi lặp khóa"),
        ],
    )

    add_db_schema_table(
        doc, "3.12", "order_db", "orders", "Đơn hàng theo cửa hàng, 06 tầng giảm giá và hoàn tiền",
        [
            ("id / order_code", "TEXT", "NOT NULL", "PK (id), UNIQUE (order_code) – Mã đơn hiển thị"),
            ("checkout_group_id", "TEXT", "NOT NULL", "FK REFERENCES checkout_groups(id)"),
            ("buyer_id / shop_id", "TEXT", "NOT NULL", "INDEX phân tách quyền sở hữu chống BOLA"),
            ("status", "TEXT", "NOT NULL", "PENDING → CONFIRMED → PREPARING → SHIPPING → DELIVERED → COMPLETED|CANCELLED|RETURNED"),
            ("subtotal_vnd / 6 tầng giảm giá", "BIGINT", "NOT NULL", "flash_sale, shop_program, shop_voucher, platform_voucher, freeship, coins"),
            ("shipping_fee / total / refunded", "BIGINT", "NOT NULL", "Phí vận chuyển, thực trả và tổng đã hoàn (VND)"),
            ("compensation_refund_legs_json", "JSONB", "NOT NULL", "Kế hoạch hoàn từng khoản khi hủy đơn có phụ phí (0028)"),
        ],
    )

    add_db_schema_table(
        doc, "3.13", "order_db", "return_requests", "Trả hàng/hoàn tiền, đổi hàng và kế hoạch hoàn từng khoản",
        [
            ("id / order_id", "TEXT", "NOT NULL", "PK; FK REFERENCES orders(id) ON DELETE CASCADE"),
            ("buyer_id / shop_id / return_type", "TEXT", "NOT NULL", "CHECK return_type IN ('REFUND', 'EXCHANGE')"),
            ("status", "TEXT", "NOT NULL", "PENDING|AWAITING_SHIPMENT|IN_TRANSIT|RECEIVED|REFUNDING|REFUNDED|REJECTED|ESCALATED|EVIDENCE_REQUESTED|CLOSED|EXCHANGED"),
            ("refund_amount_vnd / return_fee", "BIGINT", "NOT NULL", "CHECK >= 0 – Tiền hoàn mục tiêu và phí trả hàng"),
            ("buyer_fee_withheld_vnd", "BIGINT", "NULL", "CHECK >= 0 – Phí giữ từ khách ở trả một phần (0027)"),
            ("refund_legs_json", "JSONB", "NOT NULL", "Kế hoạch hoàn đóng băng theo từng thanh toán (0028)"),
            ("refund_approval_status / done", "TEXT / BOOL", "NOT NULL", "Trạng thái duyệt 2 người và cờ tất toán hoàn tiền"),
        ],
    )
    add_para(
        doc,
        "Ngoài ra, bảng order_address_changes (order_db) có cột surcharge_refund_done (BOOLEAN DEFAULT FALSE, "
        "migration 0028) kèm chỉ mục từng phần cho watchdog hoàn phụ phí đổi địa chỉ bị hủy (ABORTED).",
    )

    add_db_schema_table(
        doc, "3.14", "payment_db", "payments", "Giao dịch thanh toán trong dịch vụ Rust",
        [
            ("id", "UUID", "NOT NULL", "PRIMARY KEY DEFAULT gen_random_uuid()"),
            ("order_group_id / order_id", "TEXT", "NOT NULL", "Mã nhóm/đơn (hoặc address-surcharge:<id> cho phụ phí)"),
            ("user_id / method / provider", "TEXT", "NOT NULL", "CHECK method IN ('COD','VIETQR','ZALOPAY')"),
            ("amount_vnd", "BIGINT", "NOT NULL", "CHECK (amount_vnd >= 0) – Tiền nguyên i64 (mig. 0004)"),
            ("status", "TEXT", "NOT NULL", "pending|succeeded|failed|expired|cancelled|superseded|refunded"),
            ("provider_tx_id / order_code", "TEXT", "NULL (tx)", "UNIQUE – Khử trùng giao dịch từ cổng thanh toán"),
            ("idempotency_key / paid_at", "TEXT / TIMESTAMPTZ", "NULL", "UNIQUE khóa chống tạo trùng; mốc tiền về"),
        ],
    )

    add_db_schema_table(
        doc, "3.15", "payment_db", "ledger_entries", "Bút toán sổ cái ghi kép bất biến",
        [
            ("id", "UUID", "NOT NULL", "PRIMARY KEY DEFAULT gen_random_uuid()"),
            ("transaction_id / account_id", "UUID / TEXT", "NOT NULL", "FK ledger_transactions và ledger_accounts (RESTRICT)"),
            ("debit_vnd / credit_vnd", "BIGINT", "NOT NULL", "CHECK >= 0 – Số tiền ghi Nợ / ghi Có (VND)"),
            ("chk_ledger_entry_single_sided", "CHECK", "—", "Mỗi dòng 1 vế; ứng dụng kiểm SUM(debit)==SUM(credit)"),
            ("sales_channel / storefront_shop", "TEXT", "NOT NULL", "Gắn kênh bán (MARKETPLACE|STOREFRONT) và cửa hàng"),
            ("created_at", "TIMESTAMPTZ", "NOT NULL", "Bất biến; sai sót điều chỉnh bằng bút toán đảo"),
        ],
    )

    add_db_schema_table(
        doc, "3.16", "payment_db", "webhook_events", "Nhật ký Webhook thanh toán và khử trùng lặp",
        [
            ("id / payment_id", "UUID", "NULL (pay)", "PK; FK REFERENCES payments(id)"),
            ("provider / provider_tx_id", "TEXT", "NOT NULL", "vietqr/zalopay/payos/sepay; UNIQUE provider_tx_id"),
            ("amount_vnd", "BIGINT", "NOT NULL", "Số tiền cổng báo về để đối chiếu lệch khớp"),
            ("status", "TEXT", "NOT NULL", "processed|mismatched|late_refund_queued|ignored"),
            ("signature_verified / raw_payload", "BOOL / JSONB", "NOT NULL", "Kết quả HMAC-SHA256 thời gian hằng và payload gốc"),
        ],
    )

    add_db_schema_table(
        doc, "3.17", "promotion_db", "vouchers & flash_sale_items", "Mã giảm giá đa cấp và suất Flash Sale",
        [
            ("vouchers.id / code", "TEXT", "NOT NULL", "PK; UNIQUE code mã giảm giá"),
            ("vouchers.scope / shop_id", "TEXT", "NOT NULL", "CHECK IN ('PLATFORM','SHOP','FREESHIP')"),
            ("vouchers.discount_type / value", "TEXT / BIGINT", "NOT NULL", "FIXED hoặc PERCENT (<= 100%, max_discount_vnd)"),
            ("vouchers.quota / status", "INT / TEXT", "NOT NULL", "ACTIVE|PAUSED|DELETED; per_user_limit, budget, new_user_only"),
            ("flash_sale_items.sku_id / price", "TEXT / BIGINT", "NOT NULL", "FK flash_sales; giá Flash Sale VND (> 0)"),
            ("flash_sale_items.slots / status", "INT / TEXT", "NOT NULL", "total/remaining_slots (đồng bộ Lua); PENDING|APPROVED|REJECTED"),
        ],
    )

    add_db_schema_table(
        doc, "3.18", "shipping_db", "shipments", "Vận đơn chiều đi/trả hàng và địa giới 34 tỉnh",
        [
            ("id", "UUID", "NOT NULL", "PRIMARY KEY – Định danh vận đơn"),
            ("order_id / direction", "TEXT", "NOT NULL", "direction IN ('FORWARD','RETURN'); UNIQUE active (order_id, direction)"),
            ("shop_id / carrier / service", "TEXT", "NOT NULL", "Cửa hàng, đơn vị vận chuyển (ghn, ghtk, mock) và gói"),
            ("tracking_code / label_url", "TEXT", "NOT NULL", "UNIQUE tracking_code; URL phiếu vận đơn PDF"),
            ("status / fee_vnd / cod_vnd", "TEXT / BIGINT", "NOT NULL", "Trạng thái giao nhận, phí vận chuyển và tiền thu hộ COD"),
            ("from/to_province & ward_code", "TEXT", "NOT NULL", "Mã 34 tỉnh/thành và 3.321 phường/xã"),
        ],
    )

    add_db_schema_table(
        doc, "3.19", "chat_db / assistant_db / dùng chung", "chat_messages, cấu hình Trợ lý AI & outbox_events", "Tin nhắn, hồ sơ/câu hỏi thường gặp Trợ lý AI và Outbox",
        [
            ("chat_messages.seq / conv_id", "BIGSERIAL / UUID", "NOT NULL", "PK tăng đơn điệu (cursor); FK chat_conversations + client_msg_id"),
            ("chat_messages.sender / kind", "TEXT", "NOT NULL", "Người gửi, loại (text/image/order_card) và nội dung"),
            ("assistant_shop_profiles", "TEXT / JSONB", "NOT NULL", "PK shop_id: enabled, display_name, greeting, tone (formal|friendly), starter_prompts, daily_cost_limit_vnd (000006)"),
            ("assistant_shop_knowledge", "TEXT / INT", "NOT NULL", "Câu hỏi thường gặp cửa hàng (<= 30 mục), category (shipping|returns|size|other), question/answer (000006)"),
            ("assistant_handoff_tickets", "TEXT / TIMESTAMPTZ", "NULL (1st)", "Phiếu chuyển nhân viên (open..closed), summary, first_response_at"),
            ("outbox_events.id / event_type", "TEXT|UUID / TEXT", "NOT NULL", "PK (Nats-Msg-Id), subject sự kiện, traceparent, payload_json, claimed_until, published_at"),
        ],
    )

    # ------------------------------------------------------------------
    # 3.4 Thiết kế API và cơ chế giao tiếp giữa các dịch vụ
    # ------------------------------------------------------------------
    add_h2(doc, "3.4. Thiết kế API và cơ chế giao tiếp giữa các dịch vụ")
    add_para(
        doc,
        "Giao tiếp tách thành 03 tầng hợp đồng nhằm cân bằng bảo mật biên và hiệu năng nội bộ:",
    )
    add_bullet(
        doc,
        "Trình duyệt không giữ token trong localStorage mà gọi 263 tuyến BFF /api/* của Next.js; BFF đọc cookie "
        "HttpOnly theo Host, gắn Authorization: Bearer, cố định shop_id, kiểm tra Origin chống CSRF rồi gọi "
        "gateway-bff:8080 qua mạng nội bộ bff.",
        bold_prefix="Tầng 1 – Web BFF (263 route /api/*): ",
    )
    add_bullet(
        doc,
        "Gateway (:8080) phục vụ /api/v1/*, SSE, WS; xác minh Ed25519 JWT, kiểm thu hồi phiên Redis, kiểm 56 "
        "quyền RBAC, giới hạn tần suất (mặc định RATE_LIMIT_USER_PER_MIN = 180) và dịch sang 11 tệp .proto với "
        "293 RPC (Bảng 3.20, Phụ lục B). Tại pkg/common/auth/auth.go, 265 RPC Go phân loại đủ vào internalRPCs "
        "(223 RPC xác thực, gồm 26 RPC mở allowlist theo service) và publicRPCs (42 RPC công khai, từ chối "
        "service token); Rust payment dùng SERVICE_METHOD_ALLOWLIST gồm 9 RPC chỉ nhận order-service. Bốn RPC "
        "nội bộ ReserveStock, CreateShipment, CreatePayment và CancelPayment chỉ nhận token order-service.",
        bold_prefix="Tầng 2 – Gateway & gRPC (11 .proto / 293 RPC): ",
    )
    add_bullet(
        doc,
        "Cập nhật bất đồng bộ truyền qua stream NEXUSMART (9 nhóm subject: user.>, product.>, order.>, payment.>, "
        "shipment.>, promotion.>, review.>, chat.>, assistant.>); thông điệp quá lượt thử lại vào NEXUSMART_DLQ (dlq.>).",
        bold_prefix="Tầng 3 – NATS JetStream (9 nhóm subject + DLQ): ",
    )

    add_styled_table(
        doc,
        headers=["Tệp Protobuf (.proto)", "Số RPC", "Thủ tục tiêu biểu"],
        rows=[
            ["user/v1/user.proto", "84", "Register, Login, RefreshToken, ListSessions, RevokeSession, CreateLoginHandoff, ListStaffByCapability, PublishSite, ListAuditLogs"],
            ["product/v1/product.proto", "42", "CreateCategory, SetCategoryFeeSchedule, CreateProduct, ReserveStock, ReleaseStock, ConfirmStock, CreateProductImportJob"],
            ["order/v1/order.proto", "32", "CreateCheckout, GetOrder, CancelOrder, SellerConfirmOrder, BatchShipOrders, UpdateOrderAddress, RequestReturn, AdminResolveReturn"],
            ["payment/v1/payment.proto", "28", "CreatePayment, CancelPayment, CreateRefund, ListRefunds, SettleRefund, DecideRefundApproval, RecordReturnShippingFee, GetSellerBalance, RequestSellerPayout"],
            ["promotion/v1/promotion.proto", "28", "CreateVoucher, SaveVoucher, ReservePromotion, ReleasePromotion, CreateFlashSale, ApproveFlashSaleItem, JoinFlashSaleQueue, CreateShopDiscountProgram"],
            ["assistant/v1/assistant.proto", "26", "Handoff, ListHandoffTickets, GetAssistantProfile, UpdateAssistantProfile, ListAssistantConversations, SellerReport, SuggestReply, GetReviewSummary"],
            ["chat/v1/chat.proto", "17", "CreateOrGetConversation, ListMessages, SendMessage, CreateWSTicket, ExchangeWSTicket, GetAutoReplyConfig, UpsertAutoReplyConfig"],
            ["shipping/v1/shipping.proto", "15", "ListProvinces, ListWards, MapLegacyAddress, CalculateFee, CreateShipment, UpdateShipment, CancelShipment, CreateReturnShipment"],
            ["search/v1/search.proto", "8", "SearchProducts, HybridSearch, Suggest, SimilarProducts, ListSearchHistory, ReindexAll, GetReindexStatus"],
            ["notification/v1/notification.proto", "7", "ListNotifications, MarkRead, GetPreferences, UpdatePreferences, GetPushConfig, RegisterPushSubscription"],
            ["cart/v1/cart.proto", "6", "GetCart, AddItem, UpdateItemQty, RemoveItem, ClearItems, SetItemsSelected"],
            ["Tổng: 11 tệp .proto", "293", "Ánh xạ HTTP: InvalidArgument→400, Unauthenticated→401, PermissionDenied→403, NotFound→404, AlreadyExists/Aborted/FailedPrecondition→409, Unavailable→503."],
        ],
        col_widths=[4.4, 1.5, 10.1],
        table_num="3.20",
        caption="Tổng hợp 11 hợp đồng Protobuf gRPC nội bộ (293 RPC)",
        font_size=9.5,
        align_cols=["L", "C", "L"],
    )

    add_code_block(
        doc,
        '{\n'
        '  "error": {\n'
        '    "code": "INSUFFICIENT_STOCK",\n'
        '    "message": "Sản phẩm đã hết tồn kho khả dụng cho phân loại đã chọn.",\n'
        '    "trace_id": "4bf92f3577b34da6a3ce929d0e0e4736"\n'
        '  }\n'
        '}',
        caption="Mẫu phản hồi lỗi thống nhất (ErrorEnvelope tại API Gateway)",
    )

    # ------------------------------------------------------------------
    # 3.5 Thiết kế các luồng nghiệp vụ/kỹ thuật trọng yếu
    # ------------------------------------------------------------------
    add_h2(doc, "3.5. Thiết kế các luồng nghiệp vụ/kỹ thuật trọng yếu")

    # 3.5.1
    add_h3(doc, "3.5.1. Checkout, điều phối Saga, xử lý bù trừ và Máy trạng thái đơn hàng")
    add_para(
        doc,
        "Vì 05 CSDL tồn kho, khuyến mãi, đơn hàng, vận chuyển và thanh toán tách rời, dịch vụ order dùng "
        "Orchestration Saga thay cho 2PC: mỗi bước tiến đều có bù trừ (Bảng 3.21), kết hợp Idempotency-Key "
        "trên checkout_groups chống tạo trùng đơn. Vòng đời đơn do máy trạng thái hữu hạn kiểm soát (Hình 3.4), "
        "mỗi chuyển đổi ghi kèm order_timeline_events bằng clock_timestamp() trong cùng transaction; đơn trực "
        "tuyến quá 15 phút (Flash Sale 5 phút) tự hủy, đơn DELIVERED không khiếu nại tự hoàn tất sau 7 ngày "
        "và bắt đầu giữ tiền ký quỹ 72 giờ.",
    )
    add_styled_table(
        doc,
        headers=["Bước", "Hành động tiến (Forward)", "Dịch vụ", "Bù trừ khi lỗi (Compensation)"],
        rows=[
            ["1", "Ghi nhận (buyer_id, idempotency_key) trạng thái IN_PROGRESS", "order_db", "Đánh dấu checkout_groups.status = 'FAILED'."],
            ["2", "Tính phí vận chuyển theo khối lượng và 34 tỉnh", "shipping", "Chỉ đọc (idempotent), không cần bù trừ."],
            ["3", "Giữ tồn SKU bằng Optimistic Locking (ReserveStock)", "product", "Gọi ReleaseStock kèm stock_release_tombstones chống lặp."],
            ["4", "Giữ suất Flash Sale, mã giảm giá và xu (Lua Redis)", "promotion", "Gọi ReleasePromotion trả suất, mã giảm giá và xu."],
            ["5", "Lưu orders, order_items và outbox_events (order.created)", "order_db", "Chuyển orders.status = 'CANCELLED' nếu bước thanh toán lỗi."],
            ["6", "Tạo thanh toán COD/VietQR/Ví ZaloPay (CreatePayment)", "payment", "Gọi CancelPayment; Expiry Worker tự hủy khi quá hạn."],
        ],
        col_widths=[1.1, 5.5, 2.2, 7.2],
        table_num="3.21",
        caption="Ma trận bước tiến và bù trừ của Checkout Saga",
        font_size=10.0,
        align_cols=["C", "L", "C", "L"],
    )
    add_diagram(
        doc,
        fig_key="fig_3_4_order_statemachine",
        fig_num="3.4",
        caption="Máy trạng thái vòng đời đơn hàng và quy trình trả hàng/hoàn tiền trên dịch vụ order",
        width_cm=15.6,
    )

    # 3.5.2
    add_h3(doc, "3.5.2. Tồn kho, biến thể SKU và Flash Sale nguyên tử")
    add_para(
        doc,
        "Tranh chấp tồn kho xử lý hai tầng: (1) trên product_db, bảng skus tách flash_sale_reserved_stock với "
        "ràng buộc reserved_stock + flash_sale_reserved_stock <= stock và cập nhật lạc quan (WHERE id = $2 AND "
        "version = $3 AND (stock - reserved_stock - flash_sale_reserved_stock) >= $1); (2) trên promotion, Lua "
        "script reserve_atomic.lua chạy đơn luồng trên Redis kiểm tra và trừ nguyên tử suất Flash Sale, lượt/"
        "ngân sách mã giảm giá và hạn mức giảm giá cửa hàng. Kiểm thử "
        "TestFlashSale_1000Concurrent_100Slots_ExactNoOversell (1.000 yêu cầu/100 suất) bán đúng 100 suất.",
    )
    add_code_block(
        doc,
        "-- Trích rút gọn services/promotion/internal/lua/reserve_atomic.lua (Flash Sale)\n"
        "if redis.call('GET', resKey) then return {'ALREADY_RESERVED'} end\n"
        "local rem = tonumber(redis.call('GET', remKey))\n"
        "if rem == nil or rem < qty then return {'ERR', 'FLASH_SOLD_OUT'} end\n"
        "if (tonumber(redis.call('GET', userKey) or '0') + qty) > per_user_limit then\n"
        "  return {'ERR', 'FLASH_USER_LIMIT_EXCEEDED'} end\n"
        "redis.call('DECRBY', remKey, qty); redis.call('INCRBY', userKey, qty)\n"
        "redis.call('SET', resKey, payload)",
        caption="Trích rút gọn Lua script giữ suất Flash Sale nguyên tử trên Redis",
    )

    # 3.5.3
    add_h3(doc, "3.5.3. Thanh toán, Webhook an toàn, Sổ cái ghi kép và Hoàn tiền (Rust)")
    add_para(
        doc,
        "Dịch vụ payment (Rust) dùng số nguyên i64 VND, cấm số thực f64. Webhook có 04 lớp bảo vệ: HMAC-SHA256 "
        "thời gian hằng, chống phát lại lệch quá 300 giây, UNIQUE(provider_tx_id) trên webhook_events và "
        "Config::validate() từ chối khởi động ở APP_ENV=production nếu thiếu/còn khóa mẫu. Mọi biến động ghi "
        "sổ cái kép thỏa SUM(debit_vnd) = SUM(credit_vnd) (ví dụ đơn VietQR 1.000.000₫, hoa hồng 5% ở Bảng 3.22).",
    )
    add_styled_table(
        doc,
        headers=["Giai đoạn", "Tài khoản kế toán", "Nợ (VND)", "Có (VND)", "Ý nghĩa kế toán"],
        rows=[
            ["1. Webhook VietQR", "gateway_clearing\nescrow_liability", "1.000.000\n0", "0\n1.000.000", "Tiền về cổng; nền tảng ghi nhận nghĩa vụ giữ hộ."],
            ["2. Đơn COMPLETED", "escrow_liability\nplatform_fee_revenue\nseller_pending:{shop}", "1.000.000\n0\n0", "0\n50.000\n950.000", "Trích hoa hồng nền tảng 5%; phần còn lại giữ chờ 72 giờ."],
            ["3. Hết 72 giờ", "seller_pending:{shop}\nseller_available:{shop}", "950.000\n0", "0\n950.000", "Chuyển sang số dư khả dụng để người bán rút."],
            ["4. Rút & duyệt chi", "seller_available:{shop}\nseller_payout_hold:{shop}\nseller_payout_hold:{shop}\ngateway_clearing", "950.000\n0\n950.000\n0", "0\n950.000\n0\n950.000", "Khóa tiền khi tạo lệnh; duyệt thì chi, từ chối thì trả lại seller_available."],
        ],
        col_widths=[2.7, 4.4, 2.0, 2.0, 4.9],
        table_num="3.22",
        caption="Ví dụ định khoản sổ cái ghi kép cho đơn VietQR 1.000.000 VND",
        font_size=9.5,
        align_cols=["L", "L", "R", "R", "L"],
    )
    add_bullet(
        doc,
        "Đơn trả trước có phụ phí đổi địa chỉ (address-surcharge:<id>) đóng băng kế hoạch hoàn theo từng giao "
        "dịch vào return_requests.refund_legs_json hoặc orders.compensation_refund_legs_json kèm khóa idempotency "
        "từng khoản, chờ các lệnh hoàn thủ công đang mở tất toán mới chốt REFUNDED. Phụ phí của yêu cầu đổi địa "
        "chỉ bị hủy (ABORTED) được watchdog hoàn tới khi order_address_changes.surcharge_refund_done = TRUE. "
        "Ngưỡng phê duyệt 2 người tính theo tổng thao tác (operation_total_vnd) và cộng dồn 24 giờ trên cả giao "
        "dịch gốc lẫn phụ phí cùng đơn.",
        bold_prefix="Hoàn tiền từng khoản và phụ phí đổi địa chỉ: ",
    )
    add_bullet(
        doc,
        "Phí trả hàng khách chịu ghi nhận ngay khi vào REFUNDING để khóa trần hoàn; ở trả hàng một phần có phí "
        "vượt giá trị món trả, buyer_fee_withheld_vnd giới hạn phần trừ ký quỹ, phần chênh hạch toán về nền tảng. "
        "Hoàn tiền sau quyết toán cho đơn đã giải ngân (released) trừ seller_available trước seller_pending; phần "
        "thiếu ghi công nợ seller_fee_receivable:{shop}. GetSellerBalance trả withdrawable_vnd = max(0, "
        "seller_available - seller_fee_receivable); hệ thống chặn tạo lệnh rút vượt mức này và chặn duyệt chi trả "
        "đang chờ (409 PAYOUT_BLOCKED_BY_FEE_DEBT) nếu nợ phí vượt số dư khả dụng.",
        bold_prefix="Phí trả hàng, thứ tự trừ sau quyết toán và công nợ rút tiền: ",
    )

    # 3.5.4
    add_h3(doc, "3.5.4. Transactional Outbox, Idempotency và xử lý message lỗi (DLQ)")
    add_para(
        doc,
        "08 dịch vụ phát sự kiện (user, product, promotion, order, payment, shipping, chat, assistant) dùng "
        "Transactional Outbox kết hợp Idempotent Consumer và DLQ (Hình 3.5): chèn nghiệp vụ và outbox_events "
        "(kèm traceparent) trong cùng 1 transaction PostgreSQL; Outbox Relay dùng SELECT ... FOR UPDATE SKIP "
        "LOCKED có lease claimed_until đẩy lên NEXUSMART kèm Nats-Msg-Id = event.id (cửa sổ khử trùng 2 phút); "
        "consumer lưu event_id vào processed_events (payment dùng processed_nats_events) trong cùng transaction; "
        "thông điệp lỗi quá lượt thử lại vào NEXUSMART_DLQ và dead_letter_events (notification che OTP/PII).",
    )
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
        "Mỗi cửa hàng sở hữu website cửa hàng độc lập theo tên miền (Hình 3.6). Middleware Next.js xóa header "
        "x-site-* từ client và phân nhánh theo Host: host gốc (nexusmartai.store trên vận hành, "
        "nexusmart.localhost cục bộ) phục vụ giới thiệu, danh sách cửa hàng, /seller/*, /admin/*; subdomain hoặc "
        "tên miền riêng đã xác minh phân giải sang shop_id và định tuyến vào (site)/s/[host] (chặn /seller, "
        "/admin bằng 404). Tra cứu website theo Host và dữ liệu thương mại ngắn hạn dùng no-store để phản ánh "
        "ngay bản vừa xuất bản hoặc khôi phục.",
    )
    add_diagram(
        doc,
        fig_key="fig_3_5_multitenant_host",
        fig_num="3.6",
        caption="Cơ chế phân giải HTTP Host, cô lập phiên/dữ liệu đa cửa hàng và xuất bản Theme JSON v2",
        width_cm=15.6,
    )
    add_para(
        doc,
        "Hệ thống dùng Declarative Theme JSON v2 (ADR-0001: ≤ 128 KiB, độ sâu ≤ 8, chặn XSS/SVG/SSRF, tương phản "
        "WCAG ≥ 4,5:1) với 08 mẫu dựng sẵn phủ 05 nhóm trang (Bảng 3.23). Tông sáng/tối, màu chữ chính, bo góc "
        "và mật độ đi theo mẫu; người bán chỉnh màu nhấn (tự chọn màu chữ tương phản ≥ 4,5:1), 05 phông Google "
        "(Inter, Plus Jakarta Sans, Work Sans, Be Vietnam Pro, IBM Plex Sans), thương hiệu, khối/thành phần, điều "
        "hướng và tối ưu tìm kiếm. Trình chỉnh sửa giao diện (/seller/site/**) gồm các tab Mẫu, Tùy chỉnh (mở "
        "thẳng khi đã có website), Điều hướng, Tối ưu tìm kiếm, Tên miền, Phiên bản và mã JSON: hỗ trợ chọn khối "
        "trên khung xem trước dữ liệu thật, kéo thả sắp xếp, hộp chọn khối có hình phác, hoàn tác/làm lại 50 "
        "bước, hoàn tác đổi mẫu, cảnh báo rời trang và báo lỗi bản nháp ngay trong hộp thoại Xuất bản/Khôi phục.",
    )
    add_styled_table(
        doc,
        headers=["STT", "Mã mẫu (tên hiển thị)", "Tông nền", "Danh mục & đặc trưng bố cục"],
        rows=[
            ["1", "minimal-fashion (Thời trang tối giản)", "Sáng", "Thời trang: ảnh đứng giữa, chữ gọn, lưới 3 cột so le độ cao."],
            ["2", "editorial (Tạp chí Editorial)", "Sáng", "Biên tập: đầu trang tạp chí căn giữa, tiêu đề chồng ảnh lệch tầng."],
            ["3", "dense-grid (Lưới dày hiệu suất)", "Sáng", "Bán lẻ nhanh: ô tìm kiếm lớn đầu trang, bộ lọc cố định, lưới 5 cột."],
            ["4", "craft-atelier (Xưởng thủ công)", "Sáng", "Xưởng sản xuất: ảnh tràn màn, chữ góc dưới trái, dải công đoạn."],
            ["5", "sport-active (Thể thao năng động)", "Tối", "Thể thao: nền tối, tiêu đề kiểu áp phích, ảnh cắt chéo mở theo cuộn."],
            ["6", "luxury-maison (Cao cấp Maison)", "Tối", "Cao cấp: ảnh đóng khung khoảng trống rộng, lưới 2 cột lớn."],
            ["7", "one-page-launch (Một trang ra mắt)", "Sáng", "Ra mắt sản phẩm: 1 sản phẩm giữ giữa màn, 3 chặng cuộn, nút mua cố định."],
            ["8", "multi-sku-catalog (Danh mục nhiều SKU)", "Sáng", "Kho sỉ & đa biến thể: danh sách theo hàng kèm bảng SKU đặt nhanh."],
        ],
        col_widths=[1.0, 4.6, 1.8, 8.6],
        table_num="3.23",
        caption="08 mẫu giao diện Declarative Theme JSON v2 (templateCatalog.ts)",
        font_size=10.0,
        align_cols=["C", "L", "C", "L"],
    )

    # ------------------------------------------------------------------
    # 3.7 Thiết kế trợ lý AI/RAG và kiểm soát quyền công cụ
    # ------------------------------------------------------------------
    add_h2(doc, "3.7. Thiết kế trợ lý AI/RAG và kiểm soát quyền công cụ")
    add_para(
        doc,
        "Trợ lý AI (services/assistant) xử lý 03 rủi ro: bịa thông tin, lộ dữ liệu chéo cửa hàng và prompt "
        "injection. Tầng RAG gọi gRPC HybridSearch và SimilarProducts của search theo shop_id từ Host (Meilisearch "
        "+ pgvector 1536 chiều, gộp RRF k = 60); tra cứu chính sách kết hợp 03 nguồn: chính sách nền tảng, chính "
        "sách đã xuất bản của cửa hàng (đệm 60 giây có trần kích thước) và tối đa 30 câu hỏi thường gặp của cửa "
        "hàng (fail-closed về chính sách nền tảng nếu tắt nội dung riêng). Trang cài đặt /seller/assistant "
        "(assistant_shop_profiles, assistant_shop_knowledge) cho phép chỉnh tên (≤ 30 ký tự), lời chào (≤ 300 "
        "ký tự), giọng Trang trọng/Thân thiện, câu gợi ý, câu hỏi thường gặp, chủ đề chuyển nhân viên, giờ làm việc từ chat, "
        "lịch sử 30 ngày và khung hỏi thử (is_preview) tách khỏi số liệu thật. Công cụ chạy bằng JWT người dùng "
        "(Bảng 3.24).",
    )
    add_styled_table(
        doc,
        headers=["Tên công cụ", "Đối tượng", "Ủy quyền & Ràng buộc an toàn"],
        rows=[
            ["search_products", "Khách / Mua", "Gọi search cố định shop_id theo Host; không tra được cửa hàng khác."],
            ["search_policies", "Khách / Mua", "Tra chính sách nền tảng, chính sách đã xuất bản và câu hỏi thường gặp cửa hàng; trích nguồn."],
            ["list_vouchers", "Khách / Mua", "Liệt kê tối đa 8 mã giảm giá đang chạy của cửa hàng và điều kiện theo giỏ."],
            ["get_order_status", "Người mua", "Chuyển tiếp JWT người mua; order kiểm tra buyer_id và shop_id (chống BOLA)."],
            ["add_to_cart", "Người mua", "Chỉ đọc: kiểm SKU/tồn và trả thẻ xác nhận để khách tự chọn; không đặt/thanh toán."],
            ["handoff_to_agent", "Khách / Mua", "Hiện nút \"Chuyển cho nhân viên\"; chỉ tạo phiếu (#HT-...) khi khách xác nhận."],
            ["get_seller_report", "Người bán", "Chỉ bật khi người bán ở đúng website cửa hàng mình (sellerShop == siteShop)."],
        ],
        col_widths=[3.2, 2.3, 10.5],
        table_num="3.24",
        caption="07 công cụ của Trợ lý AI và kiểm soát quyền (services/assistant)",
        font_size=10.0,
        align_cols=["L", "L", "L"],
    )
    add_para(
        doc,
        "Guardrail dùng chung bộ chuẩn hóa ký tự ẩn guardrail.StripInvisible cho 04 lớp: (1) lọc đầu vào chống "
        "prompt injection trực tiếp (kể cả ký tự ẩn, đảo chiều, Base64), gửi bản làm sạch cho mô hình và giữ "
        "nguyên lịch sử hội thoại; (2) cô lập dữ liệu không tin cậy (mô tả, đánh giá, hồ sơ cửa hàng lọc từ khóa "
        "cấm fail-closed, chặn thẻ < >, chuẩn hóa vai trò gợi ý trả lời Tin nhắn); (3) lọc đầu ra FilterOutput "
        "và lọc luồng streamingOutputRedactor (đệm nhìn trước 32 ký tự) che số điện thoại, JWT, khóa API và DSN "
        "kể cả khi tách đoạn SSE hoặc xen ký tự ẩn; (4) hạn mức Redis: 50.000 token/người dùng/ngày, 50.000₫/"
        "cửa hàng/ngày (áp cả cho tóm tắt đánh giá) và 500.000₫/ngày toàn hệ thống. Trên vận hành "
        "https://nexusmartai.store, Trợ lý AI chạy mô hình thật (LLM_MODE=anthropic: chính Claude Sonnet 5.5, "
        "dự phòng Claude Haiku 5.5), còn embedding chạy mock; cục bộ qua make demo chạy mock cả hai.",
    )

    # ------------------------------------------------------------------
    # 3.8 Thiết kế bảo mật, triển khai và giám sát hệ thống
    # ------------------------------------------------------------------
    add_h2(doc, "3.8. Thiết kế bảo mật, triển khai và giám sát hệ thống")
    add_para(
        doc,
        "14 Dockerfile (13 dịch vụ + web) build nhiều giai đoạn, chạy non-root (UID 10001) và không mở cổng "
        "gRPC/CSDL/broker ra Internet. Hệ thống phân tách rõ hai môi trường triển khai:",
    )
    add_bullet(
        doc,
        "Bản đang chạy tại https://nexusmartai.store dùng Docker Compose trên một máy chủ qua Cloudflare Tunnel; "
        "push main tự build, đổi bản, kiểm health và quay về bản cũ nếu lỗi. Trợ lý AI (Claude Sonnet/Haiku 5.5) "
        "và email (SMTP Resend) chạy thật; VietQR, Ví ZaloPay, GHN, GHTK, chi hộ, Cloudflare DNS và embedding "
        "chạy mock; Google OAuth tắt. Cục bộ dựng bằng make demo (docs/INSTALL.md, dùng Mailpit).",
        bold_prefix="(a) Môi trường vận hành thật (Docker Compose một máy chủ): ",
    )
    add_bullet(
        doc,
        "14 Helm chart (Hình 3.7) có mẫu HorizontalPodAutoscaler (bật sẵn cho gateway, order, search), "
        "NetworkPolicy và RollingUpdate; đã kiểm bằng helm lint --strict, kubeconform (K8s 1.31) và cụm kind, "
        "chưa chạy trên vận hành. Stack giám sát và aiops nằm trong profile obs (chạy cục bộ qua make obs-up, "
        "không chạy trên prod; tự khắc phục mặc định dry-run).",
        bold_prefix="(b) Thiết kế Kubernetes/Helm và stack giám sát/AIOps: ",
    )
    add_diagram(
        doc,
        fig_key="fig_3_7_deployment_k8s",
        fig_num="3.7",
        caption="Thiết kế sơ đồ triển khai Kubernetes/Helm (14 chart, đã kiểm bằng lint/kubeconform/kind, chưa chạy trên môi trường vận hành) và stack Observability/AIOps (profile obs)",
        width_cm=15.6,
    )

    add_styled_table(
        doc,
        headers=["Trụ cột", "Biện pháp kỹ thuật cụ thể"],
        rows=[
            [
                "Xác thực &\nphân quyền",
                "Argon2id; Ed25519 tách khóa người dùng (15 phút, chỉ user ký) và khóa SERVICE_JWT_PRIVATE_KEY riêng từng dịch vụ (1 phút, kid==service==sub, cấm khóa dev khi không bật ALLOW_DEV_KEYS). Allowlist RPC (Mục 3.4), bỏ qua metadata x-user-*. Refresh token xoay vòng theo family_id, giữ hạn trần expires_cap_at từ phiên nguồn. RBAC 6 vai trò / 56 quyền (capabilities.json, tách fees.category.write, RoleRank, phê duyệt 2 người), kiểm thu hồi Redis tại Gateway, SSE AI và WS Tin nhắn. AES-256-GCM cho tài khoản ngân hàng/khóa đối tác; trigger chặn sửa/xóa audit_logs; che số điện thoại đơn quản trị; Cache-Control: private, no-store; khóa tuần tự đổi subdomain.",
            ],
            [
                "Chống SSRF &\nbảo vệ biên",
                "Ảnh Tin nhắn: chặn IP nội bộ/đặc biệt và NAT64, giới hạn cổng 80/443, ẩn lỗi DNS/IP. Web Push: chặn dải đặc biệt (::/96, ::ffff:0:0:0/96, fec0::/10, 192.88.99.0/24), IPv6 zone ID, dấu chấm cuối và tên máy một nhãn; tách circuit breaker theo origin. Upload <= 5 MiB, chặn bom 40 MP, bucket riêng KYC; header nosniff, DENY, Content-Security-Policy, không mở CORS ở Gateway.",
            ],
            [
                "CI/CD &\nsao lưu",
                "03 workflow GitHub Actions (ci.yml, security.yml, deploy.yml) chạy tay (workflow_dispatch). backup.sh dùng pg_dump (MVCC) cho 11 CSDL, tùy chọn AES-256-CBC (PBKDF2 600.000 vòng) + HMAC-SHA256 lên SeaweedFS; restore-drill.sh kiểm SHA-256/HMAC và đối chiếu số dòng; pitr-drill.sh diễn tập PITR.",
            ],
            [
                "Quan sát &\nAIOps (obs)",
                "Chạy cục bộ (make obs-up): OTel Collector đẩy metric RED về Prometheus (slo.yml 17 recording/8 cảnh báo, assistant.yml 4/5, backup.yml 4 cảnh báo → Alertmanager → Telegram), log JSON có trace_id che PII về Loki, trace về Tempo, 5 dashboard Grafana (:3400). Dịch vụ aiops (Rust :8092) phát hiện Z-score (3,0) + EWMA (alpha 0,3, lệch 2,5), gom ngữ cảnh che PII cho RCA, tự khắc phục allowlist <= 3 lần/giờ/dịch vụ và 9 lần/giờ toàn cụm (dry_run = true, auto_remediate = false).",
            ],
        ],
        col_widths=[2.8, 13.2],
        table_num="3.25",
        caption="Tổng hợp thiết kế bảo mật, phòng vệ biên, sao lưu, giám sát và AIOps",
        font_size=10.0,
        align_cols=["L", "L"],
    )

    # ------------------------------------------------------------------
    # 3.9 Thiết kế giao diện các phân hệ chính
    # ------------------------------------------------------------------
    add_h2(doc, "3.9. Thiết kế giao diện các phân hệ chính")
    add_para(
        doc,
        "Giao diện dùng chung shadcn/ui (new-york, radix-ui) và Tailwind CSS v4 với hệ biến --ui-* (ADR-0011), "
        "tương thích cả 08 mẫu sáng/tối ở 1440 px và 390 px. 67 trang (page.tsx) chia thành 04 route group dùng "
        "slug tiếng Anh (slug cũ 308 qua legacyPaths.ts, Bảng 3.26); ảnh chụp thực tế trình bày ở Mục 4.2.",
    )
    add_styled_table(
        doc,
        headers=["Phân khu (Route group)", "Trang", "Tuyến URL đại diện", "Trọng tâm trải nghiệm"],
        rows=[
            [
                "Nền tảng & Danh sách\ncửa hàng ((shop))",
                "8",
                "/, /about, /help, /shops, /login, /register, /forgot-password, /reset-password",
                "Giới thiệu nền tảng, danh sách cửa hàng (seed có 14 cửa hàng trưng bày + 1 cửa hàng đại lý), đăng ký/đăng nhập.",
            ],
            [
                "Website cửa hàng\n((site)/s/[host])",
                "23",
                "/, /products, /products/[slug], /search, /collections/[slug], /flash-sale, /vouchers, /cart, /checkout, /orders, /track-order, /account, /policies, /pages/[slug]",
                "8 mẫu JSON v2, tìm kiếm lai, chọn phân loại, đặt hàng 34 tỉnh + VietQR/Ví ZaloPay (mock), đổi địa chỉ, trả/đổi hàng, Tin nhắn WS, Trợ lý AI (SSE).",
            ],
            [
                "Kênh Người Bán\n((seller))",
                "25",
                "/seller, /seller/products, /seller/orders, /seller/returns, /seller/promotions, /seller/finance, /seller/site, /seller/chat, /seller/assistant, /seller/ai-reports, /seller/customers, /seller/profile",
                "12 mục menu: nhập CSV, xử lý đơn/in phiếu vận đơn PDF, Thiết kế website (trực quan ↔ JSON, tên miền), cài đặt Trợ lý AI và Báo cáo AI, số dư có thể rút.",
            ],
            [
                "Trang quản trị\n((admin), 6 vai trò)",
                "11",
                "/admin, /admin/shops, /admin/moderation, /admin/sites, /admin/flash-sale, /admin/reconciliation, /admin/disputes, /admin/support, /admin/settings, /admin/policies, /admin/audit-log",
                "Menu theo quyền: duyệt KYC, kiểm duyệt sản phẩm, đối soát và sổ cái, khiếu nại, phiếu hỗ trợ, chính sách/kiểm soát AI, cài đặt nền tảng, nhật ký hoạt động.",
            ],
        ],
        col_widths=[3.1, 1.2, 5.2, 6.5],
        table_num="3.26",
        caption="Phân nhóm 67 trang (page.tsx) của ứng dụng web NexusMart theo route group",
        font_size=10.0,
        align_cols=["L", "C", "L", "L"],
    )

    add_callout(
        doc,
        "Tóm lược Chương III",
        [
            "Chương III trình bày thiết kế kỹ thuật của NexusMart gồm 13 dịch vụ backend (Go/Rust), ứng dụng web "
            "Next.js (67 trang, 263 BFF route), 11 CSDL tách biệt (137 migration SQL) và 11 hợp đồng Protobuf "
            "(293 RPC). Các cơ chế trọng yếu bao gồm Checkout Saga, Flash Sale bằng Lua Redis, sổ cái ghi kép kèm "
            "hoàn tiền từng khoản và kiểm soát nợ phí, Outbox/DLQ, website cửa hàng theo Host (8 mẫu JSON v2) và "
            "Trợ lý AI/RAG (7 công cụ, guardrail chuẩn hóa ký tự ẩn). Thiết kế bảo mật nhiều lớp đi kèm phân biệt "
            "rõ môi trường vận hành Docker Compose một máy chủ với thiết kế Kubernetes/Helm (14 chart) và stack "
            "giám sát/AIOps chạy cục bộ.",
        ],
    )
