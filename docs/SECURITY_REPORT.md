# Báo cáo bảo mật NexusMart

- **Mã nguồn đối chiếu:** commit `971808e0` (gồm nhánh vận hành `origin/main` tại `f1b7e1f8` và đợt phát hành tàu 2 `origin/release/r2-t2` tại `3ec51fce`).
- **Tài liệu nguồn:** `docs/SECURITY_0A_REPORT.md`, `docs/research/on-dinh-dong-goi/kien-truc-bao-mat.md`, `docs/research/on-dinh-dong-goi/loi.md`, các báo cáo triển khai bước 5 và kiểm chứng trực tiếp mã nguồn tại HEAD.
- **Quy ước trạng thái phát hành:** kiểm tra tổ tiên bằng `git merge-base --is-ancestor`:
  - **Đã lên prod:** commit đã có trên `origin/main`.
  - **Trên tàu 2, chưa lên prod:** commit chỉ có trên `origin/release/r2-t2`, chưa gộp vào `origin/main`.
  - **Sửa một phần:** đã có commit đóng phần rủi ro chính nhưng còn phần tồn đọng ghi ở mục 5.
  - **Chưa sửa:** chưa có commit sửa trong mã nguồn hiện tại.
  - **Đóng (không sửa) / Giữ theo thiết kế:** đã xác minh trong mã nguồn hoặc được chủ dự án chốt giữ nguyên hành vi.

---

## 1. Phạm vi và cách rà

### Cách thực hiện

1. **Rà mã nguồn tĩnh theo quy trình skill `security-audit` (profile `quick`):** thực hiện trên nhánh `main` gốc trước bước sửa, gồm 10 lượt tìm kiếm ứng viên (hunter), 1 lượt phản biện (critic) và 37 lượt kiểm chứng độc lập (verifier) khác tác giả tìm ra ứng viên. Do môi trường rà ban đầu không có sandbox chạy mã động, 37 ứng viên ban đầu ở trạng thái `needs_validation`.
2. **Kiểm toán logic nghiệp vụ thanh toán và sổ cái (T24):** đọc toàn bộ mã nguồn `services/payment` (25 migration và các tệp nghiệp vụ) cùng các điểm gọi từ `order`, `shipping`, `user` để đối chiếu 7 bất biến tiền tệ (ghi sổ kép, hoàn tiền, ký quỹ, rút tiền, đối soát COD, phí/hoa hồng, idempotency).
3. **Đối chiếu kiến trúc 13 service:** kiểm tra tách biệt cơ sở dữ liệu, danh sách RPC nội bộ, outbox, consumer idempotent, DLQ, kiểu tiền `int64` VND và cô lập container.
4. **Xác nhận bằng kiểm thử viết trước khi sửa (TDD):** ở bước sửa lỗi, mỗi mục đã sửa đều có test tái hiện chạy đỏ trước khi sửa và chạy xanh sau khi sửa; bản báo cáo này kiểm lại từng điểm kiểm soát trực tiếp trên mã nguồn tại `971808e0`.

### Các nhóm bảo mật đã rà

| Nhóm | Phạm vi rà và điểm kiểm soát hiện có trong mã nguồn |
|---|---|
| **JWT và token service** | Xác minh EdDSA (Ed25519) qua JWKS tách riêng người dùng và service, cấm dùng khóa phát triển khi `ALLOW_DEV_KEYS != true` (`pkg/common/auth/jwks.go:35-158`, `services/payment/src/auth.rs:32-63,370-576`). Mật khẩu băm `argon2id` (`services/user/internal/password/argon2.go:11`). |
| **RBAC theo đối tượng** | Ma trận 6 vai trò quản trị và 56 quyền dùng chung tại `pkg/common/auth/capabilities.json:1-68`; phân bậc `RoleRank` (`pkg/common/auth/capabilities.go:155-176`) và phê duyệt 2 người (`web/src/lib/admin-rbac.ts:249-264`). Các RPC đơn hàng, thanh toán, trả hàng kiểm tra quyền sở hữu đối tượng (`services/payment/src/auth.rs:241-270`, `services/order/internal/service/lifecycle.go:319-321`). |
| **Lọc `shop_id`** | Dữ liệu Kênh Người Bán lọc theo `shop_id` từ claims đã xác minh, không tin tham số client (`services/gateway/internal/middleware/auth.go:126-136`, `services/promotion/internal/service/flash_w2b.go:194-225`, `services/assistant/internal/tools/registry.go:146-153`). |
| **Webhook HMAC và chống replay** | Chữ ký HMAC-SHA256 so sánh thời gian hằng và cửa sổ chống phát lại `X-Timestamp` tối đa 300 giây, khử trùng lặp theo `provider_tx_id` hoặc `event_id` (`services/payment/src/webhook_security.rs:51`, `services/payment/src/service.rs:2274-2293`, `services/shipping/internal/webhook/handler.go:25,78-137`). |
| **Rate limit** | Giới hạn tần suất cửa sổ trượt nguyên tử bằng Lua trên Redis theo IP, BFF, người dùng, Flash Sale, đăng nhập, đổi mật khẩu, OTP và tải lên KYC (`services/gateway/internal/middleware/ratelimit.go:19-120`, `services/gateway/internal/router/router.go:134,201,207,352`, `services/gateway/internal/router/handlers_kyc.go:86`). |
| **Upload** | Giới hạn dung lượng 5 MiB, chặn bom giải nén 40 MP, chuẩn hóa tên tệp UUID/SHA-256, tách bucket công khai và riêng tư cho giấy tờ KYC (`services/gateway/internal/router/handlers_media.go:33-66`, `services/gateway/internal/router/handlers_kyc.go:30-52,123-137`). |
| **SSRF** | Chặn dải IP nội bộ/đặc biệt, giới hạn cổng 80/443 cho allowlist tên miền và ẩn chi tiết DNS/IP lỗi ở ảnh Tin nhắn (`services/chat/internal/validator/image.go:37,55-88,269-290,572-632`); tách circuit breaker theo origin và chặn dải IP đặc biệt cho Web Push (`services/notification/internal/push/webpush.go:47,201-231,521-557,603-613`). |
| **Injection** | Truy vấn SQL tham số hóa qua `sqlc` và `sqlx`; lọc đầu vào và đầu ra Trợ lý AI kết hợp kiểm tra từ khóa cấm fail-closed (`services/assistant/internal/service/profile.go:278-294`, `services/assistant/internal/service/chat.go:1391-1397`); còn mở điểm chèn style `color_hex` mức P3 (`v-08`). |
| **Secret trong repo và log** | Bộ che PII/secret trong log JSON (`pkg/common/logger/logger.go:133-275`), che số điện thoại trên danh sách đơn hàng loạt (`services/order/internal/service/service.go:199-221`), khóa phát triển bị chặn mặc định khi không bật `ALLOW_DEV_KEYS=true`, có workflow quét secret và lỗ hổng bằng Trivy/govulncheck/cargo-audit chạy tay (`.github/workflows/security.yml:17-285`). |
| **Header bảo mật** | Gateway đặt `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Content-Security-Policy` và không phát header CORS (`services/gateway/internal/middleware/security.go:9-31`, `services/gateway/internal/router/router.go:115`). Web đặt bộ header tương ứng và `Referrer-Policy: no-referrer` riêng cho `/reset-password` (`web/next.config.ts:25-55`, `web/src/middleware.ts:49`). |

