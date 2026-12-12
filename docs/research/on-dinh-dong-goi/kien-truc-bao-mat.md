# Kiến trúc và bảo mật (phiên 6, bước 3)

Code đọc: `main` 2670ec54. Chi tiết kiến trúc ở [agy-kien-truc.md](agy-kien-truc.md), do agy đọc code và tôi kiểm lại các mục chính.

## 1. Đối chiếu kiến trúc

| # | Luật | Kết quả | Lệch |
|---|---|---|---|
| 1 | Không service nào đọc DB của service khác | Đạt | Mỗi service một DSN, 11 DB. `AGENTS.md` còn ghi "10 DB, aiops không có DB", trong khi compose đã có `aiops_db` |
| 2 | RPC nội bộ nằm trong `internalRPCs` / `SERVICE_METHOD_ALLOWLIST` | Đạt một phần | Đủ 37/37 lời gọi bằng token service. Thừa một mục `OrderService.MarkPaymentResult`. Nhưng 4 RPC lẽ ra chỉ cho service gọi vẫn nhận JWT người dùng (mục 2.2, nhóm B) |
| 3 | Outbox trong cùng transaction | Lệch nhỏ | `promotion.voucher_expiring` publish thẳng trong lúc giữ transaction PG. Các subject OTP và reset của `user` cố ý publish thẳng |
| 4 | Consumer idempotent, có DLQ | Lệch nhỏ | `assistant` không dedupe trong transaction và không có `dead_letter_events`. `order.HandlePaymentRefundRejected` ghi `processed_events` ngoài transaction |
| 5 | Timeout, retry, circuit breaker | Lệch | Thiếu circuit breaker ở user→Cloudflare, gateway→S3, notification→SMTP, search→Meilisearch (ghi). SMTP và embedder không có retry |
| 6 | Tiền `int64` VND | Đạt | Chỉ `aiops.cost_usd` là `f64`, dùng nội bộ cho ngân sách LLM |
| 7 | `contracts.md` khớp code | Lệch nhỏ | 312/312 route khớp. Thiếu `product.review_created`, thiếu 4 RPC của `PaymentService`, thiếu cạnh `CONFIRMED→SHIPPING` |
| 8 | Máy trạng thái đơn | Lệch nhỏ | 7 chỗ đổi trạng thái tự so `if cur == …` thay vì gọi `statemachine.ValidateTransition` |
| 9 | Tách quyền DB | **Lệch** | Compose: mọi service kết nối bằng cùng một superuser `nexusmart`, nên "mỗi service một DB" chỉ đúng theo cấu hình. Một service bị chiếm là đọc được mọi DB và tắt được trigger chặn sửa `audit_logs`. Helm cũng chỉ dùng một owner (`deploy/k8s/create-secrets.sh`) |
| 10 | NATS | **Lệch** (critic phát hiện, chưa audit) | `nats:2.10` chạy không xác thực, không TLS, không ACL theo subject. Ai vào được mạng nội bộ đều publish được `order.completed`, `payment.succeeded`… Cách này đi vòng qua allowlist token service |

## 2. Bảo mật

### 2.1 Cách chạy

- **Công cụ:** skill `security-audit`, profile `quick`, chạy có giới hạn phạm vi đúng theo danh sách của brief.
- **Phân việc:**
  - 10 hunter, 1 critic và 37 verifier, tất cả là agy (`gemini-4-neon-xhigh`).
  - Mỗi ứng viên có một verifier độc lập, không phải hunter đã tìm ra nó.
- **Kết quả kiểm tự động:** cả hai bộ kiểm của skill đều qua (`findings.json`: 37 bản ghi; ledger: 16 đơn vị).
- **Hồ sơ:** `~/security-audit-skill/nexusmart/run-1/` (`REPORT.md`, `NEEDS-VALIDATION.md`), để ngoài repo.

Máy không có sandbox để chạy code, nên audit chỉ đọc nguồn. Vì thế **37/37 ứng viên ở trạng thái `needs_validation`, chưa có cái nào được xác nhận**. Theo luật của skill, ứng viên chưa xác nhận thì không được xếp mức nghiêm trọng.

Cột "Ưu tiên" dưới đây là tôi xếp để quyết định sửa trước, sửa sau. Tôi dựa vào khả năng với tới trên prod hôm nay. Kiểm bằng cách chỉ đọc, không in giá trị bí mật:

