# Swarm `wq` — 2 lỗi web nhỏ (09/12)

Đọc trước `.agents/briefs/tron-bo-0912/common.md`, `web/CLAUDE.md`, skill `design-system`. Làm nhanh, diff nhỏ.

## Được sửa
`web/src/app/(seller)/seller/chat/SellerChatClient.tsx`, `web/src/features/account/AccountClientView.tsx`,
`web/src/app/(site)/s/[host]/orders/[id]/page.tsx`, `web/src/features/account/OrderDetailClientView.tsx`, file test MỚI cạnh chúng (hoặc helper
thuần mới trong `web/src/features/account/` / `web/src/features/chat/`).

## Việc
1. UC-B14 NGHI LỖI: người bán không thấy ảnh chat người mua gửi khi URL là `http://…/media/users/…` (dev) vì `SellerChatClient.tsx` (~dòng 1406)
   dùng `sanitizeSafeUrl(msg.body)` (chặn `http:`) trong khi phía người mua dùng `resolveChatImageDisplaySrc`. Dùng cùng hàm phía người mua (đọc
   nó trước; giữ chặn `javascript:`/host lạ). Test helper với URL https, http dev `/media/users/…`, host lạ, `javascript:`.
2. UC-PAY06: thông báo đơn quá hạn thanh toán có link `?action=reorder`. (a) `AccountClientView.tsx` (~1902-1940): link có `action=reorder` ⇒
   hiện nút "Mua lại" (theo glossary) cạnh "Xem chi tiết". (b) `orders/[id]/page.tsx`: đọc `searchParams.action`, giữ `?action=reorder` khi
   chuyển sang đăng nhập (`requireSession(nextPath)`), truyền prop `autoReorder`. (c) `OrderDetailClientView.tsx` (~540-569): đơn `CANCELLED` +
   `autoReorder` ⇒ mở xác nhận một bấm "Mua lại" (KHÔNG tự thêm giỏ khi chưa bấm), dùng `handleReorder` có sẵn. Test helper thuần nhận diện link.

## Kiểm
`cd web && npx tsc --noEmit -p .`, `npx eslint <file đã sửa>`, `npx prettier --check <file đã sửa>`, `node --test <file test mới>` (theo cách chạy
test unit của repo — xem `package.json` script `test:unit`).