---

## 2. Mô hình tin cậy hiện tại

- **Gateway (`services/gateway`):** chỉ khởi tạo bộ xác minh JWT người dùng `auth.NewUserVerifier` bằng `USER_JWT_PUBLIC_JWKS`, không giữ khóa ký người dùng hay khóa ký service (`services/gateway/cmd/gateway/main.go:68-71`). Mọi tuyến cần xác thực đi qua `middleware.Auth` kiểm tra chữ ký EdDSA và kiểm tra thu hồi trên Redis (`user:revoked_jti:<jti>` và `user:revoked_before:<sub>`), fail-closed `503` khi Redis lỗi (`services/gateway/internal/middleware/auth.go:24-123`, `services/gateway/internal/router/router.go:135,300`). Khi gọi gRPC xuống dưới, gateway chỉ chuyển tiếp `Authorization: Bearer` qua `auth.InjectOutgoingGRPC`, không gửi metadata định danh trần (`services/gateway/internal/clients/clients.go:167-185`). Trình duyệt không gọi thẳng gateway cho luồng web mà đi qua lớp BFF Next.js trên mạng Docker nội bộ `bff` (`docker-compose.yml:823,871,1199`); gateway không cấu hình CORS.
- **JWT người dùng EdDSA:** chỉ duy nhất `services/user` nạp khóa riêng `USER_JWT_PRIVATE_KEY` qua `auth.NewUserSigner` để ký access token có thời hạn mặc định 15 phút (`services/user/cmd/user/main.go:139-142`, `pkg/common/auth/auth.go:22,391-420,472-500`). Mọi service còn lại chỉ giữ khóa công khai `USER_JWT_PUBLIC_JWKS`. `VerifyAccessToken` từ chối mọi token mang trường `service` (`pkg/common/auth/auth.go:536-545`, `services/payment/src/auth.rs:508-517`). Hàm `CheckDisjointKids` chặn khởi động hoặc trả lỗi nếu khóa người dùng và khóa service trùng `kid` (`pkg/common/auth/jwks.go:148-158`, `pkg/common/auth/auth.go:706-715`, `services/payment/src/auth.rs:491-497`).
- **Token service Ed25519 theo từng service:** mỗi service có gọi nội bộ nạp khóa riêng `SERVICE_JWT_PRIVATE_KEY` gắn cố định với tên service của mình qua `auth.NewServiceManager` (`order`, `product`, `promotion`, `shipping`, `notification`, `search`, `chat`, `assistant` và `payment` bằng `validate_service_private_key`), thời hạn token 1 phút (`pkg/common/auth/auth.go:25,439-469,505-532`, `services/payment/src/auth.rs:461-473`, `services/assistant/cmd/server/main.go:588`). `user` và `cart` chỉ khởi tạo `NewServiceVerifier` (`services/user/cmd/user/main.go:144`, `services/cart/cmd/cart/main.go:76`). Khi xác minh, cả Go và Rust đều bắt buộc `kid == service == sub` (`pkg/common/auth/auth.go:549-561`, `services/payment/src/auth.rs:521-535`). Token service không bao giờ được lưu `rawToken` để chuyển tiếp tiếp sang service thứ ba (`pkg/common/auth/auth.go:737-738`). Thiếu khóa hoặc nạp khóa phát triển mà `ALLOW_DEV_KEYS != true` thì tiến trình dừng khởi động (`pkg/common/auth/jwks.go:92-94,139-141`, `services/payment/src/auth.rs:428-433,467-471`).
- **Allowlist theo từng RPC và bỏ qua metadata `x-user-*`:**
  - Go: `GRPCUnaryServerInterceptor` (`pkg/common/auth/auth.go:705-743`) chỉ đọc header `authorization`, bỏ qua hoàn toàn `x-user-id`, `x-user-role`, `x-shop-id`. Bảng `internalRPCs` (`pkg/common/auth/auth.go:43-276`) khai báo 222 RPC không công khai, gồm 25 RPC có danh sách service được phép gọi bằng token service và 197 RPC đặt `nil` (chỉ nhận JWT người dùng). Bảng `publicRPCs` (`pkg/common/auth/auth.go:282-325`) khai báo 42 RPC cho phép gọi ẩn danh và từ chối mọi token service. Test `TestAllGoServiceRPCsAreClassified` (`pkg/common/auth/grpc_trust_test.go:697`) ép mọi RPC Go sinh từ protobuf đều phải nằm trong đúng một trong hai bảng.
  - Rust (`payment`): `GrpcAuth::authenticate` (`services/payment/src/auth.rs:538-584`) xác minh token qua `USER_JWT_PUBLIC_JWKS` và `SERVICE_PUBLIC_JWKS`, chỉ nhận token service trên 8 RPC trong `SERVICE_METHOD_ALLOWLIST` (`services/payment/src/auth.rs:87-96`), toàn bộ giới hạn cho `order-service`.
- **6 vai trò quản trị:** `super_admin`, `admin`, `moderator`, `cskh`, `accountant`, `ops` cùng 56 quyền được định nghĩa tại một nguồn `pkg/common/auth/capabilities.json:1-68`, nhúng trực tiếp vào Go (`pkg/common/auth/capabilities.go:84-139`), nhúng vào Rust (`services/payment/src/auth.rs:66,110-181`) và ánh xạ 1:1 ở web BFF (`web/src/lib/admin-rbac.ts:10-133`). Quyền quản trị luôn từ chối token service (`pkg/common/auth/capabilities.go:190-195`, `services/payment/src/auth.rs:204-215`). Quy tắc phân bậc `RoleRank` chặn thao tác ngang cấp hoặc vượt cấp (`pkg/common/auth/capabilities.go:155-176`, `web/src/lib/admin-rbac.ts:61-70,158-165`), còn các hành động nhạy cảm (tạm khóa cửa hàng, duyệt hoàn tiền lớn) áp dụng phê duyệt 2 người `maker != checker` (`web/src/lib/admin-rbac.ts:249-264`).
- **Cô lập tiến trình và cổng mạng:** cả 14 Dockerfile (13 service backend và `web`) chạy dưới user không phải root `USER 10001:10001` (`services/*/Dockerfile`, `web/Dockerfile:40`). Không cổng gRPC 5005x nào được công bố ra host; các cổng cơ sở dữ liệu, Redis, NATS và HTTP vận hành trong `docker-compose.yml` đều bind `127.0.0.1` (`docker-compose.yml:1,10-11,69-70,90-92,208-744`). Kiểm tra thu hồi token theo phiên hiện có thêm tại `services/assistant/internal/httpserver/server.go:142-148` (SSE) và bước bắt tay của `services/chat/internal/ws/handler.go:309-318` (WebSocket).

