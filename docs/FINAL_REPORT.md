# Báo cáo Tổng kết Hệ thống – NexusMart (`docs/FINAL_REPORT.md`)

- **Phiên bản báo cáo:** Tổng kết toàn hệ thống sau hoàn thiện Giai đoạn 6 tháng (gốc `2026-11-21` trên `phase-0b`; bổ sung đồng bộ hiện trạng nhánh `main` ngày `2026-12-07` ở Mục 4).
- **Tài liệu liên quan:** Đặc tả gốc [docs/spec.md](spec.md), Bảng đánh giá định lượng [docs/EVAL_REPORT.md](EVAL_REPORT.md), Kịch bản Demo 15 phút [docs/DEMO.md](DEMO.md), Quyết định kiến trúc Template [docs/adr/0001-site-template-format.md](adr/0001-site-template-format.md), Nhật ký lỗi liên swarm [docs/reports/issues.md](reports/issues.md).

---

## 1. Tổng quan Kiến trúc Hệ thống

NexusMart là nền tảng thương mại điện tử đa gian hàng cho phép mỗi người bán vận hành **site cửa hàng độc lập theo tên miền phụ hoặc tên miền riêng** (host isolation), đứng sau **1 API Gateway**, **11 microservice nghiệp vụ độc lập**, **1 AIOps Engine viết bằng Rust**, **1 ứng dụng Web Next.js BFF** (3 vai trò: Người mua, Người bán, Quản trị), và **stack Observability đầy đủ** (Prometheus, Alertmanager, Loki, Promtail, Tempo, Grafana, Telegram Relay).

### 1.1 Sơ đồ kiến trúc tổng thể

```mermaid
flowchart LR
    Client["Trình duyệt / Client"] -->|":3300 (Public)"| Web["Next.js Web + BFF\n(Storefront Host / Seller / Admin)"]
    Client -->|":28080 (Public)"| GW["API Gateway (Go)\nREST · SSE · WS Proxy · RBAC · Rate Limit"]
    Web -->|"HTTP nội bộ (bff net)\nCookie->JWT · W3C traceparent"| GW

    subgraph Core["11 Microservices (gRPC nội bộ 50051..50061, 0 cổng public)"]
        User["user (Go :50051)\nAuth · RBAC · Sites · Templates"]
        Product["product (Go :50052)\nCatalog · SKU Optimistic Lock · Outbox"]
        Cart["cart (Go :50053)\nGiỏ hàng Redis"]
        Promo["promotion (Go :50054)\nVoucher · Xu · Flash Sale Lua"]
        Order["order (Go :50055)\nOrder/Return Saga · Complaints"]
        Payment["payment (Rust :50056)\nSổ cái kép · VietQR · ZaloPay"]
        Shipping["shipping (Go :50057)\nGHN · GHTK · Map 63->34"]
        Notif["notification (Go :50058)\nEmail OTP · Thông báo"]
        Search["search (Go :50059)\nMeilisearch + pgvector RRF"]
        Chat["chat (Go :50060 / WS :8090)\nWebSocket · Redis Pub/Sub"]
        Assistant["assistant (Go :50061 / SSE :8091)\nRAG · Tools (User JWT) · Guardrail"]
    end

    GW -->|gRPC / SSE / WS| User & Product & Cart & Promo & Order & Payment & Shipping & Notif & Search & Chat & Assistant
    Order -->|gRPC Saga| Product & Promo & Payment & Shipping
    Assistant -->|gRPC RAG| Search
    Assistant -->|"HTTP (User JWT)"| GW

    subgraph Data["Lưu trữ cô lập theo service"]
        PG["PostgreSQL 16 (9 DB độc lập)"]
        PGV["search-postgres (pgvector HNSW)"]
        Meili["Meilisearch v1.12"]
        Redis["Redis 7 (Cart · Lua · Pub/Sub · Quota)"]
        NATS["NATS JetStream (NEXUSMART + DLQ)"]
    end

    Product & Order & Payment & Shipping & User & Chat -.->|"Outbox -> JetStream"| NATS
    NATS -.->|"Idempotent Consumers + DLQ"| Search & Order & Promo & Notif & Payment & Shipping & Assistant
    Search --> PGV & Meili
    Cart & Promo & Chat & Assistant --> Redis
    User & Product & Promo & Order & Payment & Shipping & Notif & Chat & Assistant --> PG

    subgraph Obs["Observability & AIOps (profile: obs)"]
        OTel["OTel Collector"] --> Tempo["Tempo (Traces)"]
        Prom["Prometheus (RED + 24 SLO)"] --> AM["Alertmanager"] --> TG["Telegram Relay"]
        Promtail["Promtail"] --> Loki["Loki (JSON Logs)"]
        AIOps["AIOps Engine (Rust :8092)\nZ-score/EWMA · RCA · Dry-run"]
        Grafana["Grafana (:3400)\n4 Dashboards"]
        Prom & Loki & Tempo --> AIOps
        Prom & Loki & Tempo --> Grafana
        AIOps --> TG
    end
```

