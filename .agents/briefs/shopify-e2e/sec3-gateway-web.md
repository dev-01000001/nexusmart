# SEC3 — Sửa bảo mật đợt 1 ở gateway + BFF (SEC-04, SEC-05, SEC-06, SEC-03 thông điệp, SEC-11)

Luật chung BẮT BUỘC: `.agents/briefs/shopify-e2e/p3-common.md`. Báo cáo: `.runs/shopify-e2e/sec-wave1.md` (đọc kỹ SEC-04, SEC-05, SEC-06, SEC-11 và
"Câu 3"). Payment đã sửa phía service (commit `27f145bf`): `ReleaseEscrow` trả gRPC `NotFound` cho mã nhóm/mã lạ và `Conflict` khi phân bổ không ở
trạng thái giải ngân được; `DecideSellerPayout` trả `PermissionDenied` (`MAKER_CHECKER_CONFLICT`) khi người duyệt = người yêu cầu.

## ĐƯỢC SỬA
- `services/gateway/internal/router/handlers_media.go`, `services/gateway/internal/router/handlers_payment.go`, `services/gateway/internal/config/config.go`
  (+ test sẵn có/mới `*_test.go` cạnh các file đó, KHÔNG `router.go`, KHÔNG `httpx/response.go`)
- `web/src/app/api/seller/media/route.ts`, `web/src/components/app/mediaUploadUtils.ts`, `web/src/app/media/[...key]/route.ts`,
  `web/src/features/admin/AdminReconciliationHelpers.ts`, `web/src/app/api/admin/orders/[id]/escrow-release/route.ts`,
  `web/src/app/api/admin/payouts/[id]/decision/route.ts`, `web/src/app/api/admin/products/route.ts` (+ test sẵn có của các file này)

## Việc
1. **SEC-05 (ưu tiên cao — lộ GPS):** ảnh tải lên phải bỏ hết metadata (EXIF/GPS/XMP/ICC tùy chọn) TRƯỚC khi băm sha256 và lưu: JPEG, PNG decode +
   encode lại bằng thư viện chuẩn (JPEG chất lượng 90); WebP: nếu `go.mod` gateway không có encoder WebP thì bóc chunk `EXIF`/`XMP ` theo cấu trúc RIFF
   (cập nhật kích thước RIFF/VP8X cờ) — có test với ảnh mẫu mang EXIF GPS (tạo trong test, không file nhị phân lớn). Chặn bom giải nén: từ chối ảnh
   > 40 triệu điểm ảnh bằng `DecodeConfig` trước khi decode. Phục vụ `/media/*`: thêm `frame-ancestors 'none'` vào CSP sẵn có và
   `Content-Disposition: inline`.
2. **SEC-04:** gateway giới hạn số upload đồng thời (semaphore toàn tiến trình, ví dụ 8; quá ⇒ 429 có `Retry-After`) và đọc body bằng
   `http.MaxBytesReader` (giữ trần 5 MiB). BFF `POST /api/seller/media`: khi không có `Content-Length` (chunked) bọc stream bằng bộ đếm cắt ở 5 MiB
   (trả 413), không chuyển thẳng `req.body`.
3. **SEC-06 phía gateway + web:** gateway trả đúng 404/409 từ `ReleaseEscrow` (không còn 200 `released:false` cho mã sai); audit chỉ ghi khi 2xx (giữ
   mẫu sẵn có). Web: thông điệp tiếng Việt cho 404 ("Không tìm thấy đơn hàng con. Vui lòng nhập mã đơn hàng, không nhập mã thanh toán nhóm.") và 409
   theo glossary; dọn nhánh `released:false` không còn xảy ra nếu test cho phép. Payout decision: 403 `MAKER_CHECKER_CONFLICT` ⇒ "Người tạo yêu cầu
   rút tiền không thể tự duyệt.".
4. **SEC-11:** giới hạn `If-None-Match` ≤ 256 ký tự ở BFF `media/[...key]` và gateway; allowlist query `status` ở `api/admin/products/route.ts`.
5. SEC-09 (nhiều replica web) KHÔNG làm: thêm `// ponytail:` ở `web/src/lib/server/tokens.ts`? — KHÔNG sửa file đó (ngoài danh sách), chỉ ghi vào
   báo cáo.

## Kiểm (lệnh ngắn)
`cd services/gateway && go build ./... && go vet ./... && go test -count=1 -run 'Media|Escrow|Payout|Config' ./internal/router/ ./internal/config/`;
`cd web && npx eslint <file đã sửa…> && node --test <test liên quan>`.