---

## 3. Đối chiếu 5 mục còn mở của báo cáo 0A §5

Đối chiếu trực tiếp 5 rủi ro còn lại ghi ở `docs/SECURITY_0A_REPORT.md` §5 với trạng thái mã nguồn tại `971808e0`:

| # | Mục còn mở trong báo cáo 0A §5 | Trạng thái hiện nay | Kiểm soát trong mã nguồn (`file:dòng`) |
|---|---|---|---|
| 1 | Khóa HS256 dùng chung cho service và người dùng | **Đã đóng** (Đã lên prod) | Chuyển sang EdDSA (Ed25519) + JWKS tách biệt; chỉ `user` giữ `USER_JWT_PRIVATE_KEY`, mỗi service có `SERVICE_JWT_PRIVATE_KEY` riêng (`pkg/common/auth/jwks.go:75-158`, `services/user/cmd/user/main.go:139`, `services/payment/src/auth.rs:370-504`). |
| 2 | Token service mang vai trò `admin` | **Đã đóng** (Đã lên prod) | Xác minh bắt buộc `kid == service == sub` kèm allowlist theo từng RPC (`pkg/common/auth/auth.go:43-276,557`, `services/payment/src/auth.rs:87-96,529`); mọi kiểm tra capability quản trị đều từ chối token service (`pkg/common/auth/capabilities.go:191`, `services/payment/src/auth.rs:205`). |
| 3 | Handler coi người gọi không có claims là nội bộ | **Đã đóng** (Đã lên prod) | Toàn bộ RPC Go được phân loại bắt buộc qua `TestAllGoServiceRPCsAreClassified` (`pkg/common/auth/grpc_trust_test.go:697`). Các handler nêu ở 0A đều từ chối ẩn danh (`services/product/internal/server/server.go:1794-1798`, `services/cart/internal/server/server.go:219-223`, `services/user/internal/service/server.go:1296-1303`, `services/promotion/internal/service/promotion.go:3122-3130`). Bốn RPC nội bộ từng còn nhận JWT người dùng (`ReserveStock`, `CreateShipment`, `CreatePayment`, `CancelPayment`) đã siết về chỉ nhận token `order-service` (`33a5db21`, `925193c4`). |
| 4 | Downstream không kiểm tra thu hồi `jti` | **Vẫn mở** | Chỉ gateway, `assistant` SSE và bước bắt tay WebSocket `chat` kiểm tra Redis. gRPC interceptor (`pkg/common/auth/auth.go:727-731`, `v-06`), SSE thanh toán (`services/payment/src/http.rs:550-561`, `v-15`) chưa kiểm tra thu hồi; nhánh kiểm định kỳ WebSocket `chat` cho qua khi Redis lỗi (`services/chat/internal/ws/handler.go:341-347`, `v-21`). |
| 5 | Cổng ops, DB và NATS mở ra host | **Đóng một phần** | Cổng hạ tầng và ops trong `docker-compose.yml` đã bind `127.0.0.1` (`docker-compose.yml:10-11,69-70,90-92,208-744`), cổng 5005x không công bố ra host. Tuy nhiên NATS trong mạng nội bộ vẫn chạy không xác thực, không TLS và không ACL theo subject (`docker-compose.yml:87-89`, `ARCH-01`). |

---

## 4. Bảng phát hiện

### Tổng hợp số liệu

Số liệu dưới đây được đếm trực tiếp từ 47 dòng trong bảng phát hiện bên dưới (gồm 37 ứng viên `v-01` đến `v-37`, 1 mục kiến trúc `ARCH-01`, 3 đầu mối nhóm E `E-01` đến `E-03` và 6 mục sổ cái/an toàn tiền `L-29` đến `L-34`). Mức `P0`–`P3` thể hiện mức ưu tiên xử lý theo tác động nghiệp vụ và khả năng tiếp cận; các mục chỉ kích hoạt khi bật tích hợp bên thứ ba thật được xếp `P2` (chặn bật chế độ thật).

| Mức | Tổng | Đã lên prod | Trên tàu 2, chưa lên prod | Sửa một phần | Chưa sửa | Đóng / Giữ theo thiết kế |
|---|---:|---:|---:|---:|---:|---:|
| **P0** | 3 | 0 | 2 | 0 | 1 | 0 |
| **P1** | 5 | 3 | 1 | 0 | 0 | 1 |
| **P2** | 26 | 8 | 3 | 2 | 13 | 0 |
| **P3** | 13 | 0 | 0 | 1 | 11 | 1 |
| **Tổng cộng** | **47** | **11** | **6** | **3** | **25** | **2** |

### Danh sách chi tiết phát hiện

