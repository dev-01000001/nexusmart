# Ghi chú phát hành NexusMart

## v1.0.1 (14/12/2026)

- **Phiên bản:** `v1.0.1`
- **Ngày phát hành:** `14/12/2026`
- **Mã nguồn đối chiếu (SHA):** `85ac4150` *(nhánh `release/r2-t7`, tàu 7)*
- **Phạm vi bản vá:** bản vá trên `v1.0.0`, không đổi migration, proto, Docker Compose hay `.env`.

### Sửa lỗi

- **Trạng thái hoàn tiền khi khách hàng chịu phí trả hàng (`L-38`, P2 — `fa5f374b`):** khi yêu cầu trả hàng toàn phần đã hoàn tiền xong và phần phí gửi trả do khách hàng chịu bù đủ phần chênh, `order` chuyển cả đơn hàng và nhóm thanh toán sang trạng thái "Đã hoàn tiền" (`REFUNDED`) ở cả hai thứ tự sự kiện (trước đó danh sách đơn của người mua giữ mãi nhãn "Đang hoàn tiền"), đồng thời giữ nguyên số tiền thực hoàn (`refunded_vnd`). Chỉ áp dụng cho sự kiện hoàn tiền mới, không chạy lại cho đơn cũ (môi trường vận hành chưa có đơn trả hàng nào).
- **Mã và câu báo lỗi khi hoàn tiền thủ công vượt mức (`L-39`, P3 — `fa5f374b`):** quản trị viên tạo lệnh hoàn tiền thủ công vượt số tiền còn có thể hoàn nhận HTTP `409` với mã `REFUND_EXCEEDS_PAID` và câu báo rõ nguyên nhân, thay cho câu chung "Thông tin đã tồn tại trong hệ thống. Vui lòng kiểm tra lại." (các lời gọi nội bộ bằng token service vẫn giữ gRPC `AlreadyExists`).
- **Ẩn lựa chọn chuyển bù cho giao dịch ngoài VietQR (`L-40`, P3 — `fa5f374b`):** trang Đối soát & sổ cái chỉ hiển thị hành động "Yêu cầu chuyển bù" cho mục VietQR, không hiển thị cho ZaloPay và COD để khớp quy tắc ở máy chủ (`REF-04(b)`).
- **Website cửa hàng — khối Flash Sale trang chủ (`41edd570`, phiên 4):** khối Flash Sale trang chủ hiển thị đủ các sản phẩm nằm ngoài 500 sản phẩm tải sẵn, khắc phục việc cửa hàng có danh mục lớn bị mất khối Flash Sale (không đưa các sản phẩm bổ sung này vào lưới sản phẩm chung).

### Kiểm chứng và lỗi đã biết mới

- **Gate tàu 7 (`85ac4150`):** xanh toàn bộ — `make up` `rc=0`; `make e2e` 481 `PASS` / 0 `FAIL` / 1 `SKIP` (`TestE2E_W3B3_B1_ManualFault_SearchStoppedFallback`, như `v1.0.0`); `make e2e-web` 97/97; `make test-db` 11/11 service, 0 skip (`order` 968, `payment` 339); `make lint` 0 lỗi; `make test` 122 gói `ok`; web `lint` và `format:check` 0 lỗi, `check:data` 12/12, `test:unit` 1546/1546.
- **Kiểm chứng trên trình duyệt và PostgreSQL thật:** đi trình duyệt thật ở 390 px và 1440 px cho `L-38`, `L-39`, `L-40` đều **ĐẠT** (người mua, người bán, quản trị). Ca trả hàng một phần, ca đang `REFUNDING` và ca sự kiện đến ngược thứ tự được phủ bằng kiểm thử PostgreSQL thật (`TestPostgres_T38_BuyerFeeRefundedStatus`, 7 ca; cùng `pg_t39_l39_manual_refund_exceeds_code_user_vs_service_and_held_cap`). Phiên 4 đi trình duyệt khối Flash Sale trang chủ với sản phẩm ngoài 500 sản phẩm tải sẵn: **ĐẠT**, cửa hàng mẫu không hồi quy.
- **Lỗi đã biết mới:** **`L-41` (P3)** — danh sách đơn hàng của người bán (`/seller/orders`, ở cả 1440 px và 390 px) vẫn ghi cột "Thực nhận" cho đơn đã trả hàng và hoàn hết; để xử lý sau `v1.0.1` (theo dõi tại [docs/research/on-dinh-dong-goi/loi.md](docs/research/on-dinh-dong-goi/loi.md)).

