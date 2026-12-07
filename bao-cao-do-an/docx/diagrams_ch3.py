"""
Định nghĩa 7 sơ đồ SVG cho Chương III (Kiến trúc, Component, Domain ERD,
State Machine, Multi-tenant Host, Outbox/DLQ, Deployment 3D K8s)
theo đúng bảng màu & phong cách Visual Paradigm từ 'Demo quyển đồ án (1).docx'.
"""

from diagram_lib import (
    ACT_BLUE,
    INK,
    PASTEL_BLUE,
    PASTEL_GREEN,
    PASTEL_ROSE,
    PASTEL_YELLOW,
    VP_BLUE,
    VP_YELLOW,
    activity_end,
    activity_start,
    arch_box,
    connector,
    multiline_text,
    polyline_connector,
    svg_wrap,
    uml_artifact,
    uml_class_box,
    uml_component,
    uml_node_3d,
    uml_package,
)


def fig_3_1_arch_overview() -> str:
    """Hình 3.1: Kiến trúc tổng thể hệ thống NexusMart (phong cách pastel image19/20)."""
    w, h = 1190, 745
    p = []

    # Tier 1: Client -> Web BFF -> Gateway
    p.append(arch_box(30, 30, 210, 86, ["Trình duyệt / Client"], ["Storefront · /seller · /admin"], fill=PASTEL_BLUE))
    p.append(arch_box(310, 30, 320, 86, ["Web Frontend & BFF (Next.js 15)"], ["64 trang · 219 BFF route · Cookie HttpOnly"], fill=PASTEL_BLUE))
    p.append(arch_box(720, 30, 410, 86, ["API Gateway (Go 1.22 — :8080 / :28080)"], ["REST · SSE · WS Proxy · JWT Ed25519 · RBAC · RateLimit"], fill=PASTEL_BLUE))

    p.append(polyline_connector([(240, 73), (310, 73)], dashed=True, label="HTTPS :3300", label_pos=(275, 62)))
    p.append(polyline_connector([(630, 73), (720, 73)], dashed=True, label="Mạng bff", label_pos=(675, 62)))

    # Tier 2 container: 11 Microservices + AIOps
    p.append(f'<rect x="30" y="156" width="1100" height="295" fill="#FFFFFF" stroke="{INK}" stroke-width="1.6"/>')
    p.append(f'<text x="580" y="182" text-anchor="middle" font-size="14.5" font-weight="700" fill="{INK}">Tầng Dịch vụ Nghiệp vụ (11 Microservices gRPC :50051–:50061 &amp; AIOps Rust :8092)</text>')

    row1 = [
        (50, "user (Go)", ["Auth · Ed25519 · RBAC", "Sites · Templates"]),
        (230, "product (Go)", ["Catalog · SKU Lock", "CSV · Outbox"]),
        (410, "cart (Go)", ["Giỏ hàng Redis", "Cô lập theo shop"]),
        (590, "promotion (Go)", ["Voucher · Xu", "Flash Sale Lua"]),
        (770, "order (Go)", ["Checkout Saga", "Đổi trả · Watchdog"]),
        (950, "payment (Rust)", ["Sổ cái kép VND", "VietQR · ZaloPay"]),
    ]
    for x, title, subs in row1:
        fill = PASTEL_YELLOW if "Rust" in title else PASTEL_BLUE
        p.append(arch_box(x, 200, 162, 92, [title], subs, fill=fill, title_size=12.5, sub_size=10.8))

    row2 = [
        (50, "shipping (Go)", ["GHN · GHTK · Mock", "34 tỉnh · PDF A6"]),
        (230, "notification (Go)", ["Email OTP · Alert", "In-app · DLQ"]),
        (410, "search (Go)", ["Meilisearch +", "pgvector RRF"]),
        (590, "chat (Go)", ["WebSocket · Ticket", "Pub/Sub · Outbox"]),
        (770, "assistant (Go)", ["RAG · 6 Tools JWT", "Guardrail · CSKH"]),
        (950, "aiops (Rust)", ["z-score · EWMA", "RCA · Dry-run"]),
    ]
    for x, title, subs in row2:
        fill = PASTEL_YELLOW if ("assistant" in title or "aiops" in title) else PASTEL_BLUE
        p.append(arch_box(x, 322, 162, 92, [title], subs, fill=fill, title_size=12.5, sub_size=10.8))

    p.append(polyline_connector([(925, 116), (925, 156)], dashed=True, label="gRPC nội bộ (0 cổng public)", label_pos=(1018, 141)))

    # Tier 3: Data & Messaging + Observability
    p.append(arch_box(30, 495, 250, 96, ["PostgreSQL 16 (9 DB)"], ["Database-per-Service", "104 migrations · Outbox"], fill=PASTEL_GREEN))
    p.append(arch_box(300, 495, 220, 96, ["Search Storage"], ["pgvector HNSW (search_db)", "Meilisearch v1.58"], fill=PASTEL_GREEN))
    p.append(arch_box(540, 495, 185, 96, ["Redis 7"], ["Cart · Lua · Pub/Sub", "RateLimit · OTP · Quota"], fill=PASTEL_GREEN))
    p.append(arch_box(745, 495, 185, 96, ["NATS JetStream"], ["NEXUSMART (8 subj)", "NEXUSMART_DLQ"], fill=PASTEL_GREEN))
    p.append(arch_box(950, 495, 180, 96, ["SeaweedFS & Mail"], ["S3 Media Storage", "Mailpit / SMTP"], fill=PASTEL_GREEN))

    for tx in [155, 410, 632, 837, 1040]:
        p.append(polyline_connector([(tx, 451), (tx, 495)], dashed=True))

    # Tier 4: Observability bar
    p.append(
        arch_box(
            30,
            622,
            1100,
            72,
            ["Stack Observability (profile: obs) — OpenTelemetry Collector → Prometheus (24 SLO) · Loki (JSON Log) · Tempo (Trace) · Grafana (4 Dashboard) · Alertmanager → Telegram Relay"],
            [],
            fill=PASTEL_YELLOW,
            show_glyph=False,
            title_size=12.0,
        )
    )
    p.append(polyline_connector([(1112, 368), (1152, 368), (1152, 658), (1130, 658)], dashed=True, label="Prom/Loki", label_pos=(1156, 476)))

    p.append(
        multiline_text(
            580,
            718,
            ["Màu xanh dương: Tầng ứng dụng & nghiệp vụ (Go/Next.js) · Màu xanh lá: Hạ tầng lưu trữ & Broker · Màu vàng: Phân hệ Rust (Payment/AIOps), Trợ lý AI & Giám sát"],
            font_size=11.5,
            fill=INK,
        )
    )
    return svg_wrap(w, h, "\n".join(p))