| Mã | Mức | Mô tả | Trạng thái | Commit | `file:dòng` kiểm soát (hoặc vị trí hiện tại) |
|---|---|---|---|---|---|
| `v-01` | P1 | Quyền `categories.write` từng cho phép `moderator` và `ops` sửa `commission_rate_bps` mà không cần `fees.category.write`. | Đã lên prod | `edfc19d5`, `13f39215` | `services/product/internal/server/server.go:185-195,355-357`; `services/gateway/internal/router/handlers_product.go:324-348,406-428`; `web/src/app/api/admin/categories/route.ts:47`; `web/src/app/api/admin/categories/[id]/route.ts:29`; `web/src/features/admin/AdminCategoriesPanel.tsx:55` |
| `v-02` | P2 | Mọi service kết nối PostgreSQL bằng cùng một tài khoản superuser `nexusmart`, làm mất rào cản tách DB và cho phép tắt trigger bảng `audit_logs`. | Chưa sửa | — | `docker-compose.yml:7,27,171-714`; `infra/postgres/init-dbs.sql:5-14`; `deploy/k8s/create-secrets.sh:150,332-430`; `services/user/migrations/0001_init.sql:101-108` |
| `v-03` | P3 | SeaweedFS S3 chạy tắt IAM (`-s3.iam=false`) trong mạng nội bộ. | Chưa sửa | — | `docker-compose.yml:131-147` |
| `v-04` | P2 | Webhook PayOS đối khớp thanh toán bằng trường `description` mà không ràng buộc với `orderCode` đã ký (prod đang chạy `mock`). | Chưa sửa | — | `services/payment/src/webhook_security.rs:236-254,536-551`; `services/payment/src/service.rs:2263,2395-2402` |
| `v-05` | P2 | `provider_tx_id` lấy từ webhook PayOS và từ polling/đối soát không thống nhất, có nguy cơ ghi sổ hai lần và tự hoàn tiền khi bật PayOS thật. | Chưa sửa | — | `services/payment/src/webhook_security.rs:216-233`; `services/payment/src/vietqr.rs:543-549` |
| `v-06` | P2 | Interceptor gRPC ở các service phía sau chỉ kiểm tra chữ ký và hạn JWT, không kiểm tra thu hồi `jti` hoặc `revoked_before`. | Chưa sửa | — | `pkg/common/auth/auth.go:727-731` |
| `v-07` | P2 | `ProductService.ReserveStock` từng nhận JWT người dùng bất kỳ; nay đã siết chỉ nhận token `order-service`. | Đã lên prod | `33a5db21` | `pkg/common/auth/auth.go:125`; `services/product/internal/server/server.go:1905-1915`; `services/order/internal/service/checkout.go:432`; `services/order/internal/service/returns.go:2150` |
| `v-08` | P3 | Thuộc tính `color_hex` của biến thể được đưa trực tiếp vào `style={{ backgroundColor }}` mà chưa kiểm định định dạng màu. | Chưa sửa | — | `web/src/features/site/SitePdpView.tsx:257-264,1695`; `web/src/features/site/SiteProductCard.tsx:278` |
| `v-09` | P2 | Công cụ `add_to_cart` của Trợ lý AI từng tự xác nhận phía máy chủ; nay chỉ trả thẻ xác nhận read-only để khách hàng tự chọn nút trên giao diện. | Trên tàu 2, chưa lên prod | `1a6ec392`, `02fdd431`, `8827206f` | `services/assistant/internal/tools/registry.go:209-214,1070-1080`; `services/assistant/internal/service/chat.go:1397,1700`; `web/src/app/api/assistant/chat/route.ts:54` |
| `v-10` | P2 | Trợ lý AI từng trả báo cáo kinh doanh của cửa hàng mình khi người bán hỏi trên website cửa hàng khác; nay chỉ bật `get_seller_report` khi `sellerShop == siteShop`. | Trên tàu 2, chưa lên prod | `1a6ec392`, `8827206f`, `348f8701` | `services/assistant/internal/tools/registry.go:146-153,231-238,1191-1219`; `services/assistant/internal/service/chat.go:1391,1418-1423` |
| `v-11` | P2 | Bộ lọc ảnh Tin nhắn từng bỏ sót NAT64 và nhiều dải IP đặc biệt, không giới hạn cổng allowlist và lộ IP/DNS trong câu lỗi. | Đã lên prod | `eadaf8f6` | `services/chat/internal/validator/image.go:37,55-88,269-290,331-350,401-450,572-632`; `docker-compose.yml:738` |
| `v-12` | P3 | Bộ lọc PDF giấy tờ KYC chỉ quét chuỗi từ khóa thô nên có thể bị vượt qua bằng cú pháp PDF hoặc stream nén. | Chưa sửa | — | `services/gateway/internal/router/handlers_kyc.go:43-51,426-432` |
| `v-13` | P2 | `/readyz` từng trả `err.Error()` thô (đã xóa trên `pkg/common` và `assistant`); riêng `/metrics` và `/readyz` ở gateway vẫn không gắn xác thực trong router. | Sửa một phần (Đã lên prod / Tàu 2) | `de054d96`, `4aebfbfc` | `pkg/common/metrics/metrics.go:170-183`; `services/assistant/internal/httpserver/server.go:92-105`; phần còn mở: `services/gateway/internal/router/router.go:118-123` |
| `v-14` | P2 | `PaymentService.CreatePayment` và `CancelPayment` từng nhận JWT khách hàng/admin; nay chỉ nhận token `order-service` kèm 4 dạng `idempotency_key` cố định. | Đã lên prod | `925193c4` | `services/payment/src/auth.rs:88,90`; `services/payment/src/grpc.rs:227-234,366-376,1661-1707`; `services/order/internal/service/checkout.go:598-603`; `services/order/internal/service/lifecycle.go:1534-1539`; `services/order/internal/service/address_update.go:1491,1612` |
| `v-15` | P2 | Endpoint SSE thanh toán `payment_events_sse` chỉ kiểm chữ ký JWT, không kiểm thu hồi `jti`/`revoked_before`. | Chưa sửa | — | `services/payment/src/http.rs:550-561` |
| `v-16` | P2 | `ShippingService.CreateShipment` từng nhận JWT người bán không đối chiếu chủ đơn; nay chỉ nhận token `order-service`. | Đã lên prod | `33a5db21` | `pkg/common/auth/auth.go:214`; `services/shipping/internal/grpcserver/server.go:138-145`; `services/order/internal/service/lifecycle.go:918`; `services/order/internal/service/batch_ship.go:201`; `services/order/internal/service/address_update.go:1043` |
| `v-17` | P1 | `POST /api/v1/auth/handoff` từng đổi access token 15 phút thành phiên refresh 7 ngày và vượt qua `revoked_before`; nay ràng với phiên nguồn còn sống, kiểm thu hồi và giới hạn hạn dùng không quá phiên gốc. | Đã lên prod | `63451376` | `services/user/internal/security/redis_store.go:208-219,853-947`; `services/user/internal/service/google_oauth.go:972,1013-1226,1275`; `services/user/internal/service/server.go:950,1079`; `services/user/internal/service/governance.go:879` |
| `v-18` | P2 | `RevokeSession` khi thu hồi phiên thiết bị khác hoặc `revoke_others` không thu hồi `jti` của access token thiết bị đó, để token sống tối đa 15 phút. | Chưa sửa | — | `services/user/internal/service/sessions_email.go:159-217` |
| `v-19` | P2 | Tài khoản đã liên kết Google OAuth chưa có chức năng gỡ liên kết (Google OAuth đang tắt trên prod). | Chưa sửa | — | `services/user/internal/service/google_oauth.go:717-719` |
| `v-20` | P2 | Mọi đơn vị vận chuyển dùng chung một secret HMAC webhook và chữ ký không bao gồm `{carrier}` (prod đang chạy `mock`). | Chưa sửa | — | `services/shipping/internal/webhook/handler.go:47-65,78-95,129-137` |
| `v-21` | P2 | WebSocket Tin nhắn kiểm tra thu hồi lúc mở kết nối nhưng nhánh kiểm định kỳ `checkSessionValid` có cửa sổ trễ 5–30 giây và cho qua (fail-open) khi Redis lỗi. | Chưa sửa | — | `services/chat/internal/ws/handler.go:28-29,309-353` |
| `v-22` | P2 | `ListOrdersNeedingReview` và các nhánh `ListOrders` dùng quyền quản trị từng trả số điện thoại người nhận không che; nay che qua `logger.MaskPhone`. | Đã lên prod | `3d190c47` | `services/order/internal/service/service.go:199-221`; `services/order/internal/service/reports.go:579`; `services/order/internal/service/lifecycle.go:92-137,261-262` |
| `v-23` | P3 | Hủy đơn kênh `MARKETPLACE` trạng thái `PENDING` kéo theo hủy các đơn cùng nhóm của cửa hàng khác (web không tạo nhóm này). | Chưa sửa | — | `services/order/internal/store/postgres.go:1314-1377`; `services/order/internal/service/lifecycle.go:617-628` |
| `v-24` | P3 | Tombstone sản phẩm đã xóa trong `search` có thể lệch khi gặp race cập nhật đồng thời giữa event xóa và lập chỉ mục lại. | Chưa sửa | — | `services/search/internal/indexer/indexer.go:517-555`; `services/search/queries/search.sql:378-379,448-455` |
| `v-25` | P3 | Slug sản phẩm và cửa hàng đặt duy nhất toàn cục trên toàn nền tảng, cho phép chiếm trước tên slug. | Chưa sửa | — | `services/product/migrations/000005_add_product_slug.sql:9-11`; `services/user/migrations/0005_add_shop_slug.sql:23-25` |
| `v-26` | P1 | `GET /api/v1/seller/flash-sales` từng trả cả sản phẩm Flash Sale của cửa hàng khác và cửa hàng bị tạm khóa; nay lọc theo `claims.ShopID` ở cả `promotion` và gateway. | Đã lên prod | `edfc19d5` | `services/promotion/internal/store/store.go:96,1239`; `services/promotion/internal/service/flash_w2b.go:194-225`; `services/gateway/internal/router/handlers_promotion.go:1166-1208` |
| `v-27` | P3 | Cột `code` của bảng mã giảm giá đặt `UNIQUE` toàn cục nên có thể bị chiếm trước giữa các cửa hàng. | Chưa sửa | — | `services/promotion/internal/store/migrations/001_init.sql:5` |
| `v-28` | P3 | Cache từ khóa thịnh hành của `search` lưu theo bucket 7 ngày (TTL 8 ngày), không loại ngay từ khóa vừa bị quản trị cấm. | Chưa sửa | — | `services/search/internal/store/trending.go:17-21` |
| `v-29` | P3 | Danh sách loại trừ cửa hàng bị tạm khóa gửi sang Meilisearch bị giới hạn trần 500 cửa hàng trong bộ lọc truy vấn. | Chưa sửa | — | `services/search/internal/meili/filter.go:93-104`; `services/search/queries/search.sql:226-230` |
| `v-30` | P3 | `CalculateFee` không in mã kho lấy hàng ra lỗi nhưng cho phép suy đoán tỉnh/phường kho lấy hàng thông qua thăm dò biểu phí theo vùng đích. | Chưa sửa | — | `services/shipping/internal/service/shipping.go:509-558`; `services/shipping/internal/carrier/ghn.go:238`; `services/shipping/internal/carrier/fallback.go:185` |
| `v-31` | P2 | Đổi tên miền phụ đồng thời từng có nguy cơ nhận nhầm hoặc xóa bản ghi DNS Cloudflare của cửa hàng khác; nay khóa theo host và cấm nhận/xóa bản ghi ngoài sở hữu. | Đã lên prod | `67d6bf01` | `services/user/internal/cloudflare/live.go:213-263`; `services/user/internal/service/sites.go:250-303,396,432-438,629,661-667` |
| `v-32` | P2 | `GET /api/shops/locations` từng trả `Cache-Control: public, max-age=300` kể cả khi đã đăng nhập và có `Set-Cookie` xoay phiên; nay trả `private, no-store` khi có phiên hoặc `Set-Cookie`. | Đã lên prod | `13f39215` | `web/src/app/api/shops/locations/route.ts:9-72` |
| `v-33` | P3 | Website cửa hàng bị tạm khóa từng còn phục vụ từ fetch cache của Next; đã chuyển đọc website cửa hàng và dữ liệu ngắn hạn sang `no-store`, còn 2 route quản trị chưa xóa cache host bộ nhớ (trần 3 giây). | Sửa một phần (Đã lên prod) | `c8a4e6dd`, `3bedb313` | `web/src/features/site/siteContext.server.ts:146-150`; `web/src/lib/server/siteLookup.ts:51-64,110-112`; `web/src/lib/server/gateway.ts:70-71,356-357`; phần còn mở: `web/src/app/api/admin/approvals/shop/[id]/decide/route.ts:36-43`, `web/src/app/api/admin/shops/[id]/unsuspend/route.ts:31-38`, `web/src/lib/server/config.ts:242-246` |
| `v-34` | P3 | Khóa HMAC-SHA256 xác thực tệp sao lưu chỉ dẫn xuất từ passphrase bằng một vòng `SHA-256` không dùng KDF chậm. | Chưa sửa | — | `tools/backup/backup.sh:814-817`; `tools/backup/k8s-cronjob.yaml:289-292`; `tools/backup/restore-drill.sh:209-210` |
| `v-35` | P2 | Mã handoff OAuth được chuyển hướng sang tên miền riêng của website cửa hàng (Google OAuth và Cloudflare live đang tắt trên prod). | Chưa sửa | — | `web/src/app/api/auth/google/callback/route.ts:193-213` |
| `v-36` | P2 | `/api/metrics` từng rơi xuống nhánh kiểm tra IP khi đặt `METRICS_TOKEN` nhưng thiếu/sai Bearer (đã đóng); khi không đặt `METRICS_TOKEN` vẫn dựa vào kiểm tra header IP và `cf-connecting-ip`. | Sửa một phần (Đã lên prod) | `de054d96` | `web/src/lib/server/metrics.ts:344-384` |
| `v-37` | P2 | Middleware chuyển hướng 308 mọi trang GET (kể cả `/reset-password` kèm query token) từ tên miền phụ sang tên miền riêng do người bán kiểm soát DNS (`CF_MODE=mock` trên prod). | Chưa sửa | — | `web/src/middleware.ts:286-301`; `web/src/lib/site/host.ts:442-465` |
| `ARCH-01` | P2 | NATS JetStream chạy trong mạng nội bộ không xác thực, không TLS và không ACL theo subject, cho phép bên vào được mạng nội bộ phát sự kiện giả như `payment.succeeded`, `order.completed`. | Chưa sửa | — | `docker-compose.yml:87-95` |
| `E-01` | P2 | Web Push từng dùng chung một circuit breaker, tính lỗi dial IP bị cấm vào breaker, thiếu 11 dải IP đặc biệt và có thể panic khi DNS trả rỗng `ips[0]`. | Đã lên prod | `add9fb20` | `services/notification/internal/push/webpush.go:47,201-231,327,341,521-557,589,603-613` |
| `E-02` | P2 | Đổi hàng từng không so sánh giá phân loại đích với phân loại đã mua trước khi tạo đơn thay thế 0₫; nay chặn với `409 EXCHANGE_PRICE_HIGHER`. | Trên tàu 2, chưa lên prod | `f6b2fd9b` | `services/order/internal/service/returns.go:295,1993-2069,2139`; `services/gateway/internal/httpx/response.go:212` |
| `E-03` | P3 | Gateway vẫn nhận `sales_channel=MARKETPLACE` khi gọi API trực tiếp (web BFF không gửi), cho phép dùng mã giảm giá nền tảng/xu của chính người gọi. | Giữ theo thiết kế | — | `services/gateway/internal/router/sales_channel.go:18-40`; `services/gateway/internal/router/handlers_order.go:575` |
| `L-29` | P0 | Đơn thanh toán trực tuyến có phụ phí đổi địa chỉ (`address-surcharge:*`): hoàn tiền vượt số tiền payment gốc gây `RefundExceedsPaid`, và phụ phí không được quyết toán khi đơn hoàn tất (`REF-01`, `ESC-02`). | Chưa sửa | — | `services/order/internal/service/address_update.go:1612-1635`; `services/order/internal/service/lifecycle.go:665`; `services/order/internal/service/returns.go:1238`; `services/payment/src/service.rs:11769-11820,14112` |
| `L-30` | P0 | Trả hàng một phần có phí trả hàng do khách hàng chịu lớn hơn giá trị món trả từng trừ nhầm vào tiền món giữ lại của người bán (`REF-02`); nay giới hạn theo `buyer_withheld_vnd`, phần vượt hạch toán về nền tảng. | Trên tàu 2, chưa lên prod | `60d91245` | `proto/nexusmart/payment/v1/payment.proto:673`; `services/order/migrations/0027_return_buyer_fee_withheld.sql`; `services/order/internal/store/return_partial.go:56-116`; `services/order/internal/service/returns.go:2296-2308`; `services/payment/src/domain.rs:1187-1212`; `services/payment/src/ledger.rs:925-965`; `services/payment/src/grpc.rs:1611`; `services/payment/src/service.rs:6232-6245` |
| `L-31` | P0 | Yêu cầu rút tiền của người bán từng không trừ nợ `seller_fee_receivable:<shop>` (`PAY-01`); nay khóa đồng thời tài khoản nợ và chặn rút vượt `available - fee_receivable`. | Trên tàu 2, chưa lên prod | `359270a7` | `services/payment/src/domain.rs:1481-1505`; `services/payment/src/ledger.rs:1399`; `services/payment/src/service.rs:5804,5838` |
| `L-32` | P1 | Hoàn tiền sau quyết toán cho đơn đã `released` từng trừ `seller_pending` (tiền giữ 72 giờ của đơn khác) trước `seller_available` (`ESC-01`); nay trừ `seller_available` trước. | Trên tàu 2, chưa lên prod | `359270a7` | `services/payment/src/domain.rs:3422-3485,3583,3668-3672`; `services/payment/src/ledger.rs:821-865`; `services/payment/src/service.rs:3612,4047,6266,6500-6545` |
| `L-33` | P2 | Nhóm 9 lỗi biên sổ cái/đối soát mức P2 từ T24 (`REF-03`, `REF-04`, `ESC-03`, `PAY-02`, `PAY-03`, `COD-01`/`FEE-02`, `COD-02`, `COD-03`, `IDEM-02`). | Chưa sửa | — | `services/payment/src/service.rs:1515-1545,5880,6020-6063,7191-7382,11908-11912,12507,13469,13939`; `services/order/internal/service/returns.go:1291-1324` |
| `L-34` | P1 | Khóa idempotency `escrow-settle:{order_id}:{shop_id}` và `escrow-release:{order_id}:{shop_id}` không chứa `payment_id` (`IDEM-01`); đã xác minh không có đường tạo hai phân bổ hoạt động trùng `(order_id, shop_id)` vì phụ phí giữ `order_id` tổng hợp riêng. | Đóng (không sửa) | — | `services/payment/migrations/0023_reconciliation_online_providers_and_surcharge.sql:22-48`; `services/payment/src/ledger.rs:651,670`; `services/payment/src/service.rs:2406-2407` |

