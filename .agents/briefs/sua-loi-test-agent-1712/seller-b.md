# Swarm `seller-b`: M5, U12, U13, U14, U15, U16

Đọc trước `.agents/briefs/sua-loi-test-agent-1712/common.md`, `web/CLAUDE.md` và skill `design-system`.

**Được sửa**
- `web/src/app/(seller)/seller/{profile,promotions,chat,orders,returns,customers}/**`
- Trong `web/src/features/seller/`:
  - `SellerPromotionsClient.tsx`, `promotionsHelpers.ts`
  - `sellerChatHelpers.ts`
  - `SellerOrdersClient.tsx`, `SellerReturnsClient.tsx`
  - `sellerShopSettingsHelpers.ts`
  - `assistant/**`
  - `customers/**`
  - Các tệp CHỈ được dùng bởi các route trên. Kiểm bằng grep import, ví dụ component danh sách khách hàng.
- `web/src/app/api/seller/shop/vacation/**`
- Các ca về tạm nghỉ trong `web/src/features/seller/sellerTronBoHelpers.test.mjs` và `web/src/app/api/seller/seller-tron-bo-routes.test.mjs`.

**Cấm sửa**
- `web/src/components/**`. `SaveBar` do swarm `seller-a` sửa (U1), nên thanh «Thay đổi chưa lưu» đè header ở `/seller/profile` không phải việc của bạn.
- `SellerOverviewClient.tsx`, `SellerProductsClient.tsx`, `ProductFormView*`
- `web/src/features/seller/{collections,site}/**`
- `web/src/app/(seller)/seller/{products,site}/**`
- `web/src/lib/**`, `web/src/styles/**`, các `web/src/app/api/**` khác
- `web/src/features/{site,admin,platform}/**`
- `services/**`

Ghi chú về cuộn: swarm `site` thêm `html { scroll-padding-top: 5rem }` vào `ui.css`. Mọi `scrollIntoView` dựa vào quy tắc đó.

## 1. M5: chọn ngày tạm nghỉ quá 90 ngày bị báo sai nguyên nhân

- Backend `services/user/internal/service/shop_follow_vacation.go:23-24` trả cùng mã `INVALID_VACATION_UNTIL` cho hai trường hợp: ngày ở quá khứ và ngày quá 90 ngày.
- `validateShopVacationInput` (`web/src/features/seller/sellerShopSettingsHelpers.ts:61-78`) không kiểm trần 90 ngày.
- BFF `web/src/app/api/seller/shop/vacation/route.ts:11,37-41` đổi mọi lỗi `INVALID_VACATION_UNTIL` thành «…phải nằm trong tương lai.».
- Chốt (manager): KHÔNG sửa backend và không đổi hợp đồng. Chỉ sửa web:
  - `validateShopVacationInput` kiểm thêm trần 90 ngày với mã riêng `VACATION_UNTIL_TOO_FAR` (thêm vào union kiểu ở dòng 16), câu lỗi theo glossary, ví dụ «Thời điểm mở lại không được quá 90 ngày kể từ bây giờ.».
  - BFF đã gọi hàm này trước khi tới backend, nên tự chặn đúng câu.
  - Câu dự phòng khi backend vẫn trả `INVALID_VACATION_UNTIL` (ca sát biên) đổi thành «Thời điểm dự kiến mở lại phải nằm trong tương lai và không quá 90 ngày.».
  - Nếu ô chọn ngày là `<input type="date|datetime-local">` thì thêm thuộc tính `min`/`max` tương ứng.
- Test `node --test`:
  - Hiện tại cộng 91 ngày ⇒ `VACATION_UNTIL_TOO_FAR`.
  - Cộng 89 ngày ⇒ hợp lệ.
  - Quá khứ ⇒ `INVALID_VACATION_UNTIL`.

## 2. U12: Cài đặt cửa hàng, khối vận chuyển

Ở `web/src/app/(seller)/seller/profile/SellerProfileClient.tsx`:
- Dòng 1291 in «Mã đơn vị: {car.code} · …», nên người bán thấy `mock_express`. Bỏ mã nội bộ khỏi chữ, giữ phần mô tả phía sau.
- Lỗi khi tắt hết đơn vị vận chuyển hiện trong khối «Miễn phí vận chuyển». Chuyển lỗi về ngay dưới danh sách công tắc đơn vị vận chuyển, gắn `aria-invalid` hoặc `aria-describedby`.

## 3. U13: Khuyến mãi (`/seller/promotions`)

Các tệp: `SellerPromotionsClient.tsx` và `promotionsHelpers.ts`.
- Lỗi hiện ở đầu ngăn kéo, xa ô:
  - «Tạo mã giảm giá mới»: ô «Mức giảm (₫)».
  - «Tạo chương trình giảm giá»: ô «Giá sau giảm (₫)».
  - Cần: lỗi theo từng ô hiện ngay dưới ô sai theo mẫu `Field`. Lỗi chung (lỗi máy chủ) mới để ở đầu.
- «Hủy» khi ngăn kéo đã có thay đổi thì hỏi xác nhận bằng `AlertDialog`: «Bỏ thay đổi?», với «Tiếp tục chỉnh sửa» và «Bỏ thay đổi». Chưa có thay đổi thì đóng ngay.
- Chữ gợi ý ô «Tên hiển thị (tùy chọn)» mất nửa chữ «₫» cuối: rút gọn cho vừa ô.
- Thẻ lọc ghi «Đã tắt» nhưng cột «Trạng thái» ghi «Tạm dừng» cho cùng trạng thái: dùng một nhãn ở cả hai chỗ, theo glossary; glossary không nói thì dùng «Tạm dừng».
- Test `node --test`: hàm kiểm theo ô trả lỗi gắn đúng trường; hàm hoặc điều kiện hỏi xác nhận khi có thay đổi.

## 4. U14: Tin nhắn, câu trả lời nhanh (`/seller/chat`)

Các tệp: `SellerChatClient.tsx` và `sellerChatHelpers.ts`.
- Biểu mẫu chỉ hiện một lỗi chung. Cần: báo lỗi ngay dưới ô «Tiêu đề ngắn», và dưới ô nội dung nếu có.
- Nút xoá mẫu trả lời nhanh xoá ngay. Cần: hỏi xác nhận bằng `AlertDialog` trước khi xoá.
- Test `node --test` cho hàm kiểm theo ô.

## 5. U15: chữ gợi ý bị cắt

- `/seller/orders` (`SellerOrdersClient.tsx`): «…mã vận đơn…» hiện «mã vận đơ».
- `/seller/customers` (`web/src/features/seller/customers/SellerCustomersClient.tsx`): «…số điện thoại…» hiện «số điện tho».
- Cách sửa: rút gọn cho vừa ô ở 1440px và 390px, giữ ý chính (ví dụ «Mã đơn, mã vận đơn»).

## 6. U16: header che tiêu đề khối «Hỏi thử»

- `web/src/features/seller/assistant/AssistantSettingsTab.tsx:281` cuộn bằng `scrollIntoView({ block: "center" })`. Khối cao nên phần đầu nằm dưới header.
- Cần: dùng `block: "start"` cho khối này, dựa vào `scroll-padding-top` chung.
- Dòng 234 (cuộn tới ô nhập) giữ nguyên nếu không bị che.

## Kiểm trước khi báo xong

Chạy trong `web/`:
```
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test <các tệp test mới và tệp test tạm nghỉ đã sửa>
npx eslint <các tệp đã sửa>
npx prettier --check <các tệp đã sửa>
npx tsc --noEmit -p .
```
