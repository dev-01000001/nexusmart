# Swarm I: sản phẩm ngoài phần catalog site tải sẵn (tàu 4)

Đọc `CHUNG.md` và `P2-CHUNG.md` cùng thư mục trước. Nhánh: `feat/r2-website-cua-hang-t4`, tách từ `release/r2-t3` @ `1b676400`. Phiên điều phối đã duyệt phạm vi, và cho ngoại lệ sở hữu với `lib/server/sites.ts` và `lib/catalog.ts`.

## Lỗi (manager đã đo trên stack audit)

Shop lớn như Kho Đại Lý có khoảng 18.900 sản phẩm. Web chỉ tải sẵn một phần catalog:
- `bundle.products` lấy 5 trang × 100 sản phẩm (`lib/server/sites.ts:318-336`);
- `loadCatalogLookups()` lấy 10 trang × 100 sản phẩm toàn hệ thống (`lib/catalog.ts`).

Sản phẩm nằm ngoài phần đó gây hai lỗi thật:

1. **Dòng đơn mất ảnh và link sản phẩm.** `features/account/orderView.ts` `mapLine` (khoảng dòng 456-493) không tìm thấy sản phẩm, nên `image` rỗng (UI hiện ảnh áo thun) và `productSlug` rỗng. Payload dòng đơn của gateway không có ảnh. Nhãn vẫn đúng vì lấy từ `sku_name`.
   Lỗi xuất hiện ở:
   - trang server: `features/account/orders.server.ts` `fetchBuyerOrders` và `fetchBuyerOrder`, dùng cho `orders/page.tsx`, `orders/[id]/page.tsx`, `account/page.tsx`;
   - 5 route BFF dùng `loadCatalogLookups()`, chạy lại sau mỗi thao tác của người mua:
     - `app/api/orders/route.ts`
     - `app/api/orders/[id]/route.ts`
     - `app/api/orders/[id]/cancel/route.ts`
     - `app/api/orders/[id]/confirm-received/route.ts`
     - `app/api/orders/[id]/return/route.ts`
2. **Flash item bị mất khỏi `flashSlots`.** Ở `lib/server/sites.ts` `loadShopSiteRenderData` (khoảng dòng 425-437), `buildFlashSlots(shopLiveSales, products, …)` chỉ đối chiếu với `bundle.products`. Flash item ngoài 500 sản phẩm đầu bị bỏ.

Không sửa giỏ và checkout. Phần đó chỉ ảnh hưởng hiển thị, manager sẽ ghi vào báo cáo.

## Nguồn dữ liệu (đã kiểm)

Dùng `GET /api/v1/products?shop_id=<shop>&sku_ids=<id1,id2,…>&page_size=100`, `auth: "none"`. Bộ lọc này có thật:
- gateway: `services/gateway/internal/router/handlers_product.go:622` và `:704`;
- product: `services/product/internal/server/server.go:1635` và `queries/product.sql:471`.

Giới hạn:
- tối đa 200 `sku_ids` mỗi lần, `page_size` tối đa 100;
- SKU `INACTIVE` không được trả trên lời gọi public;
- chia lô **100 SKU** mỗi lần gọi.

## Cách sửa (đã chốt)

**Bổ sung vào dữ liệu đang có, không viết lại.** Không nâng giới hạn 500 hay 1.000. Không đổi `mapLine`, `buildCatalogLookups`, `buildFlashSlots`.

1. **`lib/catalog.ts`: thêm một hàm tra theo SKU dùng chung.**
   - Nhận danh sách `sku_ids` và `shopId`. Khử trùng, chia lô 100, gọi các lô song song bằng `Promise.allSettled`.
   - Lô nào lỗi thì bỏ qua, coi như không có thêm dữ liệu; không ném lỗi. SKU không có trong phản hồi cũng không phải lỗi.
   - Chỉ giữ sản phẩm có `p.shop_id === shopId`.
   - Cache ngắn như các danh sách public khác trong file. Đây là ảnh, slug, tên, không phải tồn kho.