*Ghi chú bổ sung trên tàu 2:* ngoài các mã trên, `services/assistant` còn có hai bản gia cố liên quan bảo mật đã vào `origin/release/r2-t2` tại `d5b4519d` (bắt buộc `SERVICE_JWT_PRIVATE_KEY` khi khởi động tại `services/assistant/cmd/server/main.go:588` sau khi cấp khóa riêng ở `39ea971b` đã lên prod; fail-closed khi không kiểm tra được từ khóa cấm lúc lưu hồ sơ Trợ lý AI tại `services/assistant/internal/service/profile.go:278-294`).

---

## 5. Phần còn mở

### 5.1. An toàn tiền mức P0

- **`L-29` (P0 — phụ phí đổi địa chỉ làm hỏng hoàn tiền và kẹt ký quỹ):**
  - *Lý do chưa sửa:* bản sửa (T27) đang qua vòng rà soát thứ 3 do phát sinh lỗi trên bài kiểm tra tích hợp PostgreSQL thật; dự kiến tách sang đợt phát hành sau.
  - *Giảm thiểu hiện có:* môi trường vận hành hiện chạy VietQR và Ví ZaloPay ở chế độ `mock`, nên sai lệch chỉ nằm trong sổ cái thử nghiệm, chưa gây mất tiền thật (log vận hành ghi nhận 0 ca phát sinh).
  - *Việc cần làm:* hoàn thiện vòng sửa T27 (tách từng chân hoàn tiền theo nguồn thanh toán gốc và phụ phí, quyết toán phụ phí khi đơn hoàn tất), vượt qua đủ `make test-db` với kịch bản đơn đang `REFUNDING` lúc nâng cấp rồi mới bật thanh toán thật.

