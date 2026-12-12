# Swarm C: phiếu trả hàng (L5)

Đọc `CHUNG.md` cùng thư mục trước.

## File được sửa

- `web/src/features/account/OrderDetailClientView.tsx`: **chỉ phần phiếu trả hàng**. Không đụng phiếu vận đơn, dòng thời gian hay form hoàn tiền; các phần đó để đợt sau.
- `web/src/features/account/orderReturnExchangeB09.ts` và test của nó
- Helper mới và test mới trong `web/src/features/account/`, ví dụ `returnRequestSummary.ts` và `returnRequestSummary.test.mjs`

Không sửa `orderMeta.ts` và `AuthForms.tsx`.

## L5: phiếu trả hàng chọn sẵn lý do; bước xác nhận không cho thấy tiền hoàn

- **Hiện tại.**
  - Phiếu trả hàng có 3 bước. Lý do đầu tiên "Sản phẩm lỗi hoặc hư hỏng" được chọn sẵn (danh sách ở `OrderDetailClientView.tsx:252` và `orderReturnExchangeB09.ts:14`).
  - Bước xác nhận không cho thấy số tiền được hoàn, ai trả phí gửi trả, tiền hoàn về đâu. Phải gửi xong mới thấy "Số tiền hoàn dự kiến 473.500₫".
  - Lý do quyết định ai chịu phí. Trong lượt đi trên stack, phí gửi trả 34.000₫ ghi cho người bán.
- **Cần.**
  1. Mở phiếu thì **không có lý do nào được chọn**. Nút "Tiếp" bị khoá, kèm dòng nhắc "Chọn lý do trả hàng" cho tới khi chọn.
  2. Bước xác nhận hiện ba dòng, giá trị tính đúng như hệ thống sẽ dùng:
     - **Số tiền hoàn dự kiến:** dùng đúng công thức hoặc dữ liệu mà phần "Số tiền hoàn dự kiến" sau khi gửi đang dùng. Tìm ra nó và tái dùng, không viết công thức mới.
     - **Phí gửi trả và người chịu:** đọc quy tắc thật ở backend, **chỉ đọc**:
       - `services/order`, tìm `return_fee_bearer` và `return_fee_vnd`;
       - và nơi lý do được gửi lên.
       - Ghi đúng quy tắc theo lý do đã chọn. Nếu người chịu chỉ được quyết khi người bán duyệt thì nói rõ như vậy, không hứa.
     - **Tiền hoàn về đâu:** theo cách thanh toán của đơn. Đọc luồng hoàn tiền ở `services/payment` và các BFF route hoàn tiền của người mua (chỉ đọc). Ví dụ đơn COD: "hoàn vào tài khoản ngân hàng bạn cung cấp sau khi người bán nhận lại hàng". Câu cho đơn VietQR phải đúng với code, không đoán.
  3. Chữ theo glossary và giọng văn đã duyệt (xem `CHUNG.md`).
- **Test.** Hàm thuần dựng tóm tắt bước xác nhận (số tiền, người chịu phí, nơi nhận) theo đơn và lý do:
  - các ca đơn COD và VietQR;
  - lý do lỗi người bán và lý do đổi ý;
  - đơn trả một phần.

  Thêm một test rằng giá trị ban đầu của lý do là rỗng.

## Kịch bản manager sẽ tự kiểm

Trên `bach-dang`, ở 390 và 1440 px: mở yêu cầu trả hàng của một đơn đã giao (COD và VietQR).
- Không có lý do nào được chọn sẵn, nút "Tiếp" bị khoá.
- Chọn lý do → bước xác nhận có đủ ba dòng, số tiền khớp với con số hiện sau khi gửi.
