# Swarm `admin` — web quản trị + người bán

Luật chung: `.agents/briefs/dem-0812/common.md`. Đọc `web/CLAUDE.md`, skill `design-system`.

## Được sửa
`web/src/app/(admin)/**`, `web/src/app/(seller)/**`, `web/src/app/api/admin/**`, `web/src/app/api/seller/**`, `web/src/features/admin/**`,
`web/src/features/seller/**`. KHÔNG sửa `web/src/lib/**`, `web/src/components/**`, `web/src/features/chat/**` hay file khác (swarm `site`
sở hữu) — cần đổi thì ghi báo cáo. Không sửa backend.

Bảng thiếu: `.runs/kiem-tra-0812/uc-admin.tsv`, `uc-seller-ship-pay.tsv`. Mỗi mục: bước 0 xác nhận còn lỗi.

## M1 — UC-A07 (NGHI LỖI): nút Duyệt/Từ chối suất flash sale
`web/src/app/(admin)/admin/flash-sale/AdminFlashSaleClient.tsx:1139,1151,2137-2154` chỉ tắt Duyệt khi APPROVED và Từ chối khi REJECTED, nhưng
backend (`services/promotion/internal/service/promotion.go:956-958,973-975`) chỉ cho chuyển từ PENDING và chặn duyệt khi khung giờ ENDED ⇒ bấm
là 409. Sửa: chỉ hiện/bật hai nút khi suất PENDING và khung giờ chưa kết thúc; trạng thái khác hiện nhãn trạng thái. Test logic (hàm thuần).

## M2 — Người bán: "đã xem" trong chat
`web/src/app/(seller)/seller/chat/SellerChatClient.tsx`: khi mở một hội thoại, đánh dấu đã đọc các tin cũ (unread của shop về 0), và hiện trạng
thái "Đã xem" theo sự kiện WS `read_receipt` (swarm `site` đang sửa `web/src/features/chat/chatTypes.ts` để nhận đúng `read_receipt`; đọc file đó
khi bạn tới mục này — nếu chưa sửa xong thì dùng hàm parse hiện có và ghi chú). Dùng route BFF/gateway sẵn có cho mark-read (tìm trong
`web/src/app/api/seller/**` và gateway router); thiếu thì ghi báo cáo.

## M3 — UC-A11: trang audit log hiện "trước/sau" dễ đọc
`web/src/features/admin/AdminAuditLogClient.tsx:283` đã parse `before_json`. Swarm `be` đang thêm `before_json` cho hầu hết thao tác quản trị.
Kiểm UI hiển thị so sánh trước/sau theo từng trường (đổi gì → tô khác), tra cứu theo người/đối tượng/thời gian đủ (đặc tả B5). Chỉ sửa nếu thiếu.

## M4 — (chờ hợp đồng từ `be`, làm khi file `docs/contracts.md` đã có mục tương ứng) vi phạm gian hàng + giấy tờ KYC
- Trang admin shop (`web/src/features/admin/AdminShopsClient.tsx`): khối "Vi phạm" (danh sách từ `GET /api/v1/admin/shops/{id}/violations`)
  và xem tệp giấy tờ KYC (thay text `business_license_doc` ở ~936-938) qua route đọc có kiểm quyền mà `be` cung cấp.
- Người bán: trang/khối "Vi phạm của cửa hàng" (`GET /api/v1/seller/violations`) và form đăng ký shop tải tệp giấy tờ
  (`web/src/features/seller/SellerShopOnboarding.tsx:603-613`).
Nếu tới M4 mà `docs/contracts.md` chưa có các route này ⇒ dừng, ghi "chờ be".

## Kiểm trước khi báo xong (trong `web/`)
`npx tsc --noEmit -p .`, `npx eslint <file đã sửa>`, `npx prettier --check <file đã sửa>`, `node --test <test liên quan>`. Không `npm run build`.