### 5.2. Thu hồi token `jti` ở tầng downstream và phiên thiết bị (`v-06`, `v-15`, `v-18`, `v-21`)

- **Mức:** P2.
- **Lý do chưa sửa:** việc đưa kiểm tra Redis vào mọi lời gọi gRPC nội bộ (11 service) và sang Rust `payment` đòi hỏi thêm kết nối Redis, cấu hình circuit breaker/fallback và đánh đổi độ trễ trên mọi hop nội bộ; riêng `v-18` cần ánh xạ thêm `family_id -> danh sách jti đang sống` hoặc lưu claim `sid` trong JWT.
- **Giảm thiểu hiện có:**
  - Mọi yêu cầu REST từ bên ngoài đều đi qua `gateway`, nơi `RedisRevocationChecker` kiểm tra cả `user:revoked_jti:<jti>` và `user:revoked_before:<sub>` và fail-closed `503` khi Redis lỗi (`services/gateway/internal/middleware/auth.go:33-115`).
  - Access token có thời hạn ngắn 15 phút (`pkg/common/auth/auth.go:22`).
  - Cổng gRPC 5005x và HTTP nội bộ không mở ra internet.
  - Riêng WebSocket Tin nhắn đã kiểm tra thu hồi và fail-closed ở bước mở kết nối (`services/chat/internal/ws/handler.go:309-318`), còn SSE Trợ lý AI đã kiểm tra thu hồi fail-closed (`services/assistant/internal/httpserver/server.go:142-148`).
- **Việc cần làm:**
  - Đổi nhánh lỗi Redis trong `checkSessionValid` của WebSocket Tin nhắn (`services/chat/internal/ws/handler.go:341-347`) sang fail-closed (đóng kết nối sau một số lần lỗi liên tiếp).
  - Bổ sung kiểm tra `revoked_jti`/`revoked_before` cho `payment_events_sse` (`services/payment/src/http.rs:550-561`) và gRPC interceptor (`pkg/common/auth/auth.go:727-731`, dùng `pkg/common/auth/revocation.go`).
  - Với `v-18`, lưu tập `jti` theo `family_id` trong Redis hoặc gắn `sid` vào claims để `RevokeSession` vô hiệu hóa ngay access token của phiên bị thu hồi.