---

## v1.0.0 (13/12/2026)

- **Phiên bản:** `v1.0.0`
- **Ngày phát hành:** `13/12/2026`
- **Mã nguồn đối chiếu (SHA):** `f3ffa54d` *(nhánh `main` sau tàu 6, ngày `13/12/2026`)*
- **Bộ nộp:**
  - Kho mã nguồn kèm tag `v1.0.0`
  - Môi trường chạy thật: `https://nexusmartai.store`
  - Hướng dẫn tự dựng cục bộ (người chấm tự build image): [docs/INSTALL.md](docs/INSTALL.md)
- **Tài liệu kiểm chứng đi kèm:** [docs/TEST_REPORT.md](docs/TEST_REPORT.md), [docs/SECURITY_REPORT.md](docs/SECURITY_REPORT.md), [docs/DEMO.md](docs/DEMO.md)

---

### 1. Tính năng chính theo nhóm Use Case

Hệ thống gồm 13 service backend (11 Go, 2 Rust), 10 cơ sở dữ liệu PostgreSQL tách biệt, Redis, NATS JetStream, Meilisearch và ứng dụng web Next.js 15. Toàn bộ luồng mua hàng diễn ra trên website cửa hàng độc lập (`(site)/s/[host]`), tách khỏi host gốc của nền tảng, Kênh Người Bán và Trang quản trị.

Đối chiếu 100 use case trong [docs/spec.md](docs/spec.md) theo bảng ma trận tại [docs/research/on-dinh-dong-goi/ma-tran-luong.md](docs/research/on-dinh-dong-goi/ma-tran-luong.md) (65 Đủ, 27 Một phần, 8 Chưa có đều thuộc mức ưu tiên Thấp — không bắt buộc cài đặt theo `docs/spec.md:39`):

