# Swarm `sa2` — web Kênh Người Bán + Trang quản trị: B09, B14, B22, B16, A06, SHIP08, A14

Đọc thêm: `web/CLAUDE.md`, skill `design-system`, glossary.

## Được sửa
`web/src/app/(seller)/**`, `web/src/app/(admin)/**`, `web/src/features/{seller,admin}/**`, `web/src/app/api/seller/**`, `web/src/app/api/admin/**`,
`web/src/lib/admin-rbac.ts` (chỉ nếu cần).
Cấm: `(site)`, `(shop)`, `features/{site,account,chat,checkout,search,commerce,product}`, `lib/site/**`, các `api/**` khác (swarm `site2`);
ngoài `web/`. Được IMPORT (không sửa) `web/src/features/account/pushSubscription.ts`.

## Việc (theo thứ tự)
1. **B09**: người bán chưa xử lý được Đổi hàng và chưa xem được ảnh bằng chứng riêng tư.
   - `web/src/app/api/seller/returns/[id]/respond/route.ts:18` chỉ nhận `ACCEPT_REFUND|ACCEPT_RETURN|REJECT`: thêm `EXCHANGE`, chuyển tiếp
     `exchange_sku_id`, `evidence_keys` đúng hợp đồng gateway (`docs/contracts.md`, tìm `EXCHANGE`).
   - BFF mới `GET web/src/app/api/seller/orders/[id]/evidence/[name]/route.ts`: kiểm phiên người bán rồi proxy `GET /api/v1/orders/{id}/evidence/{name}`
     (gateway đã cho seller của shop xem), giữ `Cache-Control: private, no-store`, kiểm `name` theo đúng regex gateway.
   - `features/seller/sellerApiTypes.ts:530-554` + `SellerReturnsClient.tsx`: hiện `return_type`, phân loại đổi, đơn thay thế, ảnh bằng chứng;
     nút "Chấp nhận đổi hàng"; tab "Đã xong" gồm cả `EXCHANGED` (dòng 143-151 đang lọc bỏ).
2. **B14**: nút bật/tắt thông báo đẩy trình duyệt cho người bán (ở `seller/engagement` hoặc `seller/chat`), tái dùng `pushSubscription.ts`;
   ẩn khi `/api/notifications/push/config` báo tắt. (Swarm `site2` mở route push trên host gốc.)
3. **B22**: BFF `api/seller/vouchers/route.ts` và `[id]/route.ts` chuyển tiếp `new_user_only`; ô "Chỉ áp dụng cho khách hàng mới" trong
   `SellerPromotionsClient.tsx`; `sellerChatHelpers.ts:130-137` đưa `new_user_only` vào metadata thẻ voucher trong chat.
4. **B16**: admin tạo/sửa Flash Sale có ô "Bật hàng chờ" (`queue_enabled`, đã có trong hợp đồng `POST /api/v1/admin/flash-sales`):
   `AdminFlashSaleHelpers.ts:317-372`, `api/admin/flash-sales/route.ts`, `AdminFlashSaleClient.tsx`.
5. **A06**: `features/admin/AdminOverviewClient.tsx:876` nhãn "(tối đa 366 ngày)" ⇒ đúng giới hạn 1.825 ngày (backend `svc4` nâng lên 1825).
6. **SHIP08**: `features/seller/SellerFinancePayoutHelpers.ts:133-146` thêm nhãn `return_shipping_fee: "Phí vận chuyển trả hàng"`.
7. **A14 — Yêu cầu chuyển bù** (hợp đồng chốt, backend do `money` làm song song): `POST /api/v1/admin/reconciliation/queue/{id}/resolve` nhận
   `{"action":"REQUEST_TOPUP","payment_id","note"}`, trả `{"item":{...,"status":"awaiting_topup","shortfall_vnd","topup_payment_id"},
   "topup_payment":{"payment_id","amount_vnd","method","qr_url","qr_code","pay_url","expires_at"},"already_resolved":false}`; lỗi
   `409 RECONCILIATION_TOPUP_NOT_APPLICABLE`. Việc: BFF resolve (trong `api/admin/**`) cho phép action mới; `AdminReconciliationClient.tsx`
   (khoảng 3533-3556): với giao dịch chuyển thiếu có payment đơn, thêm lựa chọn "Yêu cầu chuyển bù" hiển thị số tiền thiếu; trạng thái
   `awaiting_topup` hiện "Chờ chuyển bù" kèm số tiền; thêm mã lỗi vào chỗ ánh xạ lỗi BFF admin (nếu ánh xạ nằm ngoài phạm vi của bạn thì ghi báo cáo).

## Kiểm (dán output, trong `web/`)
`npm run lint` (0 problem) · `npm run format:check` · `npm run test:unit` · `npm run check:data` · `npx tsc --noEmit -p .`.