def fig_3_2_component_diagram() -> str:
    """Hình 3.2: Biểu đồ Thành phần (Component Diagram — phong cách image28.png)."""
    w, h = 1180, 620
    p = []

    # Package 1: Frontend
    p.append(uml_package(20, 20, 250, 560, "Web Frontend & BFF", fill=VP_BLUE, tab_w=110))
    p.append(uml_component(42, 86, 206, 78, ["Storefront Multi-tenant", "(8 mẫu JSON v2)"]))
    p.append(uml_component(42, 194, 206, 78, ["Kênh Người Bán", "& Site Studio"]))
    p.append(uml_component(42, 302, 206, 78, ["Trang Quản Trị", "(RBAC 6 vai trò)"]))
    p.append(uml_component(42, 410, 206, 78, ["Lớp BFF API", "(219 route · HttpOnly)"]))

    # Package 2: Backend Microservices
    p.append(uml_package(320, 20, 560, 560, "Backend Services (Go & Rust)", fill=VP_BLUE, tab_w=160))
    p.append(uml_component(344, 86, 162, 80, ["API Gateway", "(REST/SSE/WS)"]))
    p.append(uml_component(536, 86, 152, 72, ["User & Site", "Service"]))
    p.append(uml_component(708, 86, 152, 72, ["Product & Search", "Services"]))

    p.append(uml_component(536, 192, 152, 72, ["Cart & Promotion", "Services"]))
    p.append(uml_component(708, 192, 152, 72, ["Order Saga", "Service"]))

    p.append(uml_component(536, 298, 152, 72, ["Payment Service", "(Rust Ledger)"], fill=VP_YELLOW))
    p.append(uml_component(708, 298, 152, 72, ["Shipping Service", "(GHN / GHTK)"]))

    p.append(uml_component(344, 340, 162, 78, ["Chat Realtime", "(WS + Pub/Sub)"]))
    p.append(uml_component(536, 404, 152, 72, ["AI Assistant", "(RAG / Guardrail)"], fill=VP_YELLOW))
    p.append(uml_component(708, 404, 152, 72, ["Notification", "Service"]))
    p.append(uml_component(344, 468, 162, 72, ["AIOps Engine", "(Rust Z-score)"], fill=VP_YELLOW))

    # Package 3: Data & External
    p.append(uml_package(930, 20, 230, 560, "Data & External", fill=VP_BLUE, tab_w=110))
    p.append(uml_component(950, 86, 190, 72, ["PostgreSQL 16", "(9 DB + pgvector)"]))
    p.append(uml_component(950, 186, 190, 68, ["Redis 7 &", "Meilisearch"]))
    p.append(uml_component(950, 282, 190, 68, ["NATS JetStream", "(NEXUSMART + DLQ)"]))
    p.append(uml_component(950, 378, 190, 68, ["SeaweedFS S3", "& Mailpit/SMTP"]))
    p.append(uml_component(950, 474, 190, 74, ["Payment / Carrier", "/ LLM APIs"], fill=VP_YELLOW))

    # Connectors
    p.append(polyline_connector([(248, 449), (295, 449), (295, 126), (344, 126)], dashed=True, label="HTTPS", label_pos=(295, 112)))
    p.append(polyline_connector([(248, 125), (282, 125), (282, 435), (248, 435)], dashed=True))
    p.append(polyline_connector([(506, 122), (536, 122)], dashed=True))
    p.append(polyline_connector([(506, 140), (520, 140), (520, 228), (536, 228)], dashed=True))
    p.append(polyline_connector([(425, 166), (425, 340)], dashed=True, label="WS/SSE", label_pos=(455, 255)))
    p.append(polyline_connector([(688, 228), (708, 228)], dashed=True))
    p.append(polyline_connector([(784, 264), (784, 298)], dashed=True))
    p.append(polyline_connector([(708, 334), (688, 334)], dashed=True))
    p.append(polyline_connector([(860, 122), (950, 122)], dashed=True, label="SQL", label_pos=(905, 114)))
    p.append(polyline_connector([(860, 228), (905, 228), (905, 316), (950, 316)], dashed=True, label="NATS", label_pos=(905, 272)))
    p.append(polyline_connector([(860, 440), (905, 440), (905, 332), (950, 332)], dashed=True))
    p.append(polyline_connector([(688, 440), (708, 440)], dashed=True))
    p.append(polyline_connector([(860, 334), (918, 334), (918, 510), (950, 510)], dashed=True, label="HTTPS", label_pos=(918, 466)))

    return svg_wrap(w, h, "\n".join(p))