### 5.3. Cách ly hạ tầng nội bộ: NATS không xác thực (`ARCH-01`) và tài khoản DB dùng chung (`v-02`)

- **Mức:** P2.
- **Lý do chưa sửa:** thay đổi cách xác thực NATS và phân tách 11 user PostgreSQL không có quyền superuser chạm toàn bộ chuỗi kết nối ở compose, Helm, script tạo secret, migration và sao lưu/khôi phục; chưa thực hiện trong đợt ổn định hiện tại.
- **Giảm thiểu hiện có:** cả PostgreSQL và NATS đều không mở cổng ra internet (compose chỉ bind `127.0.0.1`), 14/14 container chạy dưới user không phải root `10001:10001`, và mỗi service trỏ tới một tên DB riêng trong cấu hình.
- **Việc cần làm:**
  - Tách 11 role PostgreSQL quyền tối thiểu (mỗi service chỉ đọc/ghi đúng DB của mình, không có quyền `SUPERUSER` để không thể tắt trigger `audit_logs` và `ledger_entries`); tách riêng role chạy migration.
  - Bật xác thực NATS JetStream (user/NKey theo từng service), TLS nội bộ và phân quyền publish/subscribe theo tiền tố subject (`order.*` chỉ cho `order`, `payment.*` chỉ cho `payment`, `shipment.*` chỉ cho `shipping`…).

### 5.4. Nhóm chặn trước khi bật tích hợp thật (`v-04`, `v-05`, `v-19`, `v-20`, `v-35`, `v-37`)

- **Mức:** P2 (chặn bật live).
- **Lý do chưa sửa:** trên môi trường vận hành hiện tại, VietQR/ZaloPay/GHN/GHTK chạy `mock`, `CF_MODE=mock` và Google OAuth đang tắt, nên ưu tiên xử lý trước các lỗ hổng với được ngay trên prod.
- **Giảm thiểu hiện có:** toàn bộ các tích hợp thật liên quan đều đang tắt trên môi trường vận hành.
- **Việc cần làm (bắt buộc trước khi bật chế độ thật):**
  - **Trước khi bật PayOS thật (`v-04`, `v-05`):** đối khớp webhook theo `orderCode` đã ký thay vì tin `description`; chuẩn hóa một nguồn `provider_tx_id` duy nhất giữa webhook, polling và đối soát.
  - **Trước khi bật đơn vị vận chuyển thật (`v-20`):** cấu hình secret HMAC riêng cho từng đơn vị vận chuyển và đưa `{carrier}` vào chuỗi ký.
  - **Trước khi bật Cloudflare tên miền riêng và Google OAuth (`v-19`, `v-35`, `v-37`):** loại trừ `/reset-password` khỏi chuyển hướng 308 sang tên miền riêng (`web/src/lib/site/host.ts:442-465`); không gửi mã handoff OAuth qua query tới tên miền riêng ngoài kiểm soát; bổ sung RPC và giao diện gỡ liên kết Google (khi tài khoản đã có mật khẩu).

### 5.5. Phần tồn đọng ở cổng vận hành (`v-13`, `v-36`) và nhóm sổ cái P2 (`L-33`)

- **`v-13` và `v-36` (P2 — sửa một phần):**
  - *Lý do chưa đóng hẳn:* `/metrics` và `/readyz` trên gateway chưa đặt xác thực ở tầng router (`services/gateway/internal/router/router.go:118-123`); môi trường vận hành chưa đặt `METRICS_TOKEN` vì cấu hình scrape của Prometheus (`deploy/observability/prometheus/prometheus.yml:28-79`) và annotation Helm (`deploy/helm/web/templates/deployment.yaml:24-28`) chưa gửi Bearer token.
  - *Giảm thiểu hiện có:* `/readyz` đã bỏ lỗi thô trên mọi service (`de054d96` đã lên prod, `4aebfbfc` cho `assistant` trên tàu 2); `/api/metrics` trên `web` chặn lưu lượng ngoài Cloudflare qua `cf-connecting-ip` (`web/src/lib/server/metrics.ts:356-359`). Lưu ý rằng phạm vi lộ `/metrics` và `/readyz` của gateway ra internet chưa xác nhận được bằng tệp cấu hình tunnel trong container do hạn chế quyền đọc.
  - *Việc cần làm:* tách cổng ops riêng hoặc yêu cầu Bearer token trên `/metrics` của gateway; bật `METRICS_TOKEN` đồng bộ với cấu hình `bearer_token` / `ServiceMonitor` của Prometheus; kiểm tra trực tiếp quy tắc định tuyến tunnel để chắc chắn `/metrics` và `/readyz` không lộ ra internet.
- **`L-33` (P2 — 9 lỗi biên sổ cái/đối soát T24):**
  - *Lý do chưa sửa:* tác động nhỏ hơn nhóm P0/P1 hoặc chỉ xảy ra ở điều kiện biên (như `PAYMENT_SELLER_HOLD_HOURS = 0`, `fee_bps > 0` cho COD, hay ngân hàng chi hộ thật); để sau bản phát hành.
  - *Giảm thiểu hiện có:* production dùng `PAYMENT_SELLER_HOLD_HOURS = 72`, mức phí COD mặc định `0 bps`, chi hộ ngân hàng đang chạy `MOCKBANK-*`.
  - *Việc cần làm:* xử lý lần lượt `REF-03`, `REF-04`, `ESC-03`, `COD-01`/`FEE-02`, `COD-02`, `COD-03`, `PAY-02`, `IDEM-02`; riêng `PAY-03` (trạng thái `PROCESSING`/`FAILED` và bù trừ khi chi hộ thất bại) phải hoàn thành trước khi nối ngân hàng chi hộ thật. Riêng `L-31` đã sửa ở backend trên tàu 2 nhưng UI tài chính người bán vẫn hiện `available_vnd` thuần chưa trừ nợ phí, cần bổ sung trường `withdrawable_vnd` vào `GetSellerBalance` ở đợt sau.

### 5.6. Các mục P3 và phần dư để sau bản phát hành

