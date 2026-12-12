# Swarm `web-sau` — L2 ("Đã nhận được hàng" không hỏi xác nhận), L4 ("Tóm tắt AI" cho sản phẩm chưa có đánh giá)

Đọc trước `.agents/briefs/sua-loi-1212/common.md`.

**Được sửa**: `web/src/features/account/**`, `web/src/app/(site)/s/[host]/orders/**`, `web/src/app/(seller)/seller/engagement/**`,
`web/src/features/seller/sellerApiTypes.ts`.
**Cấm sửa**: `web/src/features/site/**`, `web/src/features/checkout/**`, `web/src/features/commerce/**`, `web/src/context/**`,
`web/src/lib/server/**`, `services/**`, mọi thứ ngoài `web/`.

## 1. L2 — Bấm "Đã nhận được hàng" một lần là đơn hoàn tất, không hỏi lại
Hiện trạng: `web/src/features/account/OrderDetailClientView.tsx:2970-2980` gọi thẳng `handleConfirmReceived` (`:643-662`, `POST
/api/orders/{id}/confirm-received`), không hộp xác nhận. Sau khi hoàn tất, nút "Yêu cầu trả hàng/hoàn tiền" biến mất vì chỉ hiện khi đơn "Đã
giao" (`features/account/orderView.ts:607`). Đúng đặc tả UC-B17: có vấn đề với hàng thì mở yêu cầu trả hàng **thay vì** xác nhận; đơn hoàn tất là
tiền chuyển cho người bán. KHÔNG đổi điều kiện trả hàng, KHÔNG đụng backend.

Cần: bấm "Đã nhận được hàng" mở `AlertDialog` (primitive sẵn có ở `web/src/components/ui/alert-dialog`, đi qua `UiScope` như các dialog khác trong
file). Nội dung (giữ ý, chỉnh chữ theo glossary nếu cần):
- Tiêu đề: "Xác nhận đã nhận được hàng?"
- Mô tả: "Đơn hàng sẽ chuyển sang Hoàn tất và tiền được chuyển cho cửa hàng. Sau khi xác nhận, bạn không thể yêu cầu trả hàng/hoàn tiền cho
  đơn này. Nếu sản phẩm có vấn đề, hãy chọn Yêu cầu trả hàng/hoàn tiền."
- Nút: "Quay lại" (đóng, không gọi API) và "Xác nhận đã nhận hàng" (gọi `handleConfirmReceived`, nút bận khi đang gửi, lỗi hiện như hiện nay).
Kiểm cả nơi khác có nút xác nhận nhận hàng trong `features/account/**` (danh sách đơn) — có thì áp cùng hộp thoại. Test theo mẫu test có sẵn của
`features/account` (`*.test.mjs`); nếu không test được component bằng `node --test` thì tách chữ/điều kiện ra hàm hoặc hằng thuần và test phần đó,
ghi rõ trong báo cáo (manager kiểm luồng trên trình duyệt thật).

## 2. L4 — Tab "Đánh giá" liệt kê mọi sản phẩm, "Tóm tắt AI" của sản phẩm chưa có đánh giá báo lỗi đỏ 404
Hiện trạng: `web/src/app/(seller)/seller/engagement/SellerInteractionClient.tsx` — tab "Đánh giá" đếm `products.length` (`:365-370`), tiêu đề
"Đánh giá sản phẩm ({filteredProducts.length})" (`:384`) và mỗi sản phẩm đều có nút "Tóm tắt AI" (`:466-478`); sản phẩm chưa có đánh giá bấm vào
⇒ `GET /api/seller/products/{id}/review-summary` 404 ⇒ hiện lỗi. Dữ liệu `/api/seller/products` đã có `review_count` (stack audit: "Xám đá" = 1,
"Trắng" = 2, các sản phẩm khác 0); `rating_count` KHÔNG có trong phản hồi — đừng dựa vào nó.

Cần: thêm `review_count?: number` vào `GwSellerProduct` (`features/seller/sellerApiTypes.ts`) nếu chưa có. Tab "Đánh giá" và danh sách chỉ gồm sản
phẩm có `review_count > 0`; số trên tab và tiêu đề là số sản phẩm có đánh giá; mỗi dòng hiện số đánh giá ("2 đánh giá"). Không còn sản phẩm nào có
đánh giá ⇒ `EmptyState` "Chưa có đánh giá nào" (không phải lỗi). Giữ nguyên xử lý lỗi hiện có cho các lỗi khác của "Tóm tắt AI". Tách phần lọc/đếm
thành hàm thuần. Test: `node --test` cho hàm đó (sản phẩm 0/1/2 đánh giá, thiếu `review_count` ⇒ coi là 0).

## Lệnh kiểm phải xanh trước khi báo xong (chạy trong `web/`, dán phần cuối output)
`npx eslint <file đã sửa>`, `npx prettier --check <file đã sửa>`, `node --test <file test đã thêm/sửa>`, rồi MỘT lần cuối:
`npx tsc --noEmit -p .` (quá 2 phút thì ghi rõ). Không chạy `npm run build`.