| Nhóm UC | Số UC (Đủ / Một phần / Chưa có) | Tính năng đã triển khai |
|---|---|---|
| **Người mua** (`UC-B01`..`UC-B27`) | 27 (19 / 6 / 2) | Đăng ký xác thực OTP qua email, đăng nhập JWT EdDSA 15 phút + refresh token xoay vòng, quản lý phiên/thiết bị và đổi email xác thực OTP; tìm kiếm tiếng Việt có dấu/không dấu (Meilisearch + pgvector RRF) và gợi ý từ khóa; xem chi tiết sản phẩm nhiều phân loại; giỏ hàng trên Redis; đặt hàng COD, VietQR, Ví ZaloPay có `Idempotency-Key` và giữ tồn kho optimistic locking; áp mã giảm giá cửa hàng, Flash Sale; theo dõi đơn hàng và tra cứu không cần đăng nhập (`/track-order`); đổi địa chỉ đơn hàng (kèm thu/hoàn phụ phí); thử lại thanh toán; hủy đơn, yêu cầu trả hàng/hoàn tiền hoặc đổi hàng; đánh giá sản phẩm; Tin nhắn thời gian thực WebSocket kèm ảnh chống SSRF; thông báo đa kênh (trong ứng dụng, email, Web Push). |
| **Người bán** (`UC-S01`..`UC-S18`) | 18 (14 / 2 / 2) | Đăng ký mở cửa hàng và tải giấy tờ xác minh KYC; quản lý sản phẩm có biến thể và nhập CSV hàng loạt bằng job nền; xử lý đơn hàng, chuẩn bị hàng loạt, tạo vận đơn và in phiếu vận đơn; xử lý yêu cầu trả hàng/hoàn tiền và đổi hàng; quản lý mã giảm giá cửa hàng, giảm giá trực tiếp và đăng ký Flash Sale; Thiết kế website với 8 mẫu giao diện (`Declarative Theme JSON v2`), trình chỉnh sửa trực quan ↔ mã, xuất bản và khôi phục phiên bản, bộ sưu tập, trang nội dung, tên miền riêng; quản lý khách hàng (nhãn, lịch sử mua); Tin nhắn và lời chào tự động; theo dõi số dư, số dư có thể rút và tạo yêu cầu rút tiền; cấu hình Trợ lý AI riêng của cửa hàng. |
| **Quản trị** (`UC-A01`..`UC-A16`) | 16 (12 / 2 / 2) | 6 vai trò nội bộ (`super_admin`, `admin`, `moderator`, `cskh`, `accountant`, `ops`) với 56 quyền dùng chung và phê duyệt 2 người cho thao tác nhạy cảm; nhật ký hoạt động chỉ ghi thêm (`audit_logs`); duyệt cửa hàng, kiểm duyệt sản phẩm, quản lý từ khóa cấm và danh mục; quản lý người dùng và thu hồi phiên tức thì; phân xử khiếu nại trả hàng/hoàn tiền; vận hành khung giờ Flash Sale và mã giảm giá nền tảng; cấu hình hoa hồng danh mục, phương thức thanh toán và đơn vị vận chuyển; đối soát trực tuyến/COD và xử lý giao dịch lệch; hàng đợi phiếu hỗ trợ CSKH; thống kê GMV/đơn hàng và xuất CSV. |
| **Thanh toán** (`UC-PAY01`..`UC-PAY08`) | 8 (3 / 4 / 1) | Tiền lưu bằng số nguyên `int64` VND và sổ cái ghi kép trong `services/payment` (Rust); COD có kiểm tra xác thực số điện thoại và tỷ lệ bom hàng; VietQR (mock/PayOS/SePay) và Ví ZaloPay v2 (mock/sandbox); webhook ký HMAC-SHA256 thời gian hằng, chống phát lại 300 giây, idempotent theo mã giao dịch; hoàn tiền 2 bước (nhập tài khoản nhận, phê duyệt 2 người cho khoản lớn, tất toán); ký quỹ giữ tiền (mặc định 72 giờ) và chi trả người bán có trừ nợ phí; job đối soát hằng ngày và nhập tệp CSV đối soát COD; watchdog tự hủy đơn quá hạn thanh toán. |
| **Vận chuyển** (`UC-SHIP01`..`UC-SHIP08`) | 8 (3 / 5 / 0) | Sổ địa chỉ 2 cấp theo 34 tỉnh / 3.321 phường xã và quy đổi từ địa chỉ cũ 63 tỉnh 3 cấp; interface `Carrier` chung cho GHN, GHTK và MockExpress có timeout, retry backoff, circuit breaker và bảng phí dự phòng; tạo vận đơn chiều đi và vận đơn trả hàng; webhook trạng thái idempotent kèm job polling dự phòng; xử lý giao thất bại và yêu cầu giao lại (tối đa 3 lần); hủy vận đơn trước khi lấy hàng; cấu hình kho lấy hàng và chính sách miễn phí vận chuyển của cửa hàng. |
| **Trợ lý AI** (`UC-AI01`..`UC-AI14`) | 14 (9 / 4 / 1) | Tư vấn sản phẩm bằng RAG trên pgvector/Meilisearch cô lập theo cửa hàng, phản hồi streaming SSE; tra cứu đơn hàng và trả thẻ xác nhận thêm vào giỏ chạy bằng JWT người dùng (không có quyền riêng); hỏi đáp chính sách nền tảng và câu hỏi thường gặp của cửa hàng; chuyển hội thoại cho nhân viên cửa hàng và tạo phiếu hỗ trợ; tóm tắt đánh giá sản phẩm, sinh mô tả sản phẩm và gợi ý trả lời Tin nhắn; Báo cáo AI cho người bán; thu phản hồi người dùng, bộ đánh giá 100 câu và 36 ca prompt injection; guardrail đầu vào/đầu ra và kiểm soát hạn mức/ngân sách ngày theo cửa hàng. |
| **Vận hành — AIOps & CI/CD** (`UC-OPS01`..`UC-OPS09`) | 9 (5 / 4 / 0) | Log JSON có `trace_id` che PII/secret; chỉ số RED Prometheus, trace OpenTelemetry về Tempo, 4 bảng điều khiển Grafana, 24 quy tắc SLO và cảnh báo qua Telegram relay; dịch vụ `aiops` (Rust) phát hiện bất thường bằng Z-score + EWMA, gom ngữ cảnh Loki/Tempo và tự khắc phục theo allowlist (`dry-run` mặc định); 14 Helm chart cho `staging`/`production`, HPA cho `gateway`/`order`/`search` và rollback một lệnh; sao lưu mọi cơ sở dữ liệu và diễn tập khôi phục đối chiếu số dòng; CI/CD và quét bảo mật chạy tay (`workflow_dispatch`). |

---

### 2. Thay đổi trong vòng ổn định sau buổi trình bày 12/12

Từ bản triển khai ngày 12/12 (`ece3af9c`) đến `f3ffa54d`, 6 phiên làm việc song song đã gom thay đổi qua 6 tàu phát hành (`r2-t1`..`r2-t6`) và chuyến riêng hoàn phụ phí đổi địa chỉ:

#### An toàn tiền, sổ cái và hoàn tiền

- **Hoàn phụ phí đổi địa chỉ (`L-29`, `7e4ead88`, `da0f0989`):** đơn trả trước đã đóng thêm phụ phí đổi địa chỉ (`address-surcharge:<change_id>`) được đóng băng kế hoạch hoàn tiền theo từng giao dịch thanh toán (`refund_legs_json`, `compensation_refund_legs_json`), hoàn đúng từng khoản thay vì gộp vào giao dịch gốc gây `REFUND_EXCEEDS_PAID`. Phụ phí được quyết toán khi đơn hoàn tất; phụ phí của yêu cầu đổi địa chỉ đã hủy (`ABORTED`) được watchdog hoàn lại đến khi xong (`surcharge_refund_done`). Ngưỡng phê duyệt 2 người cho khoản hoàn lớn tính trên tổng thao tác (`operation_total_vnd`).
- **Hiển thị đủ mọi lệnh hoàn cho người mua (`L-37`, `4c5cd549`, `7742bf7c`):** `ListRefunds(order_id)` trả đầy đủ cả lệnh hoàn phụ phí khớp đúng đơn hàng, cửa hàng và người mua, giữ nguyên phân quyền theo đối tượng. Trang chi tiết đơn của người mua liệt kê từng lệnh hoàn và cho nhập một tài khoản ngân hàng nhận tiền áp dụng cho mọi lệnh đang chờ; hộp thoại trả hàng của người bán trước `REFUNDING` thống nhất trừ phí trả hàng do khách hàng chịu.
- **Trả hàng một phần và phí trả hàng (`L-30`, `60d91245`):** khi phí trả hàng do khách hàng chịu vượt giá trị món trả, sổ cái chỉ trừ ký quỹ tối đa bằng phần đã giữ lại của khách (`buyer_fee_withheld_vnd`), phần chênh hạch toán về nền tảng thay vì trừ vào tiền món giữ lại của người bán.
- **Khóa phí trả hàng khi `REFUNDING`, giới hạn chuyển bù `VIETQR` và giữ mã vận đơn COD đã đối soát (`L-33`, `dc518e70`):**
  - `REF-03`: ghi nhận phí vận chuyển hoàn hàng do người mua chịu ngay khi yêu cầu trả hàng chuyển sang `REFUNDING` (sau khi mọi lệnh hoàn đã tạo và không chờ duyệt hai người), khóa mức hoàn tối đa trước khi lệnh hoàn VietQR/COD tất toán, đồng thời giữ tính idempotent theo `return_id`.
  - `REF-04(b)`: chỉ cho phép hành động chuyển bù (`REQUEST_TOPUP`) đối với thanh toán `VIETQR`, từ chối `ZALOPAY` bằng mã `RECONCILIATION_TOPUP_NOT_APPLICABLE`.
  - `COD-02`: sự kiện `order.delivered` đến muộn không ghi đè `tracking_code` và `carrier_code` trên phân bổ COD đã đối soát CSV (`cod_reconciled_at IS NOT NULL`).
- **Thứ tự trừ hoàn tiền sau quyết toán và rút tiền trừ nợ phí (`L-31`, `L-32`, `359270a7`; `withdrawable_vnd`, `f02097bf`, `c1c9d3df`, `3c69fe33`, `a20dba0f`):** hoàn tiền sau quyết toán cho đơn đã giải ngân (`released`) trừ `seller_available` trước `seller_pending`; yêu cầu rút tiền khóa đồng thời `seller_fee_receivable` và chặn rút vượt `available - fee_receivable`; `GetSellerBalance` trả thêm `withdrawable_vnd` và trang Tài chính Kênh Người Bán hiển thị, giới hạn rút theo số dư có thể rút.
- **Đối soát, tất toán và đổi hàng (`L-02`, `L-06`, `945843b8`; `E-02`, `f6b2fd9b`):** gom lô ghi nhận các giao dịch trực tuyến đã khớp khi chạy đối soát (kèm ngân sách timeout 60 giây tại gateway, khắc phục lỗi 504); trả mã `FAILED_PRECONDITION` đúng chuẩn khi tất toán hoàn tiền thiếu tài khoản và ghi chú; chặn đổi sang phân loại có giá cao hơn phân loại đã mua (`409 EXCHANGE_PRICE_HIGHER`).

#### Bảo mật và phân quyền

