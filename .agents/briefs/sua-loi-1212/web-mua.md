# Swarm `web-mua` — L1 ("Mua ngay" thanh toán cả giỏ), L5 (lọc giá lệch giá hiển thị)

Đọc trước `.agents/briefs/sua-loi-1212/common.md`.

**Được sửa**: `web/src/features/site/**`, `web/src/features/search/**`, `web/src/features/commerce/**`, `web/src/context/StoreContext.tsx`,
`web/src/lib/server/sites.ts`, file helper MỚI trong `web/src/lib/server/`, `web/src/app/api/search/**`, `web/src/app/api/products/**`,
`web/src/app/(site)/s/[host]/products/**`.
**Cấm sửa**: `web/src/features/account/**`, `web/src/app/(seller)/**`, `web/src/features/seller/**`, `services/**`, mọi thứ ngoài `web/`.

## 1. L1 — "Mua ngay (189.000₫)" đưa cả giỏ hàng vào trang thanh toán
Hiện trạng (đã thấy trên trình duyệt): giỏ đang có "Combo 3 Quần lót Boxer"; mở "Áo thun … Xám đá", bấm "Mua ngay (189.000₫)" ⇒ trang thanh
toán có 2 sản phẩm. Nguyên nhân: `web/src/features/site/SitePdpView.tsx:609-649` (`handleCartAction("buy")`) chỉ `addToCart` rồi
`router.push("/checkout")`. Trang thanh toán lấy các dòng đang **được chọn** trong giỏ (`app/(site)/s/[host]/checkout/CheckoutClient.tsx:365-368`
lọc `isCartItemSelected`), và order service cũng đọc dòng được chọn trong giỏ ở phía server (`services/order/internal/service/checkout.go:1429`),
nên không thể gửi riêng một SKU qua body. Các helper `buyNowSkuId`/`resolvePostCheckoutCartAction({isBuyNow})`/`computeBuyNowSlicePricing` trong
`features/checkout/helpers.ts` không còn ai gọi — KHÔNG hồi sinh chế độ đó.

Cần (quyết định của manager): ở nhánh `mode === "buy"`, sau khi `addToCart` thành công, đặt lựa chọn giỏ còn **đúng SKU vừa mua** (bỏ chọn mọi
dòng khác của cửa hàng này, chọn SKU này) bằng `setCartSelection` sẵn có trong `StoreContext` / `PATCH /api/cart/selection`, rồi mới
`router.push("/checkout")`. Đọc ngữ nghĩa `sku_ids` rỗng ở `services/cart/internal/store/redis_store.go:310-345` trước khi chọn cách gọi (một hay
hai lần gọi). Gọi chọn thất bại ⇒ hiện thông báo lỗi tiếng Việt, KHÔNG chuyển trang. Các dòng khác vẫn nằm trong giỏ (chỉ bỏ chọn). Áp cho cả
nút "Mua ngay" ở thanh dính trên điện thoại (`:1861`, cùng handler). Tách phần tính danh sách SKU cần bỏ chọn/chọn thành hàm thuần để test.
Test: `node --test` cho hàm thuần (giỏ có 2 dòng khác + SKU mua ⇒ đúng danh sách; giỏ chỉ có SKU mua ⇒ không bỏ chọn gì; SKU mua đã có trong giỏ).
Ghi vào báo cáo: số lượng khi SKU đã có sẵn trong giỏ (cộng dồn hay không) — chỉ báo, không đổi.

## 2. L5 — Lọc giá 150.000–185.000₫ loại mất "Áo thun … Xám đá" dù thẻ ghi "từ 166.320₫"
Hiện trạng: trang `/products` của site cửa hàng gọi `loadShopCatalogPage` (`web/src/lib/server/sites.ts:754-…`) ⇒ gateway `GET /api/v1/products`
⇒ `Product.ListProducts`, lọc theo **giá gốc SKU** (189.000₫). Giá trên thẻ là giá sau chương trình giảm giá của cửa hàng
(189.000 × 0,88 = 166.320₫, tính ở `features/site/homeDiscovery.ts`). Search service đã lọc/sắp theo giá hiệu lực
(`services/search/internal/store/store.go:322-323`, `meili/filter.go:112-115`, cập nhật từ sự kiện giảm giá cửa hàng), và
`web/src/app/api/search/route.ts` đã có đường search ⇒ lấy thông tin sản phẩm, kèm nhánh dự phòng `fallbackToShopProducts`. `SearchProductsRequest`
hỗ trợ `shop_id`, `category_slug`, `min/max_price_vnd`, `min_rating_x100`, `sort_by` (`price_asc`, `price_desc`, …), `page`, `page_size`.

Cần (quyết định của manager): khi truy vấn danh mục có lọc giá (`minPrice`/`maxPrice` > 0) HOẶC sắp theo giá (`price_asc`/`price_desc`), lấy danh
sách qua search service (dùng chung logic với `app/api/search/route.ts`; tách thành helper trong `web/src/lib/server/` để hai nơi cùng dùng, không
chép code) và trả về đúng kiểu `ShopCatalogPage` hiện có (items, total, phân trang, `categoryCounts`). Search lỗi ⇒ dự phòng về đường
`/api/v1/products` như hiện nay (không để trang trắng). Truy vấn không lọc/sắp theo giá giữ NGUYÊN đường cũ. `shop_id` luôn khoá theo Host.
Không đổi cách hiển thị giá. Test: `node --test` cho hàm quyết định đường đi (lọc giá/sắp theo giá ⇒ search; còn lại ⇒ products) và cho phần ánh xạ
kết quả search sang `ShopCatalogPage` (giữ `total`, `page`).
Nghiệm thu của manager (trình duyệt thật, sau khi dựng bản chụp): `bach-dang` `/products` lọc 150.000–185.000₫ có "Xám đá".

## Lệnh kiểm phải xanh trước khi báo xong (chạy trong `web/`, dán phần cuối output)
`npx eslint <file đã sửa>`, `npx prettier --check <file đã sửa>`, `node --test <file test đã thêm/sửa>`, rồi MỘT lần cuối:
`npx tsc --noEmit -p .` (quá 2 phút thì ghi rõ). Không chạy `npm run build`.
