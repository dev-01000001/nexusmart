# Swarm `site` — web người mua: UC Cao còn thiếu + NGHI LỖI

Luật chung: `.agents/briefs/dem-0812/common.md`. Đọc `web/CLAUDE.md`, skill `design-system`.

## Được sửa
`web/src/app/(site)/**`, `web/src/app/(shop)/**`, `web/src/features/**` (TRỪ thư mục/feature chỉ dùng cho admin hoặc seller),
`web/src/lib/**`, `web/src/components/**`, `web/src/context/**`, BFF `web/src/app/api/**` TRỪ `api/admin/**` và `api/seller/**`.
Không sửa backend (`services/**`): cần thì ghi vào báo cáo. Bạn sở hữu file dùng chung của web (`lib`, `components/ui`, kiểu gateway):
đổi chữ ký hàm dùng chung thì giữ tương thích cho trang admin/seller.

Bảng thiếu chi tiết: `.runs/kiem-tra-0812/uc-buyer.tsv` (cột "Còn thiếu"). Mỗi mục: bước 0 xác nhận còn lỗi.

## S1 — UC-B15/B06 (Cao): voucher hết lượt/không hợp lệ lúc đặt hàng ⇒ báo lỗi, BỎ voucher, tính lại tổng
Đặc tả B06 "Voucher không hợp lệ: bỏ voucher, tính lại tổng tiền"; B15 "Voucher hết lượt ngay lúc đặt: báo lỗi, tính lại tổng tiền".
Backend cố ý từ chối (strict) — giữ nguyên. Web: `web/src/app/(site)/s/[host]/checkout/CheckoutClient.tsx` ~1127-1129 chỉ gọi `loadCheckoutMeta()`
(~460-464 không xoá `selectedVoucherId`), `previewRequestKey` (~611-621) không đổi ⇒ không tính lại, kẹt gửi lại mã hết lượt (~1016-1018).
Sửa: mọi lỗi voucher (`VOUCHER_*`, hết lượt, không đủ điều kiện, shop tạm khoá…) khi đặt hàng ⇒ bỏ chọn voucher đó, tải lại danh sách, tính lại
tổng (preview mới), hiện thông báo nêu mã bị bỏ và lý do theo glossary; người mua bấm đặt lại được ngay. Test unit cho phần logic (hàm thuần
trong `web/src/features/checkout/`).
Kèm: mâu thuẫn `PHONE_NOT_VERIFIED` (CheckoutClient ~980-987 coi là gợi ý nhưng `canPlaceOrder` ~1314-1322 khoá nút khi phiên cũ chưa làm mới):
chọn một hành vi nhất quán — khi đã xác minh SĐT ở tab khác, nút đặt hàng không bị khoá sai (làm mới phiên/`/api/auth/me` trước khi đánh giá).

## S2 — UC-B19 (NGHI LỖI mới): đổi email xong mọi phiên bị thu hồi nhưng người dùng vẫn ở /account với cookie chết
Backend `services/user/internal/service/sessions_email.go:543-552` thu hồi mọi refresh token + `revoked_before=now` (đúng thiết kế, giữ nguyên).
BFF `web/src/app/api/users/me/email/verify/route.ts:18-32` không xoá cookie; UI `AccountSecuritySections.tsx:158-178`, `AccountClientView.tsx:1581-1588`
không đăng xuất. Sửa: BFF xoá cookie phiên (dùng helper có sẵn của logout) khi xác minh thành công; UI báo "Email đã đổi, vui lòng đăng nhập lại
bằng email mới" rồi chuyển tới trang đăng nhập của đúng host (site hoặc host gốc). Kiểm luôn đổi mật khẩu (`ChangePassword`,
`services/user/.../governance.go:765,777` thu hồi cả phiên hiện tại): web phải xử lý giống hệt (không để người dùng kẹt với cookie chết).
Test unit/BFF theo mẫu có sẵn.

## S3 — UC-B14 (NGHI LỖI): trạng thái "đã xem" trong chat không bao giờ hiện
Backend phát WS `type="read_receipt"` (`services/chat/internal/hub/hub.go:26`), web chỉ nhận `"read"` (`web/src/features/chat/chatTypes.ts:696`).
Và `SiteChatWidget.tsx:207-281` chỉ gửi đã đọc khi có tin WS mới, không đánh dấu đã đọc các tin cũ lúc mở hội thoại (unread của người mua
không về 0 với tin nhận lúc offline). Sửa web nhận đúng `read_receipt` (đọc payload backend gửi để map đúng trường); khi mở hội thoại gọi
đánh dấu đã đọc (REST nếu gateway có route — tìm trong `services/gateway/internal/router/router.go`; thêm BFF route
`web/src/app/api/chat/conversations/[id]/read/route.ts` nếu cần). Nếu gateway chưa có route REST mark-read ⇒ dùng WS `read` có sẵn; không sửa backend.
Áp cho cả widget người mua; phía seller (`(seller)`) thuộc swarm khác — chỉ sửa `chatTypes.ts` dùng chung để seller cũng hưởng.

## S4 — UC-B03 (Cao): 0 kết quả tìm kiếm ⇒ gợi ý từ gần đúng (đã có) + sản phẩm phổ biến của cửa hàng
`web/src/features/search/SiteSearchResults.tsx:673-695` chỉ có EmptyState. Thêm khối "Sản phẩm phổ biến" (bán chạy/đánh giá cao của chính cửa hàng,
dùng dữ liệu/BFF sẵn có — ví dụ nguồn của "Gợi ý hôm nay"/bán chạy ở trang chủ site). Kiểm ngoại lệ "Search service lỗi: fallback về Product
service" đã có chưa (BFF tìm kiếm của site); chưa có thì thêm fallback ở BFF (gọi danh sách sản phẩm của shop lọc theo từ khoá).

## S5 — UC-B20 (Cao): /products của site
`web/src/lib/server/sites.ts:344-356` tải tối đa 500 SP rồi lọc/phân trang phía client; thiếu lọc giá/đánh giá; phân trang đánh số
(`SiteCatalogView.tsx:648-721`) thay vì cuộn tải thêm; danh mục trống không gợi ý danh mục liên quan (`SiteCatalogView.tsx:612-626`).
Làm theo thứ tự, dừng ở mức đủ đặc tả: (a) lọc theo khoảng giá + số sao + sắp xếp, dùng tham số gateway `/api/v1/products` hoặc search của shop
nếu đã hỗ trợ (đọc `services/gateway/internal/router` handler products/search để biết tham số) — không có thì lọc ở BFF trên trang dữ liệu;
(b) "Xem thêm"/cuộn tải thêm theo trang từ server (giữ URL có thể chia sẻ); (c) danh mục trống ⇒ hiện danh mục cùng cha/danh mục khác có hàng.
Nếu cần tham số backend mới ⇒ ghi vào báo cáo, làm phần web với dữ liệu hiện có.

## Kiểm trước khi báo xong (trong `web/`)
`npx tsc --noEmit -p .`, `npx eslint <file đã sửa>`, `npx prettier --check <file đã sửa>`, `node --test <test liên quan>` (hoặc
`npm run test:unit` nếu nhanh). Không `npm run build`.