### 1.2 Ma trận 11 Microservice + AIOps + Gateway + Web

| Thành phần | Ngôn ngữ | Cổng nội bộ (gRPC / HTTP) | CSDL / Hạ tầng riêng | Trách nhiệm chính |
|---|---|---|---|---|
| **gateway** | Go 1.22 | `—` / `0.0.0.0:28080` | Redis (rate limit) | Cổng REST/SSE/WS duy nhất, xác thực JWT, RBAC biên, rate limit IP/User, OTel propagation |
| **web** | TypeScript / Next.js `15.5.29` | `—` / `0.0.0.0:3300` | Stateless BFF | Host-isolated storefronts (`*.nexusmart.localhost`, custom domain), Seller Studio (8 templates), Admin Portal |
| **user** | Go 1.22 | `50051` / `127.0.0.1:8081` | `user_db` | Argon2id auth, JWT 15m + rotating refresh, quản lý phiên & đổi email OTP (`UC-B19`), rollback đăng ký + tự phục hồi JetStream, RBAC 6 vai trò (54 capabilities), shop KYC, audit log append-only, site templates & custom domains |
| **product** | Go 1.22 | `50052` / `127.0.0.1:28082` | `product_db` | Danh mục, sản phẩm/SKU, optimistic locking tồn kho, giữ tồn Flash Sale Phase 2b, transactional outbox `product.*` |
| **cart** | Go 1.22 | `50053` / `127.0.0.1:28083` | Redis | Giỏ hàng đa gian hàng, kiểm tra tồn kho thực |
| **promotion** | Go 1.22 | `50054` / `127.0.0.1:8084` | `promotion_db` + Redis Lua | Voucher sàn/shop/freeship, xu thưởng, Flash Sale nguyên tử bằng Lua Redis, consumer `order.completed`/`order.refunded` |
| **order** | Go 1.22 | `50055` / `127.0.0.1:28085` | `order_db` | Saga orchestration đặt hàng đa shop, Idempotency-Key, máy trạng thái đơn & trả hàng, Refund Saga, khiếu nại admin |
| **payment** | **Rust** (Axum/Tonic) | `50056` / `127.0.0.1:8086` | `payment_db` | Tiền nguyên VND, sổ cái ghi kép bất biến, COD/VietQR/ZaloPay v2, webhook HMAC/replay/10x idempotent, đối soát & số dư seller |
| **shipping** | Go 1.22 | `50057` / `127.0.0.1:8087` | `shipping_db` | Interface `Carrier` (GHN, GHTK, Mock), resilience (timeout/retry/circuit breaker), vận đơn hoàn, polling dự phòng, mapping 63→34 tỉnh |
| **notification** | Go 1.22 | `50058` / `127.0.0.1:8088` | `notification_db` + Mailpit | Consumer NATS idempotent gửi email OTP đăng ký/đổi email/cảnh báo bảo mật, thông báo đơn hàng & tin nhắn chat offline (`chat.message_created`), DLQ có che OTP/PII |
| **search** | Go 1.22 | `50059` / `127.0.0.1:8089` | `search_db` (pgvector) + Meilisearch | Chuẩn hóa dấu tiếng Việt (`đ→d`), tìm kiếm hybrid Meilisearch + pgvector 256-dim RRF, facet, suggest, `SimilarProducts` cho AI |
| **chat** | Go 1.22 | `50060` / `127.0.0.1:28090` | `chat_db` + Redis Pub/Sub | WebSocket `coder/websocket`, single-use `?ticket=`, nhiều instance qua Redis Pub/Sub & theo dõi hiện diện đa replica, outbox `chat.message_created` khi người nhận offline (`UC-B14`), cursor sync `before`/`after`, auto-reply, kiểm tra ảnh chống SSRF |
| **assistant** | Go 1.22 | `50061` / `127.0.0.1:28091` | `assistant_db` + Redis Lua | SSE streaming, RAG sản phẩm (gọi gRPC `search`, cô lập `shop_id`), RAG chính sách, 6 tools chạy bằng JWT user, guardrail 36/36, hàng đợi phiếu hỗ trợ CSKH `handoff_tickets` (`UC-AI12`), quota/chi phí VND |
| **aiops** | **Rust** (Tokio/Axum) | `—` / `127.0.0.1:8092` | Stateless (Prom/Loki/Tempo) | Phát hiện bất thường Z-score + EWMA, gom ngữ cảnh Loki/Tempo/Deploy (che PII), RCA LLM, tự khắc phục allowlist + giới hạn/giờ + `dry-run` |

