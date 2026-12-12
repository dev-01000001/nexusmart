# Swarm B: trang thanh toán (L2)

Đọc `CHUNG.md` cùng thư mục trước.

## File được sửa

- `web/src/app/(site)/s/[host]/checkout/CheckoutClient.tsx`
- Helper mới và test mới trong `web/src/features/checkout/`, ví dụ `checkoutCartDrift.ts` và `checkoutCartDrift.test.mjs`

`web/src/context/StoreContext.tsx` chỉ được đọc; muốn sửa thì báo. Không đổi `features/commerce/checkoutPayload.ts`.

## L2: dòng hàng hiển thị và đơn được đặt có thể khác nhau

- **Hiện tại.**
  - Các dòng hàng ở trang thanh toán vẽ từ state giỏ phía client, nạp lúc mở trang (`CheckoutClient.tsx` ~1500, `resolveDisplayedLinePricing`).
  - Xem trước mã giảm giá (`/api/vouchers/preview`, ~719) và lệnh đặt hàng (`from_cart: true`, ~1144) dùng **giỏ trên server**.
  - Khi giỏ trên server đổi (tab khác, thiết bị khác), tổng tiền nhảy còn các dòng vẫn như cũ. Bấm "Đặt hàng" sẽ đặt cả món người mua không thấy.
  - Thấy trên stack audit: "Tạm tính" nhảy 736.000₫ → 915.000₫ trong khi dòng vẫn ×1.
- **Cần.**
  1. Ngay trước khi gửi đặt hàng, tải lại giỏ server (dùng hàm làm mới giỏ sẵn có trong StoreContext hoặc `GET /api/cart`). So các dòng **đang chọn** (sku_id, quantity, flash_sale_item_id) với các dòng đang hiển thị.
  2. Khác nhau:
     - cập nhật các dòng hiển thị theo giỏ mới;
     - tính lại xem trước;
     - hiện cảnh báo ngay trên nút "Đặt hàng": "Giỏ hàng vừa thay đổi. Bạn kiểm tra lại sản phẩm rồi bấm Đặt hàng lần nữa.";
     - **không gửi đơn**. Lần bấm sau, nếu khớp, thì gửi.
  3. Kết quả xem trước trả về cho thấy giỏ đã đổi (tổng khác với tổng tính từ các dòng đang hiển thị) → cũng làm mới các dòng như bước 2, để tổng và dòng luôn khớp.
  4. Giữ nguyên:
     - cách "Mua ngay" chỉ chọn một SKU;
     - luồng flash sale (chỉ gửi item flash);
     - luồng VietQR, COD và mã giảm giá.
- **Test.**
  - Hàm thuần `diffCheckoutLines(displayed, server)`: các ca thêm món, bớt món, đổi số lượng, đổi flash_sale_item_id, khớp hoàn toàn, thứ tự khác nhưng cùng nội dung (phải coi là khớp).
  - Nếu tách được hàm "có cho gửi đơn không" thì test luôn.

## Kịch bản manager sẽ tự kiểm

Trên `bach-dang`, 390 và 1440 px:
1. Mở `/checkout` ở tab A. Ở tab B thêm một món vào giỏ. Quay lại tab A bấm "Đặt hàng" → thấy cảnh báo và danh sách mới, chưa có đơn.
2. Bấm lần nữa → đặt đúng các món đang thấy.
3. Mua ngay, flash sale, COD và VietQR vẫn chạy như cũ.