def fig_3_3_domain_erd() -> str:
    """Hình 3.3: Mô hình lớp miền & quan hệ dữ liệu lõi liên phân hệ (phong cách image2.png)."""
    w, h = 1180, 740
    p = []

    boxes = [
        ("user", 30, 30, 210, "User (user_db)", ["-id: UUID <<PK>>", "-email: TEXT <<UK>>", "-phone: TEXT", "-password_hash: TEXT", "-role: TEXT (6 roles)", "-status: TEXT", "-shop_id: UUID"]),
        ("shop", 30, 240, 210, "Shop & Site (user_db)", ["-id: UUID <<PK>>", "-owner_user_id: UUID", "-slug: TEXT <<UK>>", "-status: TEXT", "-subdomain: TEXT", "-primary_host: TEXT", "-draft_config: JSONB"]),
        ("sess", 30, 460, 210, "RefreshToken (user_db)", ["-id: UUID <<PK>>", "-user_id: UUID <<FK>>", "-family_id: UUID", "-token_hash: TEXT <<UK>>", "-expires_at: TIMESTAMPTZ", "-revoked_at: TIMESTAMPTZ"]),
        ("prod", 320, 30, 225, "Product & SKU (product_db)", ["-product_id: TEXT <<PK>>", "-shop_id: TEXT", "-category_id: TEXT <<FK>>", "-sku_id: TEXT <<PK>>", "-price_vnd: BIGINT", "-stock / reserved: INT", "-version: INT (Lock)"]),
        ("promo", 320, 260, 225, "Voucher & FlashSale (promo)", ["-voucher_id: TEXT <<PK>>", "-code: TEXT <<UK>>", "-scope: PLATFORM|SHOP", "-flash_sale_id: TEXT", "-flash_price_vnd: BIGINT", "-total_slots: INT"]),
        ("ord", 620, 30, 235, "Order & Group (order_db)", ["-checkout_group_id: TEXT", "-idempotency_key: TEXT", "-order_id: TEXT <<PK>>", "-order_code: TEXT <<UK>>", "-buyer_id / shop_id: TEXT", "-total_vnd: BIGINT", "-status: StateMachine"]),
        ("ret", 620, 260, 235, "Return & Complaint (order)", ["-return_id: TEXT <<PK>>", "-order_id: TEXT <<FK>>", "-status: PENDING..REFUNDED", "-complaint_id: TEXT", "-decision: REFUND|DISMISS"]),
        ("pay", 925, 30, 225, "Payment (payment_db)", ["-id: UUID <<PK>>", "-order_group_id: TEXT", "-method: COD|VIETQR|ZLP", "-amount_vnd: BIGINT", "-status: PENDING|PAID", "-provider_tx_id: <<UK>>"]),
        ("led", 925, 250, 225, "LedgerEntry (payment_db)", ["-transaction_id: UUID", "-account_id: TEXT <<FK>>", "-debit_vnd: BIGINT >=0", "-credit_vnd: BIGINT >=0", "-CHECK SUM(D)==SUM(C)"]),
        ("ship", 620, 470, 235, "Shipment (shipping_db)", ["-id: UUID <<PK>>", "-order_id: TEXT", "-carrier_code: GHN|GHTK", "-tracking_code: TEXT", "-direction: FWD|RETURN", "-status: TEXT"]),
        ("chat", 320, 480, 225, "Chat & Outbox (chat_db)", ["-conversation_id: UUID", "-buyer_id / shop_id", "-message_seq: BIGSERIAL", "-outbox_event_id: UUID", "-event_type: TEXT"]),
        ("ai", 925, 470, 225, "HandoffTicket (assistant)", ["-id: TEXT <<PK>>", "-user_id / shop_id", "-conversation_id: TEXT", "-status: OPEN..RESOLVED", "-summary: TEXT", "-assigned_to: TEXT"]),
    ]

    pos = {}
    for key, x, y, bw, title, attrs in boxes:
        fill = VP_YELLOW if key in ("pay", "led", "ai") else VP_BLUE
        svg_str, bh = uml_class_box(x, y, bw, title, attrs, fill=fill)
        p.append(svg_str)
        pos[key] = (x, y, bw, bh)

    # Relationships (logical references across DBs shown dashed, same-DB FK solid)
    def link(k1, k2, lbl1, lbl2, dashed=True):
        x1, y1, w1, h1 = pos[k1]
        x2, y2, w2, h2 = pos[k2]
        if abs(x1 - x2) < 50:
            p.append(connector(x1 + w1 / 2, y1 + h1, x2 + w2 / 2, y2, dashed=dashed))
            p.append(multiline_text(x1 + w1 / 2 + 16, y1 + h1 + 12, [lbl1], font_size=10.5))
            p.append(multiline_text(x2 + w2 / 2 + 16, y2 - 10, [lbl2], font_size=10.5))
        else:
            p.append(connector(x1 + w1, y1 + h1 / 2, x2, y2 + h2 / 2, dashed=dashed))
            p.append(multiline_text(x1 + w1 + 16, y1 + h1 / 2 - 10, [lbl1], font_size=10.5))
            p.append(multiline_text(x2 - 18, y2 + h2 / 2 - 10, [lbl2], font_size=10.5))

    link("user", "shop", "1", "0..1", dashed=False)
    link("shop", "sess", "", "", dashed=True)
    link("shop", "prod", "1", "0..*", dashed=True)
    link("prod", "ord", "1..*", "0..*", dashed=True)
    link("promo", "ord", "0..*", "0..*", dashed=True)
    link("ord", "ret", "1", "0..1", dashed=False)
    link("ret", "ship", "1", "0..2", dashed=True)
    link("ord", "pay", "1..*", "1", dashed=True)
    link("pay", "led", "1", "2..*", dashed=False)
    link("chat", "ship", "", "", dashed=True)
    link("ship", "ai", "", "", dashed=True)

    p.append(multiline_text(590, 712, ["Nét liền: Khóa ngoại (FK) cùng CSDL · Nét đứt: Tham chiếu định danh logic giữa các Microservice (Database-per-Service, không JOIN chéo DB)"], font_size=11.5, fill=INK))
    return svg_wrap(w, h, "\n".join(p))