| Mã | Lý do chưa sửa | Giảm thiểu hiện có | Việc cần làm |
|---|---|---|---|
| `v-03` | Đổi sang bật IAM trên SeaweedFS cần cấp phát và đồng bộ khóa mới cho `gateway` và backup. | SeaweedFS chỉ nằm trong mạng nội bộ, không mở cổng ra host (`docker-compose.yml:130`). | Bật `-s3.iam=true` kèm chính sách quyền tối thiểu theo bucket. |
| `v-08` | Rủi ro thấp trên React inline style (không chạy script trực tiếp), nằm ở thành phần hiển thị biến thể. | CSP trang chặn thực thi script nội tuyến không hợp lệ (`web/next.config.ts:41-42`). | Kiểm định `color_hex` khớp biểu thức `^#[0-9a-fA-F]{3,6}$` ở cả backend lẫn frontend. |
| `v-12` | Cần bộ phân tích cấu trúc PDF hoặc chuyển đổi sang ảnh thay vì lọc từ khóa thuần. | Tệp KYC lưu ở bucket riêng tư, tải về kèm `X-Content-Type-Options: nosniff` và `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'` (`services/gateway/internal/router/handlers_kyc.go:320-321`). | Rà cấu trúc PDF bằng parser chuyên dụng hoặc chuyển sang định dạng ảnh tĩnh khi duyệt KYC. |
| `v-17` (phần dư) | Giữ trần thời hạn cứng xuyên suốt mọi lần xoay refresh token của phiên handoff cần thêm cột `max_expires_at` (migration mới). | Handoff chỉ dùng cho luồng Google OAuth đa host (prod đang tắt); phiên sinh ra lúc redeem đã bị chặn ở hạn phiên gốc (`63451376`). | Thêm cột `max_expires_at` cho `refresh_tokens` và giới hạn trong `RefreshToken`. |
| `v-23` | Chỉ xảy ra trên nhóm đơn đa cửa hàng kênh `MARKETPLACE`. | Web BFF không bao giờ tạo checkout `MARKETPLACE`. | Tách logic hủy đơn `PENDING` theo từng cửa hàng nếu mở lại kênh `MARKETPLACE`. |
| `v-24` | Race hiếm gặp khi event xóa và cập nhật trùng thời điểm. | `UpsertProductFromEvent` và `TombstoneProduct` đã kiểm `source_updated_at` (`services/search/queries/search.sql:378-379,455`). | Bổ sung kiểm tra tích hợp đồng thời và khóa dòng theo `product_id` khi chạy reindex song song event xóa. |
| `v-25`, `v-27` | Đổi chỉ mục `UNIQUE` toàn cục sang theo cửa hàng kéo theo thay đổi tra cứu URL và hợp đồng mã giảm giá. | Chưa mở đăng ký tự do quy mô lớn; quản trị duyệt cửa hàng trước khi hoạt động. | Chuyển ràng buộc duy nhất slug sản phẩm và mã giảm giá của cửa hàng sang phạm vi `(shop_id, ...)`. |
| `v-28` | Từ khóa thịnh hành dùng bucket Redis theo ngày (TTL 8 ngày), không truy vấn lại danh sách từ cấm khi đọc. | Đầu vào từ khóa thịnh hành đã qua lọc ký tự/PII và ngưỡng tần suất tối thiểu `>= 3` (`services/search/internal/store/trending.go:21`). | Lọc danh sách từ khóa cấm khi trả kết quả thịnh hành hoặc xóa khỏi bucket khi thêm từ cấm mới. |
| `v-29` | Bộ lọc `ExcludedShopIDs` của Meilisearch đặt trần 500 cửa hàng để tránh vượt giới hạn truy vấn. | `search` hậu lọc lại kết quả theo tập cửa hàng bị tạm khóa đầy đủ từ PostgreSQL (`services/search/internal/service/search.go:608-623`). | Lưu trường `shop_suspended` trên tài liệu Meilisearch và đồng bộ theo sự kiện `user.shop_status_changed`. |
| `v-30` | Bản chất tính phí vận chuyển phụ thuộc tuyến nội tỉnh/liên tỉnh nên khó loại bỏ hoàn toàn suy đoán từ biểu phí. | Không trả mã tỉnh/phường kho lấy hàng trong phản hồi hay thông báo lỗi (`services/shipping/internal/service/shipping.go:546-556`); có rate limit theo IP (`services/gateway/internal/router/router.go`). | Áp hạn mức riêng chặt hơn cho `/api/v1/shipping/calculate-fee` theo `shop_id` + IP nếu cần hạn chế dò biểu phí. |
| `v-33` (phần dư) | Hai route quản trị tạm khóa/mở khóa cửa hàng chưa gọi xóa cache host bộ nhớ tiến trình. | Đọc website cửa hàng SSR và dữ liệu ngắn hạn đã bỏ Next fetch cache (`c8a4e6dd`, `3bedb313`); cache host bộ nhớ chỉ sống tối đa 3 giây (`web/src/lib/server/config.ts:244`). | Gọi `revalidateDomainCaches({ clearHostCache: true })` trong `admin/approvals/shop/[id]/decide` và `admin/shops/[id]/unsuspend`. |
| `v-34` | Tương thích ngược tệp `.hmac` của các bản sao lưu cũ. | Mã hóa AES-256-CBC dùng `pbkdf2 -iter 600000` (`tools/backup/restore-drill.sh:247`); passphrase sao lưu lưu ngoài repo. | Chuyển dẫn xuất khóa HMAC sang HKDF/PBKDF2 có tách khóa mã hóa và khóa MAC cho phiên bản sao lưu mới. |
| Biên T24 P3 | `FEE-01` (tràn `int64` ở giá trị > 4,6×10¹⁵₫), `FEE-03` (làm tròn xuống theo dòng SKU), `IDEM-03` (`SKIP LOCKED` quét VietQR hết hạn), trigger chặn `ledger_transactions` 0 dòng. | Không chạm ngưỡng thực tế với giới hạn đơn hàng và khóa sổ cái hiện có. | Bổ sung `mulDivNonNegInt64`, `SKIP LOCKED` và trigger kiểm tra 0 dòng ở đợt gia cố sau. |
| `E-03` | Chủ dự án chốt giữ `MARKETPLACE` tường minh ở gateway cho saga đa cửa hàng và bộ E2E. | Web BFF luôn gửi `STOREFRONT`; gọi trực tiếp chỉ dùng được mã giảm giá hoặc xu của chính tài khoản người gọi. | Không sửa trừ khi loại bỏ hoàn toàn kênh `MARKETPLACE` khỏi đặc tả. |

---

## 6. Ngoài phạm vi

Những nội dung sau **chưa** nằm trong phạm vi đợt rà bảo mật này:

1. **Kiểm thử xâm nhập động (pentest / DAST) trên môi trường vận hành thật:** đợt rà thực hiện bằng phân tích mã nguồn tĩnh, kiểm thử đơn vị, kiểm thử tích hợp cơ sở dữ liệu và E2E trên stack cục bộ; chưa chạy quét khai thác động trên máy chủ vận hành.
2. **Đánh giá bảo mật sâu cho phụ thuộc bên thứ ba:** ngoài các bước quét tự động cấu hình chạy tay trong CI (`govulncheck`, `cargo-audit`, Trivy quét image, IaC và secret tại `.github/workflows/ci.yml` và `.github/workflows/security.yml`), chưa kiểm toán mã nguồn của từng thư viện Go, crate Rust hoặc gói npm.
3. **Kiểm toán cấu hình hạ tầng ngoài mã nguồn:** không đọc được tệp cấu hình tunnel định tuyến bên trong container vận hành, tường lửa máy chủ, chính sách sao lưu/luân chuyển khóa bí mật ngoài repo hay cấu hình Cloudflare phía bảng điều khiển.
4. **Dịch vụ phụ trợ ngoài luồng thương mại chính:** dịch vụ `aiops` (chỉ bật theo profile observability) và công cụ giám sát nội bộ không thuộc danh sách rà từng điểm cuối của đợt này.
