# Swarm L: bỏ prop `initialShipmentEvents` thừa ở chi tiết đơn của người mua (tàu 5)

Đọc `CHUNG.md` cùng thư mục trước. Nhánh: `feat/r2-website-cua-hang-t5`. Chạy cùng lượt với swarm K. Tập file của hai swarm không giao nhau.

## Hiện trạng

- `web/src/features/account/OrderDetailClientView.tsx:307` khai báo `initialShipmentEvents?: GatewayShipmentEvent[]` trong `OrderDetailClientViewProps`. `OrderDetailInner` không destructure, không dùng prop này.
- `web/src/app/(site)/s/[host]/orders/[id]/page.tsx:76` vẫn truyền `initialShipmentEvents={res.shipmentEvents}`.
- `web/src/features/account/orders.server.ts`:
  - `:130`: field `shipmentEvents` trong kiểu kết quả của `fetchBuyerOrder`;
  - `:172`: kiểu generic `events?: GatewayShipmentEvent[]` của lời gọi shipment;
  - `:198`: dòng gán `shipmentEvents`.
  Ngoài trang trên, không chỗ nào đọc field này.

## Cách sửa

- Xoá prop khỏi `OrderDetailClientViewProps`.
- Xoá dòng truyền prop trong `page.tsx`.
- Xoá field `shipmentEvents` khỏi kết quả `fetchBuyerOrder`, kèm `events` trong kiểu generic của lời gọi `/api/v1/shipping/shipments/${encodedId}` nếu không còn ai dùng.
- Xoá import `GatewayShipmentEvent` nào trở thành thừa.
- Lời gọi gateway giữ nguyên, vì vẫn cần `shipment`.

Không đổi hành vi. Không sửa phía người bán (`SellerOrderDetailClient.tsx`, `app/(seller)/**`): ở đó prop có dùng thật.

## File được sửa

- `web/src/features/account/OrderDetailClientView.tsx`
- `web/src/app/(site)/s/[host]/orders/[id]/page.tsx`
- `web/src/features/account/orders.server.ts`
- Test có sẵn chỉ được sửa khi nó kiểm chính field vừa xoá. Không đổi ý kiểm nào khác.

## Lệnh phải xanh

Dùng chung lệnh của swarm K: eslint, prettier, `tsc --noEmit`, `npm run test:unit`.