- Prod chạy mock cho VietQR, ZaloPay, GHN và GHTK.
- `CF_MODE=mock`, nên chưa có tên miền riêng thật.
- Google OAuth tắt.
- Không cổng nào mở ra host.
- Gateway nằm cùng mạng `edge` với cloudflared, có lẽ để nhận webhook. Vì vậy tôi coi REST của gateway là công khai cho tới khi xem được cấu hình tunnel.

Ở bước 5, mỗi mục sẽ có một test tái hiện viết trước. Test đỏ nghĩa là lỗi được xác nhận, rồi mới sửa.

### 2.2 Ứng viên theo nhóm

**A. Với được trên prod hôm nay. Sửa trước.**

| Ưu tiên | Ứng viên | Ai bị ảnh hưởng | Phiên |
|---|---|---|---|
| P1 | `categories.write` cho phép kiểm duyệt viên và vận hành đổi `commission_rate_bps` (v-01). Đường riêng cho phí thì đòi `fees.category.write` | Phí hoa hồng của mọi đơn mới. Vi phạm tách quyền kế toán | 6 |
| P1 | `GET /api/v1/seller/flash-sales` trả về sản phẩm Flash Sale của cửa hàng khác, kể cả cửa hàng bị khoá (v-26) | Dữ liệu kinh doanh của cửa hàng khác | 6 |
| P1 | `POST /api/v1/auth/handoff` đổi một access token 15 phút lấy phiên refresh 7 ngày, và đi vòng qua `revoked_before` (v-17) | Token bị lộ thì dùng được lâu hơn, và đăng xuất mọi nơi cũng không chặn được | 6 |
| P2 | `ListOrdersNeedingReview` và `ListOrders` nội bộ trả số điện thoại người nhận không che (v-22) | PII của người mua lộ cho nhân viên không có quyền xem | 6 |
| P2 | `GET /api/shops/locations` có đăng nhập nhưng trả `Cache-Control: public, max-age=300` kèm `Set-Cookie` xoay vòng (v-32) | Nếu proxy hay CDN lưu cache thì lộ cookie phiên | 4 hoặc 6 (BFF) |
| P2 | Trợ lý trả báo cáo tài chính của cửa hàng mình khi người bán hỏi trên website cửa hàng khác (v-10). `add_to_cart` tự xác nhận (v-09) | Người bán và người mua | 2: đã xác nhận có thật. Chủ dự án đã chọn cách sửa (`tro-ly-ai/contract.md` §10), phiên 2 đang làm |
| P2 | Cấm lọc IP của chat bỏ sót NAT64 và vài dải đặc biệt, không giới hạn cổng, và lộ thông tin DNS nội bộ (v-11) | SSRF từ người mua | 6 |
| P2 | `/metrics` và `/readyz` mở ra ngoài. `/api/metrics` tin `X-Forwarded-For` giả được (v-13, v-36). Prod không có `METRICS_TOKEN` mà lại đặt `TRUST_PROXY_HEADERS=true`, nên v-36 dễ với tới hơn | Lộ thông tin nội bộ | 6 |

**B. Lệch mô hình tin cậy nội bộ.** Chỉ với được khi đã vào mạng nội bộ. Sửa để đúng luật số 10 của `AGENTS.md`. Đây cũng là mục 3 và 4 còn mở của báo cáo 0A.

| Ưu tiên | Ứng viên |
|---|---|
| P2 | `ProductService.ReserveStock` nhận JWT người dùng bất kỳ (v-07). `PaymentService.CreatePayment` và `CancelPayment` nhận JWT người mua (v-14). `ShippingService.CreateShipment` nhận JWT người bán mà không kiểm đơn có thuộc cửa hàng đó không (v-16) |
| P2 | Các service phía sau không kiểm thu hồi token: gRPC (v-06), SSE thanh toán (v-15), WebSocket chat (v-21; chat còn cho qua khi Redis lỗi). Thu hồi phiên vẫn để access token sống đến 15 phút (v-18) |
| P2 | Một superuser Postgres dùng chung (v-02, mục 1.9). NATS không xác thực (mục 1.10) |

**C. Chỉ với được khi bật nhà cung cấp thật, Cloudflare thật hoặc Google OAuth.** Prod hiện tắt hết. Phải sửa trước khi bật.