def fig_3_4_order_statemachine() -> str:
    """Hình 3.4: Máy trạng thái đơn hàng (Order State Machine) và nhánh Đổi trả."""
    w, h = 1100, 440
    p = []

    def state_box(cx, cy, bw, bh, title, sub="", fill=ACT_BLUE):
        p.append(f'<rect x="{cx - bw/2:.1f}" y="{cy - bh/2:.1f}" width="{bw:.1f}" height="{bh:.1f}" rx="12" ry="12" fill="{fill}" stroke="{INK}" stroke-width="1.4"/>')
        if sub:
            p.append(multiline_text(cx, cy - 8, [title], font_size=12.5, bold=True))
            p.append(multiline_text(cx, cy + 10, [sub], font_size=10.5))
        else:
            p.append(multiline_text(cx, cy, [title], font_size=12.5, bold=True))

    p.append(activity_start(36, 110))
    state_box(145, 110, 140, 52, "PENDING", "Chờ thanh toán", fill=VP_YELLOW)
    state_box(385, 110, 152, 52, "CONFIRMED", "COD / Đã thanh toán", fill=ACT_BLUE)
    state_box(620, 110, 152, 52, "PREPARING", "Người bán đóng gói", fill=ACT_BLUE)
    state_box(855, 110, 150, 52, "SHIPPING", "Hãng đang giao", fill=ACT_BLUE)
    state_box(855, 250, 150, 52, "DELIVERED", "Giao thành công", fill=PASTEL_GREEN)
    state_box(585, 365, 165, 52, "COMPLETED", "Hoàn tất · Cộng xu", fill=PASTEL_GREEN)
    state_box(145, 280, 152, 52, "CANCELLED", "Hủy · Trả tồn/voucher", fill=PASTEL_ROSE)
    state_box(855, 365, 172, 52, "RETURN_REQUESTED", "Đổi trả <= 7 ngày", fill=VP_YELLOW)
    state_box(1025, 250, 126, 52, "RETURNED", "Hoàn hàng/tiền", fill=PASTEL_ROSE)

    p.append(activity_end(410, 365))

    # Transitions
    p.append(polyline_connector([(47, 110), (75, 110)], marker_end="arrow-solid"))
    p.append(polyline_connector([(215, 110), (309, 110)], marker_end="arrow-solid", label="Paid / COD", label_pos=(262, 98)))
    p.append(polyline_connector([(461, 110), (544, 110)], marker_end="arrow-solid", label="Xác nhận", label_pos=(502, 98)))
    p.append(polyline_connector([(696, 110), (780, 110)], marker_end="arrow-solid", label="Lấy hàng", label_pos=(738, 98)))
    p.append(polyline_connector([(855, 136), (855, 224)], marker_end="arrow-solid", label="Giao OK", label_pos=(890, 180)))
    # Delivery fail -> RETURNED
    p.append(polyline_connector([(930, 110), (1025, 110), (1025, 224)], marker_end="arrow-solid", label="Giao thất bại", label_pos=(986, 98)))
    # Cancel paths
    p.append(polyline_connector([(145, 136), (145, 254)], marker_end="arrow-solid", label="Hết hạn / Hủy", label_pos=(96, 195)))
    p.append(polyline_connector([(385, 136), (385, 280), (221, 280)], marker_end="arrow-solid", label="Hủy trước lấy hàng / 48h", label_pos=(305, 268)))
    # DELIVERED -> COMPLETED or RETURN_REQUESTED
    p.append(polyline_connector([(780, 250), (585, 250), (585, 339)], marker_end="arrow-solid", label="Xác nhận / Tự động 7 ngày", label_pos=(672, 240)))
    p.append(polyline_connector([(855, 276), (855, 339)], marker_end="arrow-solid", label="Yêu cầu trả", label_pos=(812, 310)))
    p.append(polyline_connector([(941, 365), (1025, 365), (1025, 276)], marker_end="arrow-solid", label="Hoàn tiền", label_pos=(988, 355)))
    p.append(polyline_connector([(769, 365), (668, 365)], marker_end="arrow-solid", label="Đóng YC trả", label_pos=(718, 354)))
    p.append(polyline_connector([(502, 365), (422, 365)], marker_end="arrow-solid"))
    p.append(polyline_connector([(145, 306), (145, 365), (398, 365)], marker_end="arrow-solid"))

    return svg_wrap(w, h, "\n".join(p))