- **Siết RPC nội bộ (`v-07`, `v-14`, `v-16` — `33a5db21`, `925193c4`):** `ProductService.ReserveStock`, `ShippingService.CreateShipment`, `PaymentService.CreatePayment` và `CancelPayment` chỉ nhận token `order-service`, kèm kiểm định cấu trúc `idempotency_key`.
- **Phân quyền quản trị, người bán và phiên đăng nhập (`v-01`, `v-26`, `v-17`, `v-22`, `v-31`, `v-32`):** tách quyền `fees.category.write` khi sửa hoa hồng danh mục (`edfc19d5`, `13f39215`); lọc chặt danh sách Flash Sale Kênh Người Bán theo `claims.ShopID`; gắn mã handoff đăng nhập với phiên nguồn còn sống và kiểm thu hồi (`63451376`); che số điện thoại trên danh sách đơn hàng quản trị (`3d190c47`); khóa advisory theo host và cấm nhận/xóa bản ghi DNS ngoài sở hữu khi đổi tên miền phụ (`67d6bf01`); không đặt `Cache-Control: public` cho `/api/shops/locations` khi có phiên hoặc `Set-Cookie` (`13f39215`).
- **SSRF, Trợ lý AI và cổng vận hành (`v-11`, `E-01`, `v-09`, `v-10`, `v-13`, `v-36`):** chặn đủ dải IP đặc biệt/NAT64 và giới hạn cổng cho ảnh Tin nhắn (`eadaf8f6`); tách circuit breaker theo origin và bổ sung dải IP cấm cho Web Push (`add9fb20`); bỏ tự xác nhận thêm giỏ phía máy chủ của Trợ lý AI (`1a6ec392`, `02fdd431`, `8827206f`) và chỉ bật công cụ báo cáo cửa hàng trên đúng website của cửa hàng đó (`348f8701`); bắt buộc khóa service riêng cho `assistant` và fail-closed khi kiểm từ khóa cấm lúc lưu hồ sơ (`39ea971b`, `d5b4519d`); bỏ lỗi thô ở `/readyz` và không fallback kiểm tra IP khi đặt `METRICS_TOKEN` (`de054d96`, `4aebfbfc`).

#### Nghiệp vụ backend, thông báo và ổn định kiểm thử

- **Cache website cửa hàng (`L-14`, `L-14b` — `c8a4e6dd`, `3bedb313`):** bỏ Next fetch cache cho tra cứu website theo host và dữ liệu thương mại ngắn hạn để tránh hiển thị bản cũ sau khi xuất bản hoặc sau khi máy chủ tạm ngủ.
- **Tồn kho, thông báo và tìm kiếm (`L-15`, `L-18`, `L-21`, `L-26`, `3d190c47`; `L-16`, `8571c6b8`; `L-17`, `8a42705d`, `9f3002c4`; `L-03`, `b50f6b79`; `L-27`, `c335a656`):** cộng lại tồn kho ngay khi người bán xác nhận đã nhận hàng trả về; giữ gửi Web Push khi SMTP thử lại; gộp sự kiện trả hàng tránh gửi hai email trùng; tách email "Đang hoàn tiền" và "Đã hoàn tiền" khi đối soát VietQR; thông báo tới nhân viên quản trị có quyền phù hợp khi có khiếu nại trả hàng `ESCALATED` hoặc phiếu hỗ trợ chưa có người nhận (thêm `UserService.ListStaffByCapability`); tăng tốc dựng lại chỉ mục tìm kiếm với lô 500 và khóa một truy vấn; bổ sung `user_used_count`/`user_remaining` cho Flash Sale.
- **Quản trị, Tin nhắn, dòng thời gian đơn và đóng gói chạy sạch (`L-01`, `L-04`, `L-05`, `L-07`, `L-19`, `L-22`, `L-24`, `L-28`):** sửa bài test lời chào tự động theo luật 24 giờ (`eadaf8f6`); `scripts/test-db.sh` chạy hết 11 service rồi tổng hợp kết quả (`a3600fbd`); trang quản trị phân biệt lỗi quá tải 429/503 với lỗi phiên, chỉ đếm và duyệt suất Flash Sale chưa kết thúc (`ff0a2b5e`); ánh xạ rõ các mã lỗi nghiệp vụ (`713d3fa5`); hiển thị tên khách hàng trong danh sách Tin nhắn (`5fd1f7d5`) và đếm huy hiệu theo số hội thoại chưa đọc (`c70531dc`); chống trùng số điện thoại trong `e2e-web` (`c786dd2a`); dùng `clock_timestamp()` trong `InsertTimelineEvent` (`329c69c3`) để các bước bắc cầu `PREPARING → SHIPPING → DELIVERED/RETURNED` trong cùng transaction luôn hiển thị đúng thứ tự ở cả người mua, người bán và quản trị; hoàn thiện `make demo` chạy trọn vẹn trên bản clone sạch không cần sửa tay tệp nào nhờ tự sinh ảnh thay thế PNG một màu ở hồ sơ `dev` (`4357a211`) và sửa `tools/seed/seed.mjs` dùng biến `SEED_CATALOG_HOST_GRPC_ADDR` thay vì đọc nhầm `PRODUCT_GRPC_ADDR` (`934a6040`).