| Ứng viên | Phiên |
|---|---|
| Webhook PayOS tìm thanh toán theo `description` mà không ràng với `orderCode` đã ký (v-04). `provider_tx_id` giữa webhook và polling/đối soát lệch nhau, dẫn tới ghi sổ hai lần và tự hoàn tiền (v-05) | 6 |
| Mọi hãng vận chuyển dùng chung một secret HMAC, chữ ký không chứa `{carrier}` (v-20) | 6 |
| Link reset mật khẩu bị redirect 308 sang tên miền riêng do người bán kiểm soát DNS (v-37). Mã handoff OAuth gửi sang tên miền riêng (v-35). Liên kết Google không gỡ được (v-19) | 6 (`user`, middleware) |
| Xoá bản ghi DNS Cloudflare của cửa hàng khác khi đổi subdomain đua nhau (v-31) | 1 |

**D. Gia cố, ưu tiên thấp (P3).** Các mục này để sau bản phát hành, trừ khi sửa chỉ mất một dòng.

- SeaweedFS S3 không xác thực (v-03). Prod không mở cổng ra ngoài.
- Bộ lọc PDF của KYC bị vượt qua (v-12).
- `color_hex` chèn được vào style inline (v-08, phiên 1 và 4).
- Huỷ đơn MARKETPLACE kéo theo đơn cùng nhóm của cửa hàng khác (v-23). Web không tạo nhóm này.
- Slug toàn cục cho phép chiếm trước (v-25). Mã voucher toàn cục bị đè hoặc chiếm (v-27).
- Cache từ khoá thịnh hành giữ từ bị cấm 7 ngày (v-28).
- ACL của cửa hàng bị khoá trên search bị lệch (v-29).
- `CalculateFee` để lộ tỉnh/phường kho lấy hàng (v-30).
- Website cửa hàng bị khoá vẫn phục vụ từ cache (v-33). Cùng nhóm với lỗi P0 L-14. Sau `c8a4e6dd`: trang SSR, `robots.txt`, `sitemap.xml` đọc site không qua fetch cache. Còn lại: `admin/approvals/shop/[id]/decide` và `admin/shops/[id]/unsuspend` không xoá cache host, nên BFF mua hàng không dùng `fresh: true` còn thấy shop cũ tối đa 3 s (trần TTL). Không mở thêm vòng agy cho phần này.
- Tombstone search mất khi có race (v-24).
- Khoá HMAC của bản sao lưu chỉ dẫn bằng một vòng SHA-256 (v-34).

**E. Đầu mối critic chưa audit.** Ghi `deferred` trong ledger. Bước 5 kiểm trước khi chốt bản:

- Đổi hàng (`services/order/internal/service/returns.go` `validateExchangeSKU`, khoảng dòng 1976–2017) không so giá SKU mới với SKU đã mua trước khi tạo đơn thay thế 0₫. Người mua chọn SKU muốn đổi, nhưng người bán phải chấp nhận (`returns.go:2062-2087`), nên người mua không tự làm được một mình. Đã xem (13/12): UI người bán (`SellerReturnsClient.tsx`, `sellerReturnExchangeHelpers.ts`) chỉ hiện tên phân loại, không hiện giá, nên người bán dễ duyệt nhầm một bản nâng cấp miễn phí. P2. Hướng sửa (T23, chạy sau T17 vì cùng package `order`): backend từ chối đổi sang SKU có giá hiện tại cao hơn giá của SKU đã mua.
- Gateway nhận `sales_channel=MARKETPLACE` gửi tường minh, nên gọi API thẳng thì dùng được voucher sàn và xu mà STOREFRONT cấm. Giữ theo thiết kế: `CLAUDE.md` ghi gateway vẫn nhận MARKETPLACE cho saga đa gian hàng và E2E, web không gửi. Rủi ro còn lại thấp (người mua dùng voucher sàn hoặc xu của chính mình). Chủ dự án chốt giữ theo thiết kế (13/12), không sửa.
- Sổ cái, escrow, payout và đối soát COD của payment chưa được audit theo góc logic nghiệp vụ. Đã audit chỉ đọc (T24, 13/12): bất biến ghi sổ kép đạt. Vỡ: hoàn tiền sau phụ phí đổi địa chỉ (L-29), phí trả hàng của người mua trừ vào tiền người bán khi trả một phần (L-30), rút tiền không trừ nợ phí (L-31), clawback lấy tiền đang giữ của đơn khác (L-32), khoá idempotency quyết toán thiếu `payment_id` (L-34), cùng nhóm P2 (L-33). Xem `loi.md`.
- Web Push: thiếu dải IP chặn, `ips[0]` gây panic khi DNS trả rỗng, và circuit breaker dùng chung cho mọi cửa hàng. Đã xác nhận (13/12): `resilience.Executor.record` tính 5xx và lỗi dial "resolved to disallowed IP" là thất bại. Một người mua đăng ký endpoint trỏ về máy của họ (trả 503 hoặc DNS ra IP nội bộ) là mở được breaker, chặn push của mọi người. Đang sửa (T22): breaker theo từng origin, lỗi IP bị chặn thành NonRetryable, thêm dải IP, chặn `ips` rỗng.

