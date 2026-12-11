# Swarm `gw` — gateway REST cho đợt "trọn bộ" (09/12)

Đọc trước `.agents/briefs/tron-bo-0912/common.md`. Hợp đồng: `docs/contracts.md` + `proto/**` do swarm `ct` vừa chốt (đã commit) — route,
quyền, mã lỗi theo đúng đó; thiếu/mâu thuẫn ⇒ ghi báo cáo, không tự đổi proto. Brief hợp đồng gốc: `.agents/briefs/tron-bo-0912/ct.md`.

## Được sửa
`services/gateway/**`. Cấm sửa service khác, `proto/`, `gen/go`, `pkg/common`, compose (env mới ⇒ ghi báo cáo cho swarm `ops`).
Các service phía sau đang được swarm khác cài đồng thời: test gateway dùng client gRPC giả theo mẫu có sẵn trong `services/gateway/internal/router/*_test.go`.

## Việc (theo thứ tự; mỗi route: handler + đăng ký router + body limit + rate limit nếu là ghi + audit nếu là admin ghi/đọc nhạy cảm + test)
1. F-02 bucket riêng tư: thêm cấu hình bucket thứ hai (env `S3_PRIVATE_BUCKET`, mặc định `nexusmart-media-private`), ensure lúc khởi động
   như bucket công khai (lỗi ⇒ thử lại rồi thoát, giống hiện tại). Tệp KYC mới ghi vào bucket riêng tư (giữ khoá `kyc/<owner>/<file>`); đọc KYC
   thử bucket riêng tư trước, không thấy thì đọc bucket cũ (tương thích dữ liệu dev cũ). `/media/*` tuyệt đối không đọc bucket riêng tư.
2. Ảnh bằng chứng đổi trả/khiếu nại: `POST /api/v1/orders/{id}/evidence` (người mua của đơn — kiểm qua order bằng JWT người gọi; multipart;
   tái dùng pipeline sniff/re-encode/strip EXIF của media người dùng; JPEG/PNG/WebP ≤ 5 MiB; quota 10/phút + 30/24 h fail-closed như
   `/me/media`) → ghi bucket riêng tư `evidence/<order_id>/<sha256>.<ext>`, trả `{key}`. `GET /api/v1/orders/{id}/evidence/{name}`: người mua của
   đơn, người bán của shop sở hữu đơn, hoặc admin có capability đổi trả ⇒ ảnh, `Cache-Control: private, max-age=300`,
   `X-Content-Type-Options: nosniff`; khác ⇒ 404. Route đổi trả/khiếu nại nhận `evidence_keys` chỉ khi khoá thuộc `evidence/<chính order_id>/`.
3. Route mới theo contracts cho: chat (voucher kind, quick replies, block/unblock/list, response-stats công khai, A05 conversation admin + audit,
   AI12 support messages), user (follow, vacation, ngày sinh, đổi mật khẩu giữ phiên hiện tại — truyền định danh phiên từ cookie/refresh token như
   contracts, Google OAuth `POST /api/v1/auth/google`, handoff create/redeem, legacy codes khi sửa địa chỉ), order (exchange, admin orders lọc
   amount/phone/code, flash-sale report gộp promotion + order), promotion (new_user_only, hàng đợi flash sale), product (import mode, platform stats),
   payment (credentials chỉ ghi — KHÔNG log body; run items), shipping (settings warnings), notification (push config + subscriptions),
   assistant (policies admin, quality stats). Route công khai mới (response-stats, follow GET) có rate limit đọc như route công khai hiện có.
4. B16: rate limit riêng cho `POST /api/v1/checkout` khi body có item flash sale (dùng `RateLimitFlashSale` có sẵn hoặc bucket mới), chuyển
   `admission_token` sang order theo contracts; báo `429` kèm `Retry-After`.
5. Admin A06 báo cáo: bỏ chặn gateway cũ nếu có chặn khoảng ngày (order quyết định), gộp `GetPlatformProductStats` vào handler báo cáo admin.

## Kiểm
`cd services/gateway && gofmt -l <file sửa>`, `golangci-lint run --allow-parallel-runners -c ../../.golangci.yml ./...`,
`go test -race -count=1 ./internal/router/ ./internal/middleware/` (đích danh, lệnh ngắn; tách `-run` nếu quá 2 phút). Báo cáo: bảng route → quyền
→ test; env mới cho compose.

## Bổ sung sau khi `ct` chốt (03cb1c54)
- `internal/httpx/response.go` (`MapGRPCError`/`extractDomainCode`): đăng ký mọi mã lỗi mới ở `docs/contracts.md` §4.12 — `OAUTH_DISABLED`,
  `CREDENTIALS_ENCRYPTION_UNAVAILABLE` → 503; `BUYER_BLOCKED_BY_SHOP` → 403; `SHOP_ON_VACATION`, `EXCHANGE_OUT_OF_STOCK`,
  `VOUCHER_NEW_USER_ONLY`, `FLASH_SALE_ADMISSION_*` → 409; còn lại theo bảng §4.12. Test bảng ánh xạ.
- `internal/middleware/audit.go`: `credentials` đầu vào phải bị `[REDACTED]` (đã có nhờ `"credential"`); thêm ngoại lệ cho
  `credential_previews` và `credentials_updated_at` để `after_json` giữ chuỗi che mặt nạ + thời điểm. Test: body có `credentials` thật ⇒ log
  không chứa giá trị; `credential_previews` giữ nguyên.
- A05 `GET /api/v1/admin/returns/{id}/conversation`: route đọc nên `AdminAudit` không tự ghi ⇒ handler gọi tường minh
  `UserService.WriteAuditLog` (`admin.returns.conversation.read`). Ghi log lỗi thì vẫn trả dữ liệu? KHÔNG: lỗi ghi audit ⇒ 503 (fail-closed).
- A07: gọi `PromotionService.GetFlashSaleCampaignReport` lấy `flash_sale_item_ids` rồi truyền vào `OrderService.GetFlashSaleOrderStats`.