---

## 2. Các Quyết định Kỹ thuật Trọng yếu

1. **Database-per-Service & Giao tiếp bất đồng bộ tin cậy (Outbox + JetStream + DLQ):**
   - Mỗi microservice sở hữu cơ sở dữ liệu độc lập (9 DB trong PostgreSQL 16 + `search_db` riêng chạy `pgvector/pgvector:pg16`); tuyệt đối không truy vấn SQL chéo service.
   - Mọi sự kiện nghiệp vụ quan trọng (`product.*`, `order.*`, `payment.*`, `shipment.*`, `user.*`, `chat.*`) được ghi vào bảng `outbox_events` trong cùng transaction DB trước khi relay lên NATS JetStream (`NEXUSMART` với 8 subject chuẩn) kèm header `Nats-Msg-Id` và W3C `traceparent`. Consumer kiểm tra idempotency theo `processed_events`, retry có backoff, và định tuyến lỗi bền vững sang `NEXUSMART_DLQ` (đã che OTP/PII ở `notification`).

2. **Tài chính nguyên VND & Sổ cái ghi kép bằng Rust (`services/payment`):**
   - Mọi số tiền lưu bằng `BIGINT`/`i64` đơn vị VND (không dùng float). Mọi giao dịch thanh toán, giải ngân ký quỹ và hoàn tiền (trước hoặc sau đối soát) đều sinh cặp bút toán đảm bảo bất biến `SUM(debit) == SUM(credit)`.
   - Sau vòng review bảo mật (Swarm D2), bổ sung `Config::validate()` fail-fast ở `APP_ENV=production` và guard phòng thủ sâu tại route `/webhooks/{zalopay,vietqr,payment}` để **không bao giờ** chấp nhận chữ ký từ hằng/placeholder mock trong repo ở môi trường production, đồng bộ với `deploy/k8s/create-secrets.sh` (Swarm Z) nạp đầy đủ `ZALOPAY_KEY1`/`ZALOPAY_KEY2`, `PAYMENT_WEBHOOK_SECRET`, `PAYOS_*`/`SEPAY_API_TOKEN` và từ chối giá trị rỗng/placeholder ở `nexusmart-production`, trong khi giữ nguyên khả năng demo/E2E ở `development`.