#### Cải thiện giao diện, luồng người dùng và câu chữ

- **Website cửa hàng:** sửa Mua ngay cộng dồn số lượng, đồng bộ tạm tính giỏ hàng, giữ ý định mua qua đăng nhập/đăng ký OTP, chặn đặt hàng khi giỏ thay đổi ở tab khác, hiển thị rõ số tiền hoàn dự kiến trên phiếu trả hàng, đơn giản hóa trang chi tiết đơn (một dòng thời gian, nút "In / Lưu PDF", trạng thái gọn cho tài khoản nhận hoàn), hướng dẫn rõ khi đổi phân loại hết kích cỡ, thanh trạng thái tải khi chuyển trang, tải đủ phân loại đổi hàng và khung Flash Sale trên cửa hàng danh mục lớn (`L-35`, `d6b0949d`, `7b9733a4`, `3b665699`, `8147d536`), và hiển thị kèm ngày kết thúc trên nhãn Flash Sale trang chủ (kể cả khung xem trước) khi đợt kéo dài nhiều ngày (`f825f524`).
- **Kênh Người Bán:** gom menu còn 12 mục, đưa việc cần làm lên đầu trang, tách rõ các tab đơn hàng và ẩn dòng tab cũ khi đang tải, thêm xác nhận khi chuẩn bị hàng loạt, hủy đơn theo lý do có sẵn, ô chọn Danh mục có tìm kiếm, ẩn/hiện hàng loạt sản phẩm, sửa đếm đơn hoàn tất trên trang Tài chính (`L-20`), đồng bộ huy hiệu Tin nhắn/chuông thông báo và sửa tràn giao diện ở 390 px.
- **Thiết kế website:** mở thẳng tab Tùy chỉnh khi đã có website, chọn khối trực tiếp trên khung xem trước, hoàn tác/làm lại 50 bước, kéo thả sắp xếp khối, hộp chọn khối có hình phác, cảnh báo rời trang khi chưa lưu và hoàn tác đổi mẫu, hiển thị dữ liệu thật khi xem trước, ẩn mục Flash Sale khi không có đợt, áp giảm giá cửa hàng trên bộ sưu tập và chỉnh bố cục hero ở 390 px.
- **Trợ lý AI:** trang cài đặt riêng của cửa hàng (bật/tắt, tên, lời chào, mức giọng Trang trọng/Thân thiện, tối đa 30 câu hỏi thường gặp, chủ đề luôn chuyển nhân viên, khung hỏi thử không tạo phiếu thật, lịch sử hội thoại 30 ngày), bổ sung chính sách đã xuất bản của cửa hàng vào RAG, dùng giờ làm việc của `chat`, cập nhật trạng thái phiếu khi người bán trả lời, nâng cấp Báo cáo AI theo ý định câu hỏi, không trừ ngân sách ngày ở chế độ mock và hiển thị đủ 6 tài liệu chính sách gốc trên Trang quản trị.
- **Câu chữ và thông báo:** thống nhất thuật ngữ và giọng văn theo `.agents/briefs/thuat-ngu-chuan/glossary.md`, giảm xuống còn 1 email cho mỗi sự kiện đơn hàng, hiển thị tên cửa hàng trên email đơn hàng, bổ sung liên kết quản lý cho email người bán và thông tin phương thức/thời gian hoàn tiền.

---

### 3. Migration mới so với bản trình bày 12/12 (`ece3af9c`)

Kiểm tra bằng `git log --diff-filter=A` trên `services/*/migrations` và `services/promotion/internal/store/migrations` từ commit `ece3af9c` đến `f3ffa54d`: có **3 tệp migration mới**, tất cả đều forward-only và tương thích ngược khi khởi động:

| Service | Tệp migration | Commit | Tóm tắt thay đổi schema |
|---|---|---|---|
| `assistant` | `services/assistant/migrations/000006_assistant_shop_profile.sql` | `c9142613` | Tạo bảng `assistant_shop_profiles` và `assistant_shop_knowledge`; thêm cột `is_preview` (`assistant_conversations`), `conversation_id` (`assistant_usage_logs`), `first_response_at` (`assistant_handoff_tickets`) cùng các chỉ mục tương ứng. |
| `order` | `services/order/migrations/0027_return_buyer_fee_withheld.sql` | `60d91245` | Thêm cột `return_requests.buyer_fee_withheld_vnd BIGINT` (kiểm `>= 0`) để lưu phần phí trả hàng giữ lại từ khách hàng trên trả hàng một phần (`L-30`). |
| `order` | `services/order/migrations/0028_order_refund_legs_and_surcharge_refund.sql` | `7e4ead88` | Thêm cột `return_requests.refund_legs_json JSONB`, `orders.compensation_refund_legs_json JSONB`, `order_address_changes.surcharge_refund_done BOOLEAN` và partial index cho watchdog hoàn phụ phí đổi địa chỉ bị hủy (`L-29`). |

Các service còn lại (`user`, `product`, `promotion`, `payment`, `shipping`, `notification`, `search`, `chat`) không có tệp migration mới sau `ece3af9c`.

---

### 4. Giới hạn đã biết

#### 4.1. 8 Use Case ưu tiên Thấp chưa cài đặt

Theo `docs/spec.md:39` ("Use case mức Thấp chỉ đặc tả, không bắt buộc cài đặt"), 8 UC sau không cài đặt trong bản `v1.0.0` (nguồn: `docs/research/on-dinh-dong-goi/ma-tran-luong.md:18-32`):

| Mã UC | Tên use case | Ghi chú |
|---|---|---|
| `UC-A08` | Quản lý banner và trang chủ sàn | Đã bỏ sàn chung, không còn phạm vi áp dụng. |
| `UC-A16` | Phát hiện gian lận | Chưa có job chấm điểm rủi ro và hàng đợi gian lận. |
| `UC-AI08` | Tìm kiếm bằng hình ảnh | Chưa cài đặt. |
| `UC-B24` | Người mua báo cáo sản phẩm hoặc cửa hàng | Chưa cài đặt. |
| `UC-B27` | Xóa tài khoản, yêu cầu dữ liệu cá nhân | Chưa cài đặt. |
| `UC-PAY08` | Xuất biên nhận đơn hàng | Chưa cài đặt. |
| `UC-S14` | Nhân viên cửa hàng | Chưa cài đặt; mỗi cửa hàng dùng một tài khoản người bán. |
| `UC-S16` | Trả lời đánh giá | Chưa cài đặt. |

#### 4.2. Chế độ tích hợp ngoài và phạm vi vận hành

- **VietQR và Ví ZaloPay chạy chế độ mock** trên môi trường cục bộ và môi trường vận hành hiện tại (`VIETQR_MODE=mock`, `ZALOPAY_MODE=mock`); tương tự với GHN/GHTK, chi hộ ngân hàng (`MOCKBANK-*`), LLM (`LLM_MODE=mock`), embedding (`EMBED_MODE=mock`), Cloudflare DNS (`CF_MODE=mock`) và SMTP cục bộ (Mailpit). Google OAuth đang tắt.
- Trước khi bật chế độ thật cho PayOS, đơn vị vận chuyển, Google OAuth hoặc tên miền riêng Cloudflare, cần hoàn thành các mục bảo mật chặn bật live (`v-04`, `v-05`, `v-19`, `v-20`, `v-35`, `v-37`) ghi trong [docs/SECURITY_REPORT.md](docs/SECURITY_REPORT.md).

#### 4.3. Các mục để sau bản phát hành