def fig_3_5_multitenant_host() -> str:
    """Hình 3.5: Kiến trúc Multi-tenant Storefront theo Host & Declarative Theme JSON v2."""
    w, h = 1120, 500
    p = []

    p.append(arch_box(30, 45, 225, 86, ["Host gốc nền tảng"], ["nexusmart.localhost:3300", "(shop) · /seller · /admin"], fill=PASTEL_BLUE))
    p.append(arch_box(30, 190, 225, 86, ["Subdomain Storefront"], ["bach-dang.nexusmart.localhost", "sai-gon.nexusmart.localhost"], fill=PASTEL_GREEN))
    p.append(arch_box(30, 335, 225, 86, ["Custom Domain (ACTIVE)"], ["hanoi-knit.verified.test", "(Subdomain -> 308 Redirect)"], fill=PASTEL_YELLOW))

    p.append(arch_box(330, 120, 285, 235, ["Next.js Middleware & BFF", "(web/src/middleware.ts)"], [
        "1. Xóa sạch x-site-* từ client",
        "2. Phân loại Host & tra site_id",
        "3. Chặn /seller, /admin trên site",
        "4. Cookie HttpOnly Host-Only",
        "5. Ép sales_channel=STOREFRONT",
        "   & storefront_shop_id từ Host",
    ], fill=PASTEL_BLUE, title_size=13))

    p.append(arch_box(690, 45, 395, 110, ["Site Renderer & 8 Template JSON v2"], [
        "Declarative Schema (<=128 KiB, depth <=8)",
        "5 font Google · WCAG >=4.5:1 · Chặn XSS/SSRF/SVG",
        "site_versions bất biến · Rollback tức thì",
    ], fill=PASTEL_YELLOW))

    p.append(arch_box(690, 195, 395, 100, ["API Gateway (Mạng nội bộ bff)"], [
        "172.31.250.0/28 · 0 CORS trên Gateway",
        "Kiểm tra JWT + RBAC + RateLimit Redis",
    ], fill=PASTEL_BLUE))

    p.append(arch_box(690, 335, 395, 100, ["User / Product / Search / Order Services"], [
        "Mọi truy vấn lọc cứng theo shop_id đã xác minh",
        "Cô lập hoàn toàn giỏ hàng, đơn hàng, chat & RAG AI",
    ], fill=PASTEL_GREEN))

    p.append(polyline_connector([(255, 88), (295, 88), (295, 180), (330, 180)], dashed=True))
    p.append(polyline_connector([(255, 233), (330, 233)], dashed=True))
    p.append(polyline_connector([(255, 378), (295, 378), (295, 290), (330, 290)], dashed=True))
    p.append(polyline_connector([(615, 175), (650, 175), (650, 100), (690, 100)], dashed=True, label="Rewrite", label_pos=(642, 88)))
    p.append(polyline_connector([(615, 245), (690, 245)], dashed=True, label="219 BFF", label_pos=(652, 235)))
    p.append(polyline_connector([(887, 295), (887, 335)], dashed=True, label="gRPC (shop_id)", label_pos=(945, 318)))

    p.append(multiline_text(560, 474, ["Cô lập đa cửa hàng nhiều lớp: Host Header -> Middleware -> BFF Cookie Host-Only -> Gateway -> Microservice shop_id"], font_size=11.5))
    return svg_wrap(w, h, "\n".join(p))