3. **Kiểm soát tranh chấp tồn kho & Flash Sale nguyên tử:**
   - Giữ tồn kho thông thường theo SKU bằng **optimistic locking** (`version`), tách bạch hạn mức `flash_sale_reserved_stock` (Phase 2b) để đơn thường không ăn vào suất Flash Sale và ngược lại.
   - Trừ suất Flash Sale và lượt voucher bằng **Lua script trên Redis**, đảm bảo tuyệt đối `oversell = 0` dưới 1.000 yêu cầu đồng thời cho 100 suất.

4. **Cô lập đa gian hàng theo Host & Định dạng Site Template (`ADR-0001`):**
   - Mỗi gian hàng chạy trên một host riêng (`*.nexusmart.localhost` hoặc custom domain đã xác thực như `hanoi-knit.verified.test`) với session cookie host-only, CSRF origin check, khóa cứng `shop_id` từ `Host` trên BFF (người mua ở site A không thấy đơn/giỏ/chat/AI của site B; các tuyến `/api/seller/*` và `/api/admin/*` trả `404` trên site host).
   - Qua biểu quyết **3–0** ([ADR-0001](adr/0001-site-template-format.md)), chọn **`Declarative Theme JSON v2`** thay vì Liquid DSL hay MDX: thuần dữ liệu, không thêm runtime dependency, đồng bộ 1–1 giữa trình sửa trực quan và trình sửa mã báo lỗi theo `Dòng/Cột`, kiểm tra trước giải mã (kích thước `<= 128 KiB`, độ sâu `<= 8`, cấm khóa trùng lặp), chặn XSS/SVG/SSRF, kiểm tra tương phản WCAG AA `>= 4.5:1`, tương thích ngược 4 site v1 và lưu phiên bản bất biến `site_versions`.

5. **Tìm kiếm Hybrid Tiếng Việt (Meilisearch + pgvector RRF) & Trợ lý AI không có quyền riêng:**
   - `services/search` chuẩn hóa tiếng Việt (`đ/Đ → d`, NFD strip dấu) để truy vấn có dấu và không dấu cho kết quả đồng nhất, kết hợp Meilisearch và pgvector HNSW (256-dim) bằng **Reciprocal Rank Fusion (`k=60`)**, tự suy giảm mượt khi một backend gặp sự cố, và cung cấp gRPC `SimilarProducts` cho `assistant` (không nhân bản kho vector).
   - `services/assistant` tuân thủ nguyên tắc đặc quyền tối thiểu: mọi tool (`get_order_status`, `add_to_cart`, `get_seller_report`, `handoff_to_agent`) chỉ chuyển tiếp **nguyên trạng JWT của người dùng cuối**, không có service token riêng, không có tool tự checkout/thanh toán hay sinh SQL; đầu vào/dữ liệu không tin cậy/đầu ra đều qua lớp guardrail chặn prompt injection (36/36 ca) và che PII/secret.

6. **Bảo mật gRPC nội bộ & Khả năng quan sát đầu-cuối (OpenTelemetry + AIOps):**
   - `pkg/common/auth` áp đặt xác thực JWT cho cả cuộc gọi gRPC giữa các service (chặn gọi ẩn danh và giả mạo metadata); chỉ mở duy nhất 2 cổng public (`28080`, `3300`).
   - Toàn bộ service xuất log JSON có `trace_id` (che PII/JWT/DSN), metric RED Prometheus và OTel trace về Tempo (xác minh sống `gateway → search` trả `HTTP 200` trên Tempo `:3200`).
   - `services/aiops` (Rust) chạy nhẹ (~21 MiB RAM), tách biệt phát hiện bất thường thống kê (Z-score + EWMA) khỏi tầng phân tích ngữ cảnh (Loki + Tempo + deploy history) và tầng thực thi tự khắc phục an toàn (allowlist `restart`/`scale`, giới hạn 3 lần/giờ, `dry-run=true` mặc định).

---

## 3. Tổng hợp Kết quả Thực hiện theo các Swarm

