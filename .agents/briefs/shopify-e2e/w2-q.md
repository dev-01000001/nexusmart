# W2-Q — Test end-to-end đợt 2 + nối hành trình quay video (chạy SAU W2-*-web)

Luật chung: `.agents/briefs/shopify-e2e/p3-common.md`. Hợp đồng §7.1 (dòng E2E Go, E2E Web), §7.2 (s19–s22), §9.

## ĐƯỢC SỬA
MỚI: `tests/e2e/50_seller_customers_w2_test.go`, `tests/e2e/51_collections_w2_test.go`, `tests/e2e/52_site_pages_nav_seo_w2_test.go`,
`tests/e2e-web/23_wave2_customers_collections_pages.test.mjs`. SỬA: `tests/ui-flows/journey.mjs` (nối s19–s22 sau s18, KHÔNG đổi s01–s18 ngoài
việc theo nhãn/URL mới nếu đang hỏng), nếu cần `tests/ui-flows/run.mjs` (đăng ký flow). Không sửa `services/`, `web/`, `proto/`.

## Việc
1. 3 file e2e Go theo §7.1 (theo mẫu helper sẵn có trong `tests/e2e/`, dùng gateway REST thật trong network compose): khách hàng (đặt đơn COD +
   VietQR hoàn 1 phần → danh sách/chi tiết/PATCH ghi chú tag/lọc tag; shop khác gọi buyer → 404), bộ sưu tập (CRUD thủ công + tự động, thứ tự, tồn kho
   đổi phản ánh ngay ở `GET /collections/slug/{slug}`, IDOR), trang + menu + SEO (trang hệ thống about, trang tùy chỉnh, nháp vs đã xuất bản, ẩn,
   navigation/seo trong draft → publish → `GET /sites/by-host` và `/sites/by-host/pages/{slug}`, chặn XSS/SSRF/slug cấm).
2. e2e-web: host gốc `/api/collections`, `/api/site-pages` → 404; host site: `/collections/[slug]`, `/pages/[slug]`, `/about`, `/policies`,
   `/sitemap.xml` → 200 đúng nội dung.
3. `journey.mjs` s19–s22 đúng bảng §7.2 (role + nhãn glossary, không selector CSS mong manh), mỗi bước có assert đo được như bảng.

## Kiểm
Chỉ `go vet ./...` trong `tests/e2e` và `node --check` file mjs. Manager chạy `make e2e`, `make e2e-web`, `tests/ui-flows/run.mjs --area journey`
trên stack audit (lệnh dài — KHÔNG tự chạy).

## Thêm (manager 30/11, sau SEC-08)
`GetShopBankAccountForPayout` giờ chỉ nhận token service tên `payment-service`. Sửa test e2e cũ đang ký tên `"payment"`:
`tests/e2e/30_user_bank_stats_test.go` (~:249, ~:678, `usrW2BMintServiceToken(..., "payment")`) và `tests/e2e/38_user_w3a_test.go` (~:225,
`usrW3AMintServiceToken(..., "payment")`) → `"payment-service"`. Thêm 1 ca: token service tên khác (ví dụ `"order-service"`) ⇒ `PermissionDenied`.

## Thêm (manager 30/11 18:50) — làm bền `TestE2E_W3B3_A8_Z_UC_B08_GuestOrderLookupAndRateLimits`
Fail 2/2 lần khi chạy chung bộ (pass khi chạy riêng): 429 `RATE_LIMITED` từ `RateLimitByIP` chung của `/api/v1` (300/phút/IP, mọi request e2e cùng 1 IP
container) chứ không phải limiter tra đơn. Sửa trong `tests/e2e/46_a8_buyer_seller_w3b3_test.go` (được phép sửa file này): trước chuỗi gọi G7 đếm
chính xác, chờ hết cửa sổ 1 phút của limiter IP chung (hoặc đọc `X-RateLimit-Remaining` của 1 request rẻ và chờ `Retry-After` khi gần cạn) để chuỗi
10 lời gọi bắt đầu với bucket trống; giữ nguyên mọi assert về mã lỗi/anti-enumeration.
