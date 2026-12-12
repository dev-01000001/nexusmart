# Shopify: xem tận mắt (12/12/2026)

- **Nguồn.**
  - Store dùng thử của chủ dự án trong Chrome. Chỉ mở và bấm xem, không bấm Lưu hay Xuất bản. Admin để tiếng Việt, theme Horizon.
  - Mã nguồn công khai `Shopify/horizon`, nhánh `main`, đọc qua `gh api`. Chỉ đọc để học, không chép code hay chữ.
- **Ảnh.** `.runs/website-cua-hang/shots/shopify-tanmat-*.png`.
- **Chưa xem được.** Store chưa có sản phẩm. Thêm sản phẩm thì phải Lưu, nên không xem được trang sản phẩm thật. Store chưa bật nhận đơn, nên bản xem trước trang thanh toán báo "Cửa hàng này chưa được thiết lập để nhận đơn hàng". Ba thứ chưa thấy tận mắt: thanh mua dính đáy, ngăn giỏ có hàng và màn thanh toán. Những thứ này chỉ đối chiếu qua mã nguồn bên dưới.

## Cài đặt trang thanh toán (Cài đặt › Trang thanh toán) [shopify-tanmat-01-checkout-settings]

- **"Phương thức liên hệ của khách hàng"** có hai lựa chọn: "Số điện thoại hoặc email" hoặc "Email". Store mới chọn sẵn "Email". Muốn gửi SMS thì cần cài app SMS.
- **"Yêu cầu khách hàng đăng nhập tài khoản trước khi thanh toán"** là một ô tích, store mới **không tích**. Như vậy Shopify mặc định cho khách mua không cần đăng nhập. Điều này khớp báo cáo agy.
- **"Thông tin khách hàng"**:

| Trường | Mặc định |
|---|---|
| Họ và tên | "Yêu cầu Họ và Tên" |
| Tên công ty | "Không bao gồm" |
| Dòng địa chỉ 2 | "Không bắt buộc" |
| Số điện thoại của địa chỉ giao hàng | "Không bắt buộc" |

- Mục "Giới hạn thêm vào giỏ hàng" được gắn nhãn "Được đề xuất" và đang bật. Mô tả của nó là tránh lộ số tồn kho.

## Cấu trúc trang thanh toán (trình biên tập checkout) [shopify-tanmat-04-checkout-editor-structure]

Thanh bên của trình biên tập cho thấy thanh toán là **một trang**, chia khối như sau:

| Phần | Khối bên trong |
|---|---|
| Đầu trang | Logo, Liên kết giỏ hàng |
| Chính | Thông tin liên hệ (Email hoặc số điện thoại), Thanh toán (Tuỳ chọn thanh toán), Địa chỉ thanh toán, Thao tác (Thanh toán ngay) |
| Tóm tắt đơn hàng | Giỏ hàng (các mặt hàng), Tổng |
| Chân trang | Chính sách |

Store chưa cài vận chuyển, nên trong cây không có khối giao hàng.

## Giỏ hàng trong theme Horizon

- **Cài đặt chủ đề › Cart** [shopify-tanmat-03-cart-settings]:

| Cài đặt | Mặc định |
|---|---|
| Type | **Drawer** (lựa chọn còn lại là Page) |
| "Add to cart" auto-opens drawer | **tắt** |
| Allow discounts in cart | **bật** |
| Allow note to seller | tắt |
| Show Shop Pay payment options | bật |
| Accelerated checkout buttons | bật |

- **Giỏ trống** [shopify-tanmat-02-cart-empty]:
  - tiêu đề "Giỏ hàng của bạn đang trống";
  - dòng "Bạn đã có tài khoản? Đăng nhập để thanh toán nhanh hơn.";
  - nút "Tiếp tục mua sắm";
  - bên dưới là khối gợi ý "You may also like".

## Mã nguồn `Shopify/horizon` (đọc để kiểm chéo)

- **Thanh mua dính đáy.**
  - `sections/product-information.liquid` có setting `enable_sticky_add_to_cart`, `"default": true`.
  - Thanh gồm ảnh, tên sản phẩm, phân loại đang chọn, giá và nút thêm giỏ.
  - Điều này xác nhận báo cáo agy và trang tài liệu không chính thức (Mintlify) ghi trong `shopify.md`.
- **Phân loại hết hàng.** `snippets/strikethrough-variant.liquid` vẽ đường gạch chéo lên lựa chọn có `available = false`.
- **Câu báo phí ở giỏ** (`locales/en.default.json`): "…Discounts and shipping calculated at checkout." Shopify không tính phí ship trong giỏ. Họ chỉ báo rằng phí sẽ tính ở bước thanh toán.
- **Thư mục `sections/`** có sẵn `cart-drawer-section`, `main-cart`, `predictive-search`, `predictive-search-empty`, `product-recommendations`, `quick-order-list` và `section-rendering-quick-add` (thêm nhanh từ thẻ sản phẩm).

## Kết luận dùng cho `de-xuat.md`

- **Thanh toán một trang và cho mua không cần đăng nhập là mặc định của Shopify.** NexusMart theo đặc tả UC-B05/B06 bắt đăng nhập, nên chỉ học cách **giữ món đang mua** khi đi đăng nhập, không học cách bỏ đăng nhập.
- **Giỏ dạng ngăn kéo có ô mã giảm giá là mặc định của Horizon.** NexusMart đã có ngăn xác nhận và ô mã ở trang giỏ.
- **Shopify cũng không cho thấy phí ship trước bước thanh toán.** Ở điểm này NexusMart có ước tính phí ship ngay trên trang sản phẩm, tức là đang làm hơn Shopify.
