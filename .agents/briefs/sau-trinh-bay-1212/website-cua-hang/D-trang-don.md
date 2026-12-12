# Swarm D: trang chi tiết đơn của người mua (L6, L7, L10)

Đọc `P2-CHUNG.md` và `CHUNG.md` cùng thư mục trước.

## File được sửa

- `web/src/features/account/OrderDetailClientView.tsx`: chỉ phần phiếu vận đơn, phiếu hoàn hàng, dòng thời gian, khoản hoàn tiền. Không đụng phiếu trả hàng (đã sửa ở P1).
- Helper mới và test mới trong `web/src/features/account/`, ví dụ `orderJourneyTimeline.ts` + `.test.mjs`, `refundBankAccountView.ts` + `.test.mjs`.

Component này chỉ dùng cho người mua (`app/(site)/s/[host]/orders/[id]/page.tsx`).

## L6: người mua thấy phiếu vận đơn của người bán

- **Hiện tại.** Thẻ "Vận đơn giao hàng" (`OrderDetailClientView.tsx:1620`) có link "Xem phiếu vận đơn (Ctrl+P để in)". Phiếu này người bán dán lên kiện, người mua không cần. Phiếu hoàn hàng (`:1926`) thì người mua cần, nhưng câu "Ctrl+P để in" vô nghĩa trên điện thoại.
- **Cần.**
  1. Bỏ link phiếu vận đơn chiều đi khỏi trang người mua. Bỏ luôn biến chỉ còn phục vụ link đó.
  2. Phiếu hoàn hàng: thay link bằng nút "In / Lưu PDF" (`Button asChild` + `<a target="_blank" rel="noopener noreferrer">`), mở phiếu ở tab mới. Giữ nguyên địa chỉ phiếu (`buildShippingLabelHref`).
  3. Trên trang không còn chuỗi "Ctrl+P".

## L7: hai dòng thời gian trùng nhau

- **Hiện tại.** Thẻ "Vận đơn giao hàng" có `<Timeline items={shipmentTimelineItems} />` (`:1626`, lấy từ `shipmentEvents`). Thẻ "Nhật ký hành trình" (`:2755`) có `orderTimelineItems` (lấy từ `order.timeline`). Với đơn đã giao, hai thẻ cùng kể một hành trình: "Đã tạo vận đơn, Đang vận chuyển, Giao thành công" và "Đã tạo vận đơn, Đã bàn giao vận chuyển, Đang giao hàng, Giao hàng thành công".
- **Cần.**
  1. Mỗi trang đơn chỉ còn một dòng thời gian: "Nhật ký hành trình". Thẻ "Vận đơn giao hàng" giữ thông tin hãng vận chuyển, mã vận đơn và phần khác, bỏ dòng thời gian.
  2. Không được mất thông tin. Sự kiện của hãng vận chuyển không có mốc tương ứng trong `order.timeline` thì phải đưa vào "Nhật ký hành trình" theo đúng thứ tự thời gian, mới nhất trên cùng như hiện tại. Ví dụ: giao không thành công, đang hoàn về người bán. Đọc `getShipmentStatusInfo` và cách `order.timeline` được dựng (`orderView.ts`) để biết trạng thái nào đã có mốc. Không ghép trùng.
  3. `shipmentEvents` chỉ là sự kiện của vận đơn chiều đi. Vận đơn hoàn hàng (`returnShipment`, phiếu hoàn hàng) là phần riêng: giữ nguyên, không gộp.
  4. Hàm thuần dựng danh sách mốc từ `order.timeline` và `shipmentEvents`, kèm test:
     - đơn giao bình thường: không có mốc trùng, số mốc bằng số mốc của `order.timeline`;
     - đơn có lần giao không thành công: mốc đó có mặt, đúng vị trí thời gian;
     - không có sự kiện vận chuyển: giữ nguyên `order.timeline`.

## L10: form tài khoản nhận hoàn tiền vẫn hiện sau khi đã lưu

- **Hiện tại.** Khoản hoàn chờ tài khoản (`needsBank = canSubmitBuyerRefundBankAccount(rf)`, khoảng `:2062`). Lưu xong, dòng "Tài khoản nhận hoàn: ..." hiện ra nhưng form vẫn mở bên dưới. Người mua không biết đã lưu được chưa.
- **Cần.**
  1. Đã có tài khoản (`rf.bank_code && rf.bank_account_masked`): form đóng. Hiện "Đã nhận thông tin: <tên ngân hàng> <số đã che>" và nút "Sửa".
  2. Backend cho sửa tài khoản tới khi khoản hoàn được chi (`docs/contracts.md:435`: "editable until settled"; khoản hoàn vẫn `pending` sau khi lưu). Bấm "Sửa": mở lại form, điền sẵn ngân hàng và tên chủ tài khoản. Số tài khoản để trống, vì backend chỉ trả số đã che. Có nút "Huỷ" để đóng form.
  3. Lưu thành công: form tự đóng, hiện trạng thái "Đã nhận thông tin". Lưu lỗi: form giữ nguyên và báo lỗi như hiện tại.
  4. Chưa có tài khoản: form mở như hiện tại.
  5. Tên ngân hàng: dùng tên trong `VN_BANK_OPTIONS` nếu có, không thì hiện mã.
  6. Hàm thuần quyết định "hiện form hay hiện trạng thái đã nhận", theo `needsBank`, có tài khoản hay chưa và người mua có bấm "Sửa" hay không. Test đủ 4 ca.

## Kịch bản manager sẽ tự kiểm (390 và 1440 px, site `bach-dang`)

- Đơn COD có khoản hoàn chờ tài khoản: lưu tài khoản → form đóng, thấy "Đã nhận thông tin", bấm "Sửa" mở lại được.
- Đơn chờ gửi trả: có nút "In / Lưu PDF" mở phiếu hoàn hàng. Không có phiếu vận đơn chiều đi, không còn "Ctrl+P".
- Đơn đã giao: chỉ một dòng thời gian.