| Swarm | Phạm vi chính | Kết quả định lượng nổi bật | Báo cáo chi tiết |
|---|---|---|---|
| **A (`search`)** | `services/search`, `product` outbox, `tools/catalog-gen` | 20.000 SP nạp qua gRPC trong `34.3 s` (`583.5 SP/s`); live k6 qua Gateway **p95 `42.97 ms`** (`< 200 ms`); sync realtime **`368.5 ms`** (`< 5 s`) | [search.md](reports/search.md) |
| **B (`chat`)** | `services/chat` (WS + Redis Pub/Sub) | 2-instance Redis Pub/Sub PASS; **1.000 kết nối WS đồng thời** (`0` lỗi, `0` drop, connect p95 `34.73 ms`, RSS `71 MB`) | [b-chat.md](reports/b-chat.md) |
| **C (`assistant`)** | `services/assistant`, `evals/assistant` | Eval **100/100** (`Grounded 100%`, `Hallucination 0%`, `Shop Isolation 100%`); Prompt Injection **36/36**; live SSE TTFT **`46.43 ms`** | [c-assistant.md](reports/c-assistant.md) |
| **D (`order-depth`)** | `order`, `payment`, `shipping`, `promotion` | Return/Refund Saga, ZaloPay v2, GHTK, map 63→34 tỉnh, gRPC wire contract tests; coverage: **`order 65.9%`, `payment 85.25%`, `promotion 68.5%`, `shipping 62.9%`** | [d-order-depth.md](reports/d-order-depth.md) |
| **D2 (`payment-fix`)** | `services/payment`, `deploy/helm/payment` | Vá lỗ hổng chấp nhận mock-key ở production cho ZaloPay, VietQR & webhook chung; `61` unit + `3` PG17 integration + Helm/kubeconform PASS | [d2-payment-fix.md](reports/d2-payment-fix.md) |
| **E (`aiops`)** | `services/aiops`, `deploy/observability`, `tools/chaos` | 16/16 Prometheus targets `up`, 4 Grafana dashboards, 24 SLO rules, 98 alerts trên Telegram mock; **5/5 kịch bản Chaos phát hiện `< 31 s` & `5/5` đúng RCA** | [e-aiops.md](reports/e-aiops.md) |
| **F (`platform`)** | `deploy/helm`, `deploy/k8s`, CI, `tests/load`, `tests/playwright`, `tools/backup` | 14 Helm charts (**28/28** lint + `kubeconform`), deploy + HPA + rollback 1 lệnh trên `kind`; Flash Sale **100/100 (`oversell=0`)**; Restore Drill **9 DB / 77 bảng / 328.473 dòng khớp 100%**; CI chỉ `workflow_dispatch` | [f-platform.md](reports/f-platform.md) |
| **G + G2 (`web` & `web-fix`)** | `web/` (search, chat, assistant, returns, seller, admin) | Thay sạch 3 màn mock Seller, hoàn thiện Admin khiếu nại/cấu hình, vá `QA-01`, `QA-02`, `OBS-11`, `PLT-02` (`next@15.5.29` → **`0 vulnerabilities`**); **191/191** unit tests, `eslint`/`prettier`/`tsc`/`next build` 58 routes PASS | [g-web.md](reports/g-web.md), [g2-web-fix.md](reports/g2-web-fix.md) |
| **T (`templates`)** | `services/user/internal/site`, `web/src/features/site`, Seller Studio | ADR-0001 (3–0), **8 template** bố cục độc lập phủ 5 trang, visual ↔ JSON code editor, tích hợp 5 component Swarm G, chống XSS/SSRF/SVG | [t-templates.md](reports/t-templates.md) |
| **K (`core-fix`)** | `pkg/common`, `infra`, `gateway`, `cart`, `notification`, `chat`, `assistant`, `.dockerignore` | Vá `K-01`, `K-02`, `OBS-01` (OTel→Tempo), `OBS-03` (PII/JWT scrubber), `OBS-07/08/09/13`, `PLT-04/06` (`USER 10001:10001`, build context ~560 KB) | [k-core-fix.md](reports/k-core-fix.md) |
| **H (`qa-docs`)** | `tests/e2e/16..20`, `tests/e2e-web/06..08`, `tools/seed`, `docs/` | Tích hợp & dựng toàn stack 29 container, sửa `PLT-01` + nạp 20k SP idempotent, chạy `make lint`/`make test` xanh, `make e2e-web` **41/41 x2 PASS**, `16..20` **5/5 PASS**, đo live k6 Search 20k & Restore Drill 9 DB, phát hiện & lập hồ sơ `QA-01..QA-04` | [h.md](reports/h.md) |
| **Z (`z-cleanup`)** | `deploy/k8s/create-secrets.sh`, `services/user/cmd/user`, 2 file test web | Nạp `ZALOPAY_KEY1`/`ZALOPAY_KEY2` & fail-fast production trong `create-secrets.sh` khớp `payment` `Config::validate()` (7/7 test PASS); vá `OBS-09`/`OBS-13` phần `services/user` (`ProcessCollector`/`GoCollector`, HTTP RED/trace middleware, JSON fatal log + unit test PASS); Prettier 2 file test web | [z-cleanup.md](reports/z-cleanup.md) |
| **Q (`q-final-fix`)** | `tests/e2e/13_sites_backend_test.go`, `tests/playwright/specs/buyer-flow.spec.ts` | Vá `QA-03` (đổi fixture URL công khai, giữ nguyên chặn SSRF `.local`) và `QA-04` (selector `SiteSearchResults` + locator `/gio-hang`); gate cuối xanh toàn phần: `make e2e` **20/20 PASS** (`18.71 s`), `make seed` idempotent, `make e2e-web` **41/41 PASS** (`14.06 s`), Playwright `buyer-flow` **1/1 PASS** (`2.8 s`) | [q-final-fix.md](reports/q-final-fix.md) |