def fig_3_6_outbox_dlq() -> str:
    """Hình 3.6: Kiến trúc Transactional Outbox, NATS JetStream và Dead Letter Queue."""
    w, h = 1120, 440
    p = []

    p.append(arch_box(30, 75, 250, 145, ["Producer Service", "(Order/Pay/Prod/Ship/User/Chat)"], [
        "1 Transaction PostgreSQL duy nhất:",
        "• Ghi bảng nghiệp vụ",
        "• Ghi bảng outbox_events",
        "  (kèm traceparent & event_id)",
    ], fill=PASTEL_BLUE, title_size=12.5, sub_size=11))

    p.append(arch_box(335, 95, 185, 105, ["Outbox Relay Worker"], [
        "FOR UPDATE SKIP LOCKED",
        "Cấp lease & đẩy NATS",
        "Header: Nats-Msg-Id",
    ], fill=PASTEL_BLUE, title_size=12.5, sub_size=11))

    p.append(arch_box(575, 75, 215, 145, ["NATS JetStream", "Stream: NEXUSMART"], [
        "8 canonical subjects:",
        "user.> · product.> · order.>",
        "payment.> · shipment.>",
        "promotion.> · review.> · chat.>",
    ], fill=PASTEL_GREEN, title_size=12.5, sub_size=10.8))

    p.append(arch_box(845, 75, 245, 145, ["Idempotent Consumer", "(Search/Notif/Promo/Order...)"], [
        "1. Kiểm tra processed_events",
        "2. Xử lý nghiệp vụ trong TX",
        "3. Lưu event_id đã xử lý",
        "4. Gửi ACK lên JetStream",
    ], fill=PASTEL_BLUE, title_size=12.5, sub_size=11))

    p.append(arch_box(575, 285, 215, 96, ["Stream: NEXUSMART_DLQ"], [
        "Subject: dlq.>",
        "Lưu bền sự kiện lỗi quá retry",
        "Notification che OTP/PII trước lưu",
    ], fill=PASTEL_YELLOW, title_size=12.5, sub_size=10.8))

    p.append(arch_box(845, 285, 245, 96, ["Bảng dead_letter_events", "& Cảnh báo Observability"], [
        "Lưu payload + thông báo lỗi",
        "Prometheus metric + Alertmanager",
    ], fill=PASTEL_ROSE, title_size=12.5, sub_size=10.8))

    p.append(polyline_connector([(280, 148), (335, 148)], dashed=True, label="Poll", label_pos=(307, 136)))
    p.append(polyline_connector([(520, 148), (575, 148)], dashed=True, label="Publish", label_pos=(547, 136)))
    p.append(polyline_connector([(790, 148), (845, 148)], dashed=True, label="Deliver", label_pos=(817, 136)))
    p.append(polyline_connector([(967, 220), (967, 285)], dashed=True, label="Lỗi > max retry", label_pos=(1020, 255)))
    p.append(polyline_connector([(845, 333), (790, 333)], dashed=True, label="Đẩy DLQ", label_pos=(818, 323)))

    p.append(multiline_text(560, 414, ["Đảm bảo giao nhận At-Least-Once không mất sự kiện khi broker gián đoạn và xử lý Idempotent không trùng lặp ở đầu nhận."], font_size=11.5))
    return svg_wrap(w, h, "\n".join(p))