### 2.3 Đối chiếu `docs/SECURITY_0A_REPORT.md` §5

| Mục 0A còn mở | Hiện nay |
|---|---|
| 1. Khoá HS256 dùng chung cho service và user | **Đã đóng.** Mỗi service có khoá Ed25519 riêng, user dùng EdDSA kèm JWKS |
| 2. Token service mang role `admin` | Đã thay bằng `kid == service == sub` kèm allowlist theo từng RPC |
| 3. Handler coi người gọi không có claims là nội bộ | Một phần. `CreateShipment` đã vào allowlist nhưng vẫn nhận JWT người bán. `ReserveStock`, `CreatePayment`, `CancelPayment` vẫn nhận JWT người dùng (nhóm B) |
| 4. Downstream không kiểm thu hồi `jti` | **Vẫn mở** (v-06, v-15, v-21) |
| 5. Cổng ops, DB và NATS mở ra host | Đã đóng. Compose bind `127.0.0.1`, prod không mở cổng nào. Nhưng NATS vẫn không xác thực bên trong mạng (mục 1.10) |

### 2.4 Trạng thái sửa (bước 5, cập nhật 13/12 01:45)

- v-01: `edfc19d5` (gateway) và commit kế tiếp (product, BFF, UI quản trị). Tạo danh mục bỏ trống phí giờ nhận mặc định 500 bps (trước là 0); không bài e2e hay seed nào dựa vào số 0.
- v-11: `eadaf8f6`. Entry bare của `CHAT_IMAGE_ALLOWED_HOSTS` chỉ nhận cổng 80/443; compose thêm `SITE_ROOT_DOMAIN:WEB_PORT` để ảnh chat chạy trên dev và audit. Prod dùng cổng 443.
- v-17: `63451376`. Mã handoff gắn với phiên gốc còn sống, tôn trọng `revoked_before` và `revoked_jti`, phiên mới không sống quá phiên gốc. Còn lại (P3): xoay refresh token của phiên sinh từ handoff vẫn trượt thêm 7 ngày như mọi phiên; giữ trần cứng cần cột `max_expires_at` (migration mới). Handoff chỉ dùng cho đăng nhập Google, prod đang tắt.
- v-22: `3d190c47`.
- v-26: `edfc19d5` (promotion, gateway). Bỏ phần lọc lặp ở BFF `web/src/app/api/seller/flash-sales/route.ts` vì file thuộc phiên 3 và service với gateway đã lọc.
- v-32: cùng commit với phần còn lại của v-01.
- Gate `a3600fbd` (13/12 00:14) xanh hết (test-db 11/11, e2e 476 PASS, e2e-web 97/97). Bản này chứa v-01, v-11, v-17, v-22, v-26, v-32 và D11.
- v-13, v-36: `de054d96`, chờ gate kế tiếp.
  - `/readyz` của mọi service Go dùng `metrics.NewOpsHandler` không còn trả lỗi thô, lỗi chỉ ghi vào log.
  - `/api/metrics`: khi đã đặt `METRICS_TOKEN` thì bắt buộc bearer, không còn rơi xuống nhánh kiểm IP.
  - **Phạm vi prod, theo cấu hình tunnel trên host:** chỉ `api.nexusmartai.store/api/v1/chat/ws` đi thẳng vào gateway, mọi đường khác vào web. File cấu hình trong container không đọc được (thiếu quyền), nên đây là suy luận. Nếu đúng thì `/metrics` và `/readyz` của gateway không ra internet. v-36 trên prod đã bị chặn sẵn vì request qua Cloudflare luôn có `cf-connecting-ip`. Prod không đặt `METRICS_TOKEN`, nên hành vi trên prod không đổi.
  - `services/assistant` tự định nghĩa `/readyz` và còn trả `err.Error()`. Đã báo phiên 2, phiên 2 đang sửa.
  - Nếu sau này đặt `METRICS_TOKEN`: Prometheus (`deploy/observability/prometheus/prometheus.yml`) và pod annotation của Helm chưa gửi bearer, phải thêm khi bật.
