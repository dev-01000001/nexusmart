# T6 — Bảo mật nhóm A: v-01 (P1) đổi phí hoa hồng, v-26 (P1) lộ Flash Sale của cửa hàng khác

Đọc `CHUNG.md` trước. Bản tái hiện của từng mục ở `~/security-audit-skill/nexusmart/run-1/NEEDS-VALIDATION.md`, tìm theo tiêu đề.

## Được sửa
- `services/product/internal/server/server.go`: chỉ `CreateCategory` và `UpdateCategory`. Test thêm trong package.
- `services/gateway/internal/router/handlers_product.go`, `services/gateway/internal/router/handlers_promotion.go` và test cùng package. **Không sửa `router.go`.**
- `services/promotion/internal/service/flash_w2b.go`, `services/promotion/internal/store/store.go` (chỉ truy vấn liên quan), `memory_store.go`, test.
- `web/src/app/api/admin/categories/**`, `web/src/features/admin/AdminCategoriesPanel.tsx`, `web/src/app/api/seller/flash-sales/route.ts`, `web/src/app/api/shops/locations/route.ts` (v-32, phiên 4 đã đồng ý)

## v-01
Hiện nay:
- `PUT /api/v1/admin/categories/{id}` và `POST /api/v1/admin/categories` chỉ đòi quyền `categories.write`. Quyền này có ở super_admin, admin, moderator và ops.
- Hai route này nhận `commission_rate_bps` và ghi lịch phí có hiệu lực ngay.
- Đường riêng cho phí (`/admin/fees/categories/{id}`) thì đòi `fees.category.write`, chỉ super_admin, admin và accountant có.

Cần sửa:
- Ở cả 3 lớp (BFF, gateway, product service): khi request có `commission_rate_bps` và giá trị khác giá trị hiện tại, hoặc khi tạo danh mục có phí khác mặc định, thì đòi thêm `fees.category.write`. Thiếu quyền thì trả 403.
- UI: chỉ hiện ô phí hoa hồng khi người dùng có `fees.category.write`.
- Test:
  - Moderator và ops đổi phí: 403. Nhưng đổi tên danh mục vẫn được.
  - Admin và accountant: được. Riêng accountant thì xem `categories.write` có không. Nếu không có thì vẫn dùng đường phí riêng.

## v-26
`GET /api/v1/seller/flash-sales` trả về item Flash Sale của cửa hàng khác, kể cả cửa hàng bị khoá.
- Lọc theo `shop_id` lấy từ claims đã xác minh, đúng luật số 5 của `AGENTS.md`. Người bán chỉ thấy item của mình.
- Thông tin khung giờ dùng chung (thời gian, trạng thái) thì vẫn trả về.
- Test: người bán A không thấy item của B.

## v-32 (P2)
`GET /api/shops/locations` (`web/src/app/api/shops/locations/route.ts`) khi đã đăng nhập vẫn trả `Cache-Control: public, max-age=300`, kèm `Set-Cookie` xoay vòng phiên.
- Khi request có phiên, hoặc khi response có `Set-Cookie`: dùng `Cache-Control: private, no-store`.
- Khi không có phiên thì giữ `public`.
- Test unit kiểm header ở cả hai trường hợp.

Mã việc cho báo cáo: `t6-sec`.