def fig_3_7_deployment_k8s() -> str:
    """Hình 3.7: Biểu đồ Triển khai (Deployment Diagram 3D chuẩn image29.png)."""
    w, h = 1180, 690
    p = []

    # Top: Client Device
    p.append(uml_node_3d(450, 26, 280, 108, "Client Device", fill=VP_BLUE))
    p.append(uml_node_3d(478, 68, 220, 52, "Web Browser", "<<executionEnvironment>>", depth=9, fill=VP_BLUE))

    # Middle: Kubernetes Cluster / Docker Compose Host
    p.append(uml_node_3d(30, 180, 1110, 335, "Kubernetes Cluster (Helm 14 Charts · Staging / Production · Non-root UID 10001)", fill=VP_BLUE))

    # Ingress / Edge
    p.append(uml_node_3d(54, 232, 230, 252, "Edge / Public Tier", "<<namespace: ingress>>", depth=10, fill=VP_BLUE))
    p.append(uml_artifact(70, 290, 198, 66, ["web (Next.js 15)", "Port :3300 -> :3000"]))
    p.append(uml_artifact(70, 382, 198, 74, ["gateway (Go + HPA)", "Port :28080 -> :8080"]))

    # Core Microservices
    p.append(uml_node_3d(338, 232, 420, 252, "Application Microservices Tier", "<<executionEnvironment: Pods + HPA>>", depth=10, fill=VP_BLUE))
    p.append(uml_artifact(354, 290, 184, 54, ["user · product · cart", "promotion · shipping"]))
    p.append(uml_artifact(556, 290, 184, 54, ["order · search (HPA)", "notification · chat"]))
    p.append(uml_artifact(354, 358, 184, 54, ["payment (Rust)", "Ledger · Webhook"], fill=VP_YELLOW))
    p.append(uml_artifact(556, 358, 184, 54, ["assistant (Go)", "RAG · Guardrail"], fill=VP_YELLOW))
    p.append(uml_artifact(354, 424, 386, 46, ["ConfigMap + K8s Secret (create-secrets.sh) · RollingUpdate"]))

    # Observability & AIOps
    p.append(uml_node_3d(814, 232, 296, 252, "Observability & AIOps", "<<profile: obs>>", depth=10, fill=VP_YELLOW))
    p.append(uml_artifact(830, 290, 264, 54, ["OTel · Prometheus (24 SLO)", "Loki · Tempo · Grafana (:3400)"], fill=VP_YELLOW))
    p.append(uml_artifact(830, 358, 264, 54, ["aiops (Rust :8092)", "Z-score · EWMA · RCA"], fill=VP_YELLOW))
    p.append(uml_artifact(830, 424, 264, 46, ["Alertmanager -> Telegram Relay"], fill=VP_YELLOW))

    # Bottom Data Tier nodes
    p.append(uml_node_3d(30, 565, 255, 96, "PostgreSQL 16 + pgvector", "<<statefulStorage>>", depth=10, fill=VP_BLUE))
    p.append(uml_node_3d(325, 565, 240, 96, "Redis 7 & Meilisearch", "<<cache / search>>", depth=10, fill=VP_BLUE))
    p.append(uml_node_3d(605, 565, 240, 96, "NATS JetStream", "<<messageBroker>>", depth=10, fill=VP_BLUE))
    p.append(uml_node_3d(885, 565, 255, 96, "SeaweedFS S3 & Backup", "<<objectStorage>>", depth=10, fill=VP_BLUE))

    # Connections
    p.append(polyline_connector([(590, 134), (590, 155), (169, 155), (169, 180)], marker_end="", label="HTTPS / SSE / WSS (:3300, :28080)", label_pos=(385, 148)))
    p.append(polyline_connector([(294, 360), (338, 360)], marker_end="", label="gRPC", label_pos=(316, 348)))
    p.append(polyline_connector([(768, 360), (814, 360)], marker_end="", label="OTel", label_pos=(791, 348)))
    p.append(polyline_connector([(157, 515), (157, 565)], marker_end="", label="TCP/SQL", label_pos=(192, 544)))
    p.append(polyline_connector([(445, 515), (445, 565)], marker_end="", label="Redis/HTTP", label_pos=(486, 544)))
    p.append(polyline_connector([(725, 515), (725, 565)], marker_end="", label="NATS :4222", label_pos=(766, 544)))
    p.append(polyline_connector([(1012, 515), (1012, 565)], marker_end="", label="S3 API", label_pos=(1044, 544)))

    return svg_wrap(w, h, "\n".join(p))


CH3_DIAGRAMS = {
    "fig_3_1_arch_overview": fig_3_1_arch_overview,
    "fig_3_2_component_diagram": fig_3_2_component_diagram,
    "fig_3_3_domain_erd": fig_3_3_domain_erd,
    "fig_3_4_order_statemachine": fig_3_4_order_statemachine,
    "fig_3_5_multitenant_host": fig_3_5_multitenant_host,
    "fig_3_6_outbox_dlq": fig_3_6_outbox_dlq,
    "fig_3_7_deployment_k8s": fig_3_7_deployment_k8s,
}
