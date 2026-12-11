# Swarm `site2` — web phía người mua: B26, B16, B14, B22, S18, SHIP08 (hiển thị)

Đọc thêm: `web/CLAUDE.md`, skill `design-system`, glossary. Ngân sách First Load JS: `/s/[host]` và PDP ≤ 296 kB (hiện 272/279 kB); không
import qua barrel trong `(site)` và `features/{site,search,commerce,account,chat,assistant}`.

## Được sửa
`web/src/app/(site)/**`, `web/src/app/(shop)/**`, `web/src/features/{site,account,chat,checkout,search,commerce,product}/**`,
`web/src/lib/site/**`, `web/src/lib/server/sites.ts` (+ test), `web/src/app/api/**` TRỪ `api/admin/**`, `api/seller/**`, `api/metrics/**`.
Cấm: `web/src/app/(seller|admin)/**`, `web/src/features/{seller,admin}/**`, `api/admin/**`, `api/seller/**` (swarm `sa2`); mọi thứ ngoài `web/`.

## Việc (theo thứ tự)
1. **B26 (NGHI LỖI)**: `web/src/app/(site)/s/[host]/checkout/pending/[id]/PaymentWaitingClient.tsx:63-73,89-91,205` lấy
   `shop_allocations[0].order_id` = `address-surcharge:<change_id>` ⇒ tự chuyển hướng và nút "Xem đơn hàng" trỏ `/orders/address-surcharge%3A…` (404).
   Sửa: order id tổng hợp (chứa `:`, gồm `address-surcharge:` và `reconciliation-topup:` của swarm `money`) không phải đơn thật ⇒ dùng
   `fallbackOrderId` (`?order=`). Ẩn lựa chọn đổi sang COD cho các giao dịch tổng hợp này. Map `pending_address_change_payment_id` trong
   `features/account/orderView.ts` để tải lại `/orders/[id]` vẫn thấy nút "Mở trang thanh toán phụ phí".
2. **B16 (NGHI LỖI)**: `web/src/app/(site)/s/[host]/flash-sale/FlashSaleClient.tsx:234-251,410-423` coi `ADMITTED` không token là "chưa mở".
   Backend (`svc4`) sẽ trả token mới khi đã được vào; phía web vẫn phòng: `ADMITTED` mà token rỗng ⇒ dùng `readActiveFlashAdmissionToken()`
   cùng `flashSaleId` nếu còn hạn, không có thì gọi lại `POST …/queue` một lần; chỉ báo lỗi khi vẫn không có token.
3. **B14**: `web/src/lib/site/host.ts:329,345-350` xếp `/api/notifications/push/*` vào `isBuyerApiPath` ⇒ 404 trên host gốc nên người bán không bật
   được Web Push. Miễn trừ giống `/api/notifications/preferences`. (Nút bật/tắt phía người bán do `sa2` làm, tái dùng
   `web/src/features/account/pushSubscription.ts`; giữ API module đó ổn định, nếu cần export thêm thì ghi trong báo cáo.)
4. **B22**: thẻ voucher có `new_user_only = true` hiển thị nhãn "Khách mới" ở `SiteVoucherStripClient.tsx`, PDP và trang `/vouchers` (đọc trường
   từ DTO hiện có; thiếu trong BFF thì chuyển tiếp ở route BFF người mua).
5. **S18**: giá giảm của chương trình giảm giá cửa hàng chưa hiện trên thẻ tìm kiếm và thẻ danh sách: (a) `features/search/searchTypes.ts:333-345`
   `normalizeSearchItem` ưu tiên `effective_price_vnd` + `original_price_vnd` từ `/api/v1/search` (sản phẩm nhiều phân loại: giá "từ");
   (b) `lib/server/sites.ts` `loadShopSiteRenderData` và `loadShopCatalogPage` nạp `/api/v1/shop-discounts/active` (như PDP đã làm ở
   `sites.ts:619`) và gắn giá giảm + giá gốc gạch cho `SiteProductCard` khi không trùng Flash Sale. Không làm chậm trang: một lời gọi mỗi trang.
6. **SHIP08 (hiển thị)**: trang đơn của người mua, khối trả hàng: nếu DTO có `return_fee_vnd > 0` và `return_fee_bearer = "BUYER"` thì hiện
   "Phí vận chuyển trả hàng (bạn chịu): -X₫" và số tiền hoàn thực nhận. Swarm `money` thêm 2 trường đó vào DTO; viết code chịu được khi chưa có.

## Kiểm (dán output, trong `web/`)
`npm run lint` (0 problem) · `npm run format:check` · `npm run test:unit` (số pass/fail) · `npm run check:data` · `npx tsc --noEmit -p .`.
Không build; manager build và đo First Load JS.
