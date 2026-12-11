# Swarm `site` — web phía người mua cho đợt "trọn bộ" (09/12)

Đọc trước `.agents/briefs/tron-bo-0912/common.md`, `web/CLAUDE.md`, skill `design-system`, `frontend-design`,
`.agents/briefs/thuat-ngu-chuan/glossary.md`. Hợp đồng REST: `docs/contracts.md` do swarm `ct` chốt; gateway đang được swarm `gw` cài đồng thời
— BFF gọi đúng route contracts, test BFF bằng gateway giả theo mẫu có sẵn.

## Được sửa
`web/src/app/(site)/**`, `web/src/app/(shop)/**`, `web/src/features/{site,account,chat,checkout,search,cart}/**` (trừ phần người bán),
`web/src/app/api/**` TRỪ `api/admin/**`, `api/seller/**`, `api/metrics/**`; `web/public/` (service worker mới). Cấm `web/src/lib/server/gateway.ts`
(swarm `obs`), `web/src/lib/admin-rbac.ts`, `(seller)`, `(admin)`, `features/{admin,seller}`.

## Việc (theo thứ tự)
1. B21 trang gian hàng: dải tin cậy thêm tỷ lệ phản hồi + thời gian phản hồi (từ `response-stats`) và số người theo dõi + nút Theo dõi/Bỏ theo dõi
   (chưa đăng nhập ⇒ dẫn đăng nhập rồi quay lại); shop đang nghỉ ⇒ banner thông báo (message + ngày quay lại), ẩn/khoá nút Thêm vào giỏ/Mua ngay ở
   PDP/thẻ/giỏ, checkout hiện lỗi `SHOP_ON_VACATION` rõ ràng.
2. B19 hồ sơ: ô Ngày sinh (`input type="date"`, tuỳ chọn); đổi mật khẩu xong vẫn ở lại phiên hiện tại (không đăng xuất), báo các thiết bị khác đã bị
   đăng xuất.
3. B11 Google: nút "Đăng nhập bằng Google" trên trang đăng nhập/đăng ký (ẩn khi `/api/auth/google/config` báo tắt hoặc tương đương contracts).
   Luồng: `/api/auth/google/start` (host gốc; tạo `state` + PKCE + `nonce` lưu cookie httpOnly ngắn hạn, gắn host đích) → Google → callback host gốc
   `/api/auth/google/callback` (kiểm `state`) → gateway `POST /api/v1/auth/google` → nếu host đích là site: tạo handoff, chuyển hướng tới
   `https://<site>/api/auth/handoff?code=…` để redeem và đặt cookie phiên trên host site. Chống open redirect (host đích phải là site đã xuất bản).
4. B09 đổi trả: chọn "Trả hàng hoàn tiền" hoặc "Đổi hàng" (chọn phân loại thay thế cùng sản phẩm); tải ảnh bằng chứng THẬT (không còn dán URL) qua
   `POST /api/orders/{id}/evidence`, xem lại qua route có kiểm quyền; khiếu nại cũng tải ảnh thật; hiển thị đơn thay thế khi đổi hàng được duyệt.
5. B22 thẻ voucher trong chat (người mua): hiển thị thẻ, nút "Lưu" gọi lưu voucher; voucher khách mới bị từ chối ⇒ thông báo `VOUCHER_NEW_USER_ONLY`.
6. B23/B14 push: trong cài đặt thông báo bật lại cột Push khi `push/config` enabled; xin quyền trình duyệt, đăng ký service worker
   `web/public/sw-push.js` (hiển thị thông báo, bấm mở link cùng origin), gửi subscription; tắt ⇒ unregister. Link thông báo trỏ nội dung đã xoá ⇒
   trang báo "Nội dung không còn tồn tại" (đọc tsv B23).
7. B26 sửa địa chỉ: cho phép khi `PENDING`; đơn trả trước tăng phí ⇒ hộp chọn "Trả thêm X₫" hoặc "Giữ địa chỉ cũ" theo contracts.
8. B16 flash sale có hàng đợi: bấm Mua ngay ⇒ vào hàng đợi, hiện vị trí/đếm ngược, tới lượt thì checkout kèm `admission_token`; 429 ⇒ báo thử lại.
9. SHIP01: form sửa địa chỉ gửi `legacy_*` như form tạo (đọc `AccountAddressForm.tsx`).

## Kiểm
`cd web && npx tsc --noEmit -p .`, `npx eslint <file sửa>`, `npx prettier --check <file sửa>`, `npm run check:data`, test unit theo
`package.json` (`node --test` đích danh file mới/sửa). Không `npm run build` (manager chạy). Mỗi mục UI: ghi "cần chụp 390/1440" + đường dẫn trang.