2. **Map sang `Product` bằng `mergeProducts`** với bối cảnh map đúng chỗ gọi:
   - Phía site: dùng `mergeCtx` sẵn có trong `loadShopSiteRenderData`.
   - Phía đơn: cần danh mục và `shopIdByBackend`. Không được kích hoạt tải 1.000 sản phẩm (`loadCoreInternal` hay `loadCatalogLookups`) **chỉ** để lấy bối cảnh ở trang server. Route BFF thì vốn đã gọi `loadCatalogLookups()`, dùng lại được.
3. **Thêm một hàm cho đơn, đặt trong `lib/catalog.ts`.** Đầu vào: danh sách sản phẩm nền, các đơn `GwOrder[]`, `shopId`. Hàm:
   - gom `sku_id` của mọi dòng đơn **chưa có** trong danh sách nền;
   - tra theo SKU như mục 1;
   - trả danh sách sản phẩm nền cộng sản phẩm tìm thêm, và `attributes` của SKU tìm thêm, để gộp vào `skuAttributesById`.
   Ba chỗ gọi:
   - **`orders.server.ts`:** `fetchBuyerOrders` và `fetchBuyerOrder` gọi hàm này sau khi có đơn thô và trước khi `buildCatalogLookups`. Nền là `siteProducts`, hoặc catalog global khi không có `siteProducts`.
   - **5 route BFF:** thay `loadCatalogLookups()` bằng hàm mới với `[raw]` hoặc các đơn của trang. Mỗi route chỉ đổi đúng chỗ đó.
   - **Không sửa** `fetchOrderExchangeProducts` của tàu 3: hàm đó cần tồn kho sống, để riêng.
4. **Flash trong `loadShopSiteRenderData`.**
   - Gom `sku_id` của các flash item thuộc `shopLiveSales` mà sản phẩm chưa có trong `products`. Tra theo SKU với cùng `cacheOpts` của bundle.
   - `mergeProducts` với `mergeCtx`, rồi truyền `[...products, ...extras]` **chỉ vào** `buildFlashSlots`.
   - **Không** đưa phần tra thêm vào `bundle.products` hay `markFlashProducts(products, …)`, để chúng không lọt vào lưới trang chủ hay danh mục.

## File được sửa

- `web/src/lib/catalog.ts` và test của nó
- `web/src/lib/server/sites.ts`, chỉ phần flash trong `loadShopSiteRenderData`, cùng test liên quan
- `web/src/features/account/orders.server.ts`
- 5 file `web/src/app/api/orders/**/route.ts` ở trên, cùng test của chúng nếu có
- File test mới cạnh các file trên, theo mẫu test hiện có (`setupRouteTestLoader`, cách giả `gw` hay `fetch` mà các test `lib/catalog.test.mjs` và `lib/server/*.test.mjs` đang dùng)

Cấm sửa:
- `features/site/siteContext.server.ts`, `components/{app,ui}`, `orderView.ts`, `cartEnrich.ts`;
- giỏ, checkout;
- phần exchange của tàu 3;
- mọi file ngoài danh sách được sửa ở trên.

## Test (phải fail trên code cũ nếu chạy được)

1. Một đơn có SKU ngoài top 1.000 / ngoài `siteProducts`: sau khi bổ sung, dòng đơn có `image` và `productSlug`.
2. Một flash item có sản phẩm ngoài top 500 xuất hiện trong slot của nó, và **không** có trong `bundle.products`.
3. Một `sku_id` không có trong phản hồi gateway: không lỗi, dòng đơn đó giữ fallback như cũ.
4. Lô hơn 100 SKU, ví dụ 150: chia đúng 2 lời gọi, mỗi lời gọi tối đa 100 id, và mỗi lời gọi có `shop_id`.
5. Sản phẩm shop khác trong phản hồi bị loại.
6. Ít nhất một route BFF (`/api/orders/[id]`) map dòng đơn bằng dữ liệu đã bổ sung.

## Lệnh phải xanh (trong `web/`)

- `npx eslint` và `npx prettier --check` trên các file đã sửa
- `npx tsc --noEmit -p .`
- `npm run test:unit`

Không build. Không chạy stack, `make`, e2e. Không commit.

## Báo cáo

- Diff tóm tắt.
- Kết quả từng lệnh.
- Những test fail trên code cũ.
- Số lời gọi gateway mới thêm cho mỗi lần tải trang đơn, trang danh sách đơn và trang chủ site.