---

## 4. Giới hạn Trung thực & Hướng Phát triển Tiếp theo

Nhằm bảo đảm tính khách quan cho hội đồng đánh giá và người vận hành:

*Các điểm chặn phát hiện ở vòng tích hợp trước đã được khép và xác minh xanh:* `QA-03` & `QA-04` đã được Swarm Q sửa ([q-final-fix.md](reports/q-final-fix.md)) giúp toàn bộ chuỗi gate cuối `make e2e` (**20/20 PASS**, giữ nguyên bảo vệ SSRF `.local`), `make seed` (idempotent), `make e2e-web` (**41/41 PASS**) và Playwright `buyer-flow` (**1/1 PASS**) đều đạt `EXIT 0`; `OBS-09`/`OBS-13` phần `services/user` và bổ sung `ZALOPAY_KEY1`/`ZALOPAY_KEY2` kèm kiểm tra fail-fast production trong `deploy/k8s/create-secrets.sh` (khớp khuyến nghị Swarm D2 tại [d2-payment-fix.md](reports/d2-payment-fix.md)) đã được Swarm Z hoàn tất ([z-cleanup.md](reports/z-cleanup.md)).

*Cập nhật bổ sung trên nhánh `main` (đến `2026-12-07`, sau hợp nhất `ADR-0010`, redesign `ADR-0011`, bộ dữ liệu chuẩn 10 cửa hàng đa ngành, đợt hoàn thiện Nhóm 1–2 và bản gia cố luồng đăng ký/đăng nhập):*
- Quy mô mã nguồn hiện tại: **13 backend service** + `web` (**64 trang `page.tsx`**, **219 BFF route `/api/*`**), **245 RPC Protobuf** (11 domain), **104 file migration SQL**, **54 RBAC capabilities** cho **6 vai trò** (`pkg/common/auth/capabilities.json`), **8 canonical JetStream subjects** (gồm `chat.>`), **698+ unit test web** (`node --test`), danh mục đầy đủ **34 tỉnh / 3.321 phường xã** (QĐ 19/2025/QĐ-TTg), khoá ký JWT Ed25519 tách riêng từng service, SeaweedFS upload ảnh cho người bán.
- Đã hoàn thiện toàn bộ các hạng mục mở nhóm 1 & nhóm 2: nhập CSV sản phẩm hàng loạt (`UC-S13`), chi trả/rút tiền người bán (`UC-PAY05` + outbox `payment.payout_decided`), bộ sưu tập/trang nội dung CMS/CRM khách hàng cửa hàng, đồng bộ **15/15 Dockerfile multi-stage + UID số non-root** (`PLT-04`/`PLT-05`), `OTEL_EXPORTER_OTLP_INSECURE` trên đủ **11/11 Go service** (`OBS-13`), script `deploy/k8s/scripts/deploy.sh` + `make deploy` + workflow CD `.github/workflows/deploy.yml` (`UC-OPS05`), tuỳ chọn mã hoá + tải sao lưu lên S3/SeaweedFS trong `tools/backup/backup.sh` (`UC-OPS09`), thông báo tin nhắn chat khi người nhận offline (`UC-B14`: presence đa replica + outbox `chat.message_created` → `notification`), hàng đợi phiếu hỗ trợ CSKH từ Trợ lý AI (`UC-AI12`: `handoff_tickets` + `/admin/support` + quyền `support_tickets.read`/`write`), quản lý phiên đăng nhập/thiết bị & đổi email xác thực OTP + cảnh báo email cũ (`UC-B19`), cùng bản gia cố luồng đăng ký (`NATSPublisher` tự tạo lại stream `NEXUSMART` + kiểm tra NATS trong `/readyz`, rollback user `PENDING_VERIFICATION` & OTP khi Redis/NATS lỗi, advisory lock migration, nâng timeout & chẩn đoán `bff_gateway_unavailable` phía Web BFF).

