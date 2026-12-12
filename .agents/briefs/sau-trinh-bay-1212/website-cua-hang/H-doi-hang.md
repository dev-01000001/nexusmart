# Swarm H: hộp đổi hàng báo hết phân loại ở shop lớn (tàu 3)

Đọc `CHUNG.md` và `P2-CHUNG.md` cùng thư mục trước. Nhánh: `feat/r2-website-cua-hang-t3`, tách từ `release/r2-t2` @ `3ec51fce`. Phiên 6 báo lỗi qua phiên điều phối.

## Lỗi

Shop Kho Đại Lý có khoảng 18.900 sản phẩm. Người mua mở "Yêu cầu đổi hàng" ở chi tiết đơn và chọn "Đổi hàng". Hộp báo "Sản phẩm hiện không còn phân loại thay thế còn hàng…", trong khi một phân loại khác của chính sản phẩm đó vẫn còn 12. Hệ quả: người mua ở shop nhiều sản phẩm không đổi hàng được.

**Gốc:**
- `web/src/app/(site)/s/[host]/orders/[id]/page.tsx:64` gọi `buildExchangeSkuOptionsForOrder(res.order, bundle.products, skuAttributesById)`.
- `bundle.products` chỉ là phần catalog site tải sẵn. Sản phẩm đã mua thường không có trong đó, nên danh sách đổi rỗng.
- `skuAttributesById` (`loadShopSkuAttributesMap`) cũng chỉ phủ 500 sản phẩm đầu.

## Cách sửa (đã chốt)

Bỏ hẳn việc tìm trong `bundle.products` cho phần đổi hàng. Không giữ bundle làm nguồn chính rồi thêm nguồn dự phòng.

1. **Nguồn dữ liệu.**
   - Với mỗi `product_id` khác nhau trong các dòng đơn, gọi `gw("/api/v1/products/{id}", { auth: "none" })`, không đặt `revalidate`, vì tồn kho phải là số hiện tại.
   - `order.items[].productId` đã là `product_id` UUID backend (`features/account/orderView.ts:482`).
   - Làm như `fetchById` trong `loadPublicSiteProduct` (`lib/server/sites.ts`), nhưng không gọi chính hàm đó. Hàm đó tải thêm review, tỉnh, flash, không cần ở đây.
   - Đặt hàm tải trong `web/src/features/account/orders.server.ts`. File này đã import `gw`.
2. **Không làm hỏng trang đơn.**
   - Lời gọi sản phẩm nằm trong `try` của `page.tsx`, mà `catch` ở đó đổi `GatewayError` kiểu `not_found` thành `notFound()`.
   - Vì vậy mỗi lời gọi phải tự bắt lỗi (dùng `Promise.allSettled`, hoặc catch riêng từng lời gọi) và trả về "không có" cho sản phẩm đó.
   - Sản phẩm đã xoá hay bị ẩn chỉ làm danh sách đổi thiếu sản phẩm đó, không bao giờ làm trang đơn thành 404 hay lỗi.
3. **Lọc tường minh**, vì trước đây bundle lọc ngầm:
   - `product.shop_id === shopId` của site;
   - trạng thái sản phẩm còn bán: `APPROVED` hoặc `OUT_OF_STOCK`, giống `lib/catalog-map.ts:875`;
   - `sku.is_active !== false`;
   - `available_stock > 0`. Dùng `available_stock`, không dùng `stock`, vì `available_stock` đã trừ phần giữ chỗ.
4. **Builder.** Sửa `buildExchangeSkuOptionsForOrder` trong `features/account/orderReturnExchangeB09.ts`:
   - Nhận sản phẩm dạng gateway (`GwProduct` / `GwSku` ở `lib/catalog-map.ts`, hoặc một kiểu tối thiểu tương đương) thay cho `Product[]` của site.
   - Nhãn phân loại lấy từ `sku.attributes` qua `formatVariantLabel`, fallback `sku.name` / `sku_code`. Bỏ phần suy màu từ `product.colors` và tham số `skuAttributesById`.
   - Mẫu tham khảo: `buildAdminExchangeSkuOptions` (`features/admin/AdminReturnsHelpers.ts`). Chỉ đọc, không import chéo sang admin.
   - Kiểu đầu ra `ExchangeSkuOption` giữ nguyên từng trường. Giá lấy `price_vnd`, tồn lấy `available_stock`.
   - Giữ quy tắc nhãn có tiền tố tên sản phẩm khi đơn có nhiều sản phẩm, đánh dấu "(Phân loại đang mua)", và SKU đang mua xếp cuối.
   - `OrderDetailClientView.tsx` không phải đổi.
5. **`page.tsx`.** Tải sản phẩm của đơn, song song được thì song song, rồi truyền vào builder. Không còn dùng `bundle.products` cho đổi hàng. `skuAttributesById` vẫn truyền cho `fetchBuyerOrder` như cũ.

## File được sửa

- `web/src/app/(site)/s/[host]/orders/[id]/page.tsx`
- `web/src/features/account/orderReturnExchangeB09.ts` và `orderReturnExchangeB09.test.mjs`
- `web/src/features/account/orders.server.ts`

Cấm sửa:
- `web/src/lib/server/**` và `features/site/siteContext.server.ts` (phiên 6);
- `components/{app,ui}` (phiên 3);
- `OrderDetailClientView.tsx`;
- mọi file ngoài danh sách được sửa ở trên.

## Test (`orderReturnExchangeB09.test.mjs`)

1. **Ca lỗi đã báo:** đơn có sản phẩm không nằm trong bundle nào, builder nhận sản phẩm gateway của nó và trả đủ các phân loại còn hàng. Test phải fail trên code cũ. Nếu chữ ký hàm đổi khiến không chạy được trên code cũ, ghi rõ điều đó trong báo cáo.
2. SKU `is_active: false` bị loại.
3. SKU `available_stock: 0` bị loại.
4. Sản phẩm của shop khác bị loại. Lọc này có thể nằm trong builder hoặc trong hàm tải; nằm ở đâu thì test ở đó, nếu hàm tải nhận được hàm fetch giả qua tham số.
5. SKU đang mua xếp cuối, nhãn có "(Phân loại đang mua)".
6. Sửa test cũ cho hợp chữ ký mới, không xoá ý kiểm của nó.

Ngoài ra thêm 1 test cho hàm tải, với hàm fetch giả truyền qua tham số: sản phẩm thứ hai ném lỗi `not_found` thì hàm vẫn trả sản phẩm thứ nhất, không ném lỗi.

## Lệnh phải xanh (trong `web/`)

- `npx eslint` và `npx prettier --check` trên các file đã sửa.
- `npx tsc --noEmit -p .`
- `npm run test:unit`

Không build. Không chạy stack, `make`, e2e. Không commit.

## Báo cáo

- Diff tóm tắt.
- Kết quả từng lệnh.
- Test ca 1 trên code cũ: fail hay không chạy được.
- Các chỗ khác cùng gốc "catalog site chỉ có một phần" mà bạn thấy. Ví dụ: ảnh hay nhãn dòng đơn khi sản phẩm không có trong `siteProducts`, hoặc `loadShopSkuAttributesMap` dừng ở 500 sản phẩm. Ghi `file:dòng`, không sửa.