- Nhóm B, v-07, v-14, v-16: agy đọc nguồn và xác nhận cả ba (`.runs/on-dinh-dong-goi/agy/t17-groupb-internal-rpc-report.md`). Mọi nơi gọi hợp lệ của 4 RPC đều ở `services/order`, nên siết được về chỉ nhận token `order-service`, giống D3 (`ReservePromotion`).
  - Đợt 1: `33a5db21`, chờ gate. v-07 (`ReserveStock`) và v-16 (`CreateShipment`) chỉ nhận token `order-service`; `order` gọi cả hai bằng token service. Unit, vet và lint xanh ở `pkg/common`, `product`, `shipping`, `order`. Không bài e2e nào phải sửa. Bỏ hai kiểm thêm agy đề xuất (so `shop_id` khi khử trùng vận đơn, lọc event lệch shop): khi chỉ `order` gọi được thì không còn đường nào với tới.
  - Đợt 2: `925193c4`, chờ gate (chủ dự án duyệt phương án A ngày 13/12). v-14: `CreatePayment` và `CancelPayment` chỉ nhận token `order-service`, mọi JWT người dùng (kể cả chủ đơn và admin) bị `PermissionDenied`. `idempotency_key` chỉ nhận 4 dạng: `checkout:<group>`, `retry:<group>:<…>`, `address-pending-supersede:<…>`, `address-surcharge:<…>` (khi đó `order_group_id` phải bằng key). Bỏ `require_payment_owner`. Quyền sở hữu do `order` kiểm trước khi gọi (`retryPaymentByMethod`: `group.BuyerID != caller.UserID`). `order` gọi 4 chỗ bằng token service; `checkout.go` và `lifecycle.go` dùng `detachedCompensationContext` nên vẫn giữ bảo vệ M6.
    - Không còn nơi gọi nào ngoài `order` (đã grep gateway, web, tools, assistant).
    - Bài e2e D11(iii) dựng trạng thái `FAILED` bằng helper ghi `order_db` (`tests/e2e/db_helper.go`), thêm `ORDER_DATABASE_URL` vào khối `e2e` của compose (profile e2e, prod không chạy).
    - Đã kiểm: cargo fmt/clippy/test payment (192 lib + mọi binary), order lint + `test -race`, `tests/e2e` vet. Chờ test-db 3 file Rust và e2e 13/20/29/36.
- Nhóm E, Web Push: `add9fb20`, chờ gate. Breaker riêng theo từng origin endpoint (map có trần 1024), lỗi dial vào IP bị chặn thành NonRetryable (không retry, không tính vào breaker), thêm 11 dải IP đặc biệt (dùng `netip`, có `Unmap`), chặn `ips` rỗng. Unit và lint của notification xanh.
- Nhóm E, đổi sang phân loại đắt hơn: `f6b2fd9b` (T23), ngoài đợt gộp main này. Chặn khi giá hiện tại của SKU đích lớn hơn trung bình trần giá các dòng cùng sản phẩm (trần mỗi dòng = max(`UnitPriceVND` lúc mua, giá hiện tại của SKU gốc)). Mã `EXCHANGE_PRICE_HIGHER` (409); câu hiển thị do phiên 5 thêm vào error-map.
- Nhóm E, sổ cái/escrow/payout/COD: T24 xong, lỗi ghi ở `loi.md` L-29 đến L-34; sửa theo đợt A (L-32, L-31), B (L-30), C (L-29 + L-34).
- **Đợt gộp main thứ nhất của phiên 6** (chủ dự án duyệt 13/12: chờ T17b rồi gộp): ứng viên `3753a56f` (`9fe18069` + `origin/main` `2df2ec31`, 0 xung đột). Gate đủ trên commit này rồi mới push main.