Các giới hạn và hạng mục phát triển tiếp theo còn mở:

1. **Tải đồng thời cao 200 VU trên môi trường Compose đơn lẻ (`PLT-07`):**
   - Trên máy sạch có rate limit tiêu chuẩn (`180 req/phút/user`), k6 200 VU tạo `3.381` đơn COD trong 30 giây đạt `Read p95 = 38.75 ms` (`< 300 ms`) và `Checkout p95 = 204.95 ms` (`< 1.000 ms`) với `0` lỗi 5xx. Tuy nhiên, khi chạy không giới hạn rate limit (0 lỗi 429) trên duy nhất 1 container Postgres + 1 replica Go chịu tải CPU nặng, p95 vượt ngưỡng (`1.914 ms` đọc / `7.946 ms` checkout, `0,23%` 5xx do tranh chấp optimistic lock). Triển khai sản xuất đòi hỏi kích hoạt HPA đa replica trên Kubernetes (đã chuẩn bị sẵn trong `deploy/helm/{gateway,order,search}`) và tối ưu `pgxpool` + backoff retry SKU.

2. **Các tích hợp bên ngoài chạy ở chế độ mock mặc định khi không có secret:**
   - Claude API (`LLM_MODE=anthropic`), Voyage Embedding (`EMBED_MODE=voyage`), ZaloPay Sandbox, payOS/SePay, GHN/GHTK thật và Telegram Bot API thật đều đã có adapter chuẩn kèm resilience và unit test HTTP mock, nhưng chưa gọi live trong vòng kiểm thử này do chính sách không commit khóa bí mật vào repo.

3. **Một số hạng mục hoàn thiện vận hành và tính năng phụ còn mở:**
   - Nâng Go toolchain từ `1.22` lên bản được hỗ trợ dài hạn (`PLT-06`).
   - Bổ sung đăng nhập Google OAuth (`UC-B11`), continuous WAL archiving (PITR) cho cụm production (`UC-OPS09`) và triển khai cụm Kubernetes thật trên cloud (hiện chuẩn bị 14 Helm chart + CD workflow và xác minh trên cụm cục bộ `kind`/`k3d` theo ADR-0008).