- **Nhóm lỗi biên sổ cái/đối soát `L-33` (sửa một phần ở `dc518e70`):** 3 mục thuộc đường chạy thật trên prod (`REF-03`, `REF-04(b)`, `COD-02`) đã được sửa; các mục còn lại để sau `v1.0.0` gồm `PAY-03` (trạng thái chi hộ thất bại khi nối ngân hàng thật), `COD-03` (đối soát COD trên đơn đã hủy), `IDEM-02` (race đồng thời khi xác nhận bù VietQR `REQUEST_TOPUP`), `ESC-03` (`hold_hours = 0`), `REF-04(a)` và `PAY-02` (chỉ kênh `MARKETPLACE`), `COD-01`/`FEE-02` (chỉ khi phí COD `> 0 bps`), cùng 3 mục biên P3 (`FEE-01`, `FEE-03`, `IDEM-03`). Chi tiết hiện trạng từng mục xem [docs/SECURITY_REPORT.md](docs/SECURITY_REPORT.md) mục 5.4.
- **Các mục kỹ thuật còn mở trong [docs/research/on-dinh-dong-goi/loi.md](docs/research/on-dinh-dong-goi/loi.md):**
  - `L-09` (một phần): chạy `make e2e` để lại dữ liệu kiểm thử trên cửa hàng mẫu; môi trường demo sạch cần dựng mới và chỉ chạy `make seed`.
  - `L-25` (P3): khung Flash Sale đã kết thúc trên giao diện Kênh Người Bán hiển thị "Khung giờ đã kết thúc" thay vì tên khung cũ.
  - `L-36` (P3): một số bài kiểm thử tích hợp phụ thuộc đồng hồ thực (`payment` watchdog, `order`/`shipping` outbox lease) có thể không ổn định khi máy chịu tải CPU rất cao; chạy lại khi máy rảnh đều đạt.
- **Các hạng mục bảo mật mức P2/P3 còn mở:** thu hồi `jti` ở tầng gRPC nội bộ, SSE thanh toán và phiên thiết bị khác (`v-06`, `v-15`, `v-18`, `v-21`); tách tài khoản PostgreSQL không có quyền `SUPERUSER` theo từng service (`v-02`); bật xác thực, TLS và ACL theo subject trên NATS nội bộ (`ARCH-01`); bật xác thực `/metrics` của gateway và đồng bộ `METRICS_TOKEN` với Prometheus (`v-13`, `v-36`); xem đầy đủ tại [docs/SECURITY_REPORT.md](docs/SECURITY_REPORT.md).
- **Tải đồng thời 200 VU đặt hàng (`PLT-07`):** trên một replica Docker Compose không áp giới hạn tần suất, độ trễ vượt ngưỡng đặc tả; triển khai chịu tải cao cần chạy đa replica với HPA Kubernetes (chi tiết tại [docs/TEST_REPORT.md](docs/TEST_REPORT.md)).

#### 4.4. Sự cố vận hành khi phát hành

Trong khoảng **23:16–23:59 ngày 13/12/2026**, máy `pve2` (máy chạy prod cũ) được bật lại khiến container `cloudflared` cũ trên đó tự khởi động theo restart policy và nối vào tunnel prod `9af59fc4`. Lưu lượng bị chia khoảng 50/50 giữa prod và bản cũ trên `pve2`, làm trang gặp lỗi `404` khi tải các chunk JS. Lượt kiểm tra nhanh (smoke) sau khi triển khai bản này đã phát hiện lỗi và sự cố được xử lý lúc **23:59** bằng cách dừng container `cloudflared` trên `pve2` và đặt `restart=no`. Trong khoảng thời gian đó, `pve2` không nhận đơn hàng, tài khoản hay token mới nào. Việc còn lại thuộc chủ dự án là xóa hoặc đổi thông tin xác thực (credentials) của tunnel trên `pve2`.

---

### 5. Cài đặt và nâng cấp

- **Dựng mới từ đầu trên máy cục bộ:** làm theo [docs/INSTALL.md](docs/INSTALL.md) (yêu cầu môi trường, biến `.env`, lệnh `make demo`, khắc phục sự cố) và kịch bản trình diễn tại [docs/DEMO.md](docs/DEMO.md).
- **Nâng cấp tại chỗ từ nhánh `phase-0b` (`a98ea3d`):** làm theo đầy đủ 8 bước sao lưu, cập nhật biến môi trường, đổi volume Meilisearch, chạy migration và reindex tại [docs/UPGRADE_FROM_PHASE_0B.md](docs/UPGRADE_FROM_PHASE_0B.md).
- **Nâng cấp từ bản trình bày 12/12 (`ece3af9c`):** toàn bộ 3 migration mới ở mục 3 tự áp dụng khi khởi động service tương ứng. Nếu môi trường đang có đơn trả trước đã đóng phụ phí đổi địa chỉ trong cửa sổ triển khai `order 0028`, kiểm tra theo [docs/research/on-dinh-dong-goi/runbook-t27-phu-phi.md](docs/research/on-dinh-dong-goi/runbook-t27-phu-phi.md).
