# Swarm `be` — backend Go: vi phạm gian hàng, audit before, upload giấy tờ/ảnh

Luật chung: `.agents/briefs/dem-0812/common.md`. Đọc skill `add-rpc`, `add-migration`; luật 1, 2, 9, 10 trong `AGENTS.md`.

## Được sửa
`proto/**` (+ `make proto` sinh `gen/go`), `pkg/common/auth/**` (internalRPCs, capabilities.json — chỉ swarm này), `services/user/**`
(TRỪ `services/user/internal/service/server_test.go` — swarm `plat` đang format; test mới đặt file mới), `services/product/**`, `services/order/**`,
`services/promotion/**`, `services/notification/**`, `services/search/**`, `services/gateway/internal/router/**`, `docs/contracts.md`
(mục của các service trên). KHÔNG sửa `services/gateway/internal/middleware/**` (của `plat`), `services/payment/**` (của `pay`), `web/**`.

Bảng thiếu: `.runs/kiem-tra-0812/uc-admin.tsv`, `uc-seller-ship-pay.tsv`. Mỗi mục: bước 0 xác nhận còn thiếu.

## B1 — Ghi nhận vi phạm gian hàng (UC-A02 ngoại lệ "SP thuộc danh mục cấm: từ chối và ghi nhận vi phạm"; UC-S04 "không xác nhận trong 48 giờ:
tự huỷ và ghi nhận vi phạm") — cả hai là UC mức Cao
Thiết kế tối thiểu đã chốt (không làm điểm phạt/xếp hạng — đó là UC-S11 mức Thấp):
- `user` service (nơi giữ shop): migration mới `services/user/migrations/0016_shop_violations.sql` — bảng `shop_violations(id uuid pk, shop_id,
  kind text CHECK IN ('PROHIBITED_CATEGORY_PRODUCT','ORDER_CONFIRM_TIMEOUT'), ref_type, ref_id, note, created_by_service, created_at)`,
  `UNIQUE(kind, ref_id)` để ghi lặp là no-op.
- RPC nội bộ `user.v1.UserService/RecordShopViolation` (token service; allowlist `internalRPCs`: `product-service`, `order-service`) trả
  `already_existed`; RPC `ListShopViolations(shop_id, page)` cho quản trị (capability đọc shop hiện có — chọn trong `capabilities.json`, ghi lý do)
  và cho người bán xem của chính shop mình (shop_id lấy từ claims).
- Gọi theo thứ tự "ghi vi phạm trước, rồi mới hành động" (idempotent nên chạy lại an toàn): `services/product` khi từ chối SP vì danh mục cấm
  (`internal/server/moderation.go:942-981`, `internal/server/server.go:1377` — xác nhận chỗ đúng); `services/order` job
  `ScanAutoCancelUnconfirmedOrders` (`internal/service/handlers.go:1222-1255`) trước `cancelOrderInternal`. RPC lỗi ⇒ không hành động ở lượt
  này, lượt sau thử lại (job) / trả lỗi cho admin thử lại (kiểm duyệt).
- Gateway: `GET /api/v1/admin/shops/{id}/violations`, `GET /api/v1/seller/violations` (router + handler; RBAC như route admin shop hiện có).
- `docs/contracts.md` cập nhật. Test: unit user (store + server), product, order (job ghi vi phạm trước, lỗi RPC thì không huỷ), gateway RBAC;
  test PG theo mẫu cho store mới (tự skip khi thiếu DB).
Phần giao diện admin/seller do swarm `admin` làm sau — ghi rõ hợp đồng JSON trả về trong báo cáo.

## B2 — UC-A11 (Cao): audit log "trước và sau" cho thao tác quản trị
`services/gateway/internal/middleware/audit.go:249-254` có `before_json`, nhưng chỉ `handlers_payment.go:1900` gọi `middleware.SetAuditBefore`.
Việc: liệt kê mọi route quản trị có ghi audit (POST/PUT/PATCH/DELETE dưới `/api/v1/admin/**`); với từng route, trước khi gọi RPC thay đổi,
lấy trạng thái hiện tại bằng RPC Get có sẵn và `SetAuditBefore` (chỉ các trường nghiệp vụ, KHÔNG chứa secret/PII thô — che như audit hiện có).
Ưu tiên: duyệt/từ chối/khoá/mở shop, kiểm duyệt SP, đổi vai trò/khoá nhân viên, danh mục, cấu hình phí/phương thức thanh toán, voucher/flash sale
sàn, hoàn tiền, rút tiền, từ khoá cấm. Route nào không có RPC Get phù hợp ⇒ ghi lại trong báo cáo. Dùng một helper nhỏ trong router để khỏi lặp.
Test: unit gateway cho vài route đại diện kiểm `before_json` khác `{}`.

## B3 — UC-S01/A01 (Cao): tải tệp giấy tờ KYC (riêng tư) thay cho ô nhập chữ
Hiện `business_license_doc` là chuỗi (`web/src/features/seller/SellerShopOnboarding.tsx:603-613`); `POST /api/v1/seller/media`
(`services/gateway/internal/router/router.go:429`) chỉ cho role seller (người đăng ký shop chưa có role seller).
Yêu cầu bảo mật (bắt buộc): giấy tờ KYC là dữ liệu cá nhân ⇒ KHÔNG để URL công khai đoán được. Đọc cách media hiện lưu SeaweedFS/S3
(`services/gateway/internal/router/handlers_media.go`, `services/user` nếu có) rồi chọn cách đơn giản nhất đạt: lưu tiền tố/bucket riêng tư;
đọc lại qua route gateway có kiểm quyền (chủ hồ sơ hoặc admin có quyền duyệt shop), hoặc URL ký ngắn hạn. Upload: người dùng đã đăng nhập có hồ sơ
shop pending/đang lập; giới hạn loại (jpg/png/pdf), kích thước, số tệp; rate limit theo người dùng (middleware sẵn có — không sửa middleware).
Hồ sơ shop lưu danh sách khoá tệp (migration mới nếu cần). Hợp đồng ghi vào `docs/contracts.md` + báo cáo (web do swarm khác làm).

## B4 — UC-PAY06: thông báo huỷ đơn do quá hạn thanh toán có nút "Mua lại"
`services/notification/internal/service/notification.go:1270-1305`: thêm liên kết mua lại (trỏ về trang chi tiết đơn của đúng site, nơi web có
nút mua lại; nếu web chưa có nút ⇒ ghi cho swarm `site`). Test unit nội dung thông báo.

## Kiểm trước khi báo xong
Mỗi module đã sửa: `gofmt -l <file>`, `golangci-lint run -c ../../.golangci.yml ./...`, `go test -count=1 -race ./<gói đã sửa>/...`;
`buf lint` nếu sửa proto. Migration: chỉ tạo file mới, đúng kiểu đánh số.
