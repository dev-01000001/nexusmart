# Swarm E: ba lỗi trên website cửa hàng do phiên 4 chuyển sang (W1, W2, W3)

Đọc `common.md` cùng thư mục trước. Luật ở đó vẫn áp dụng, trừ phạm vi file: brief này **mở** cho đúng các file trong mục "Được sửa" dưới đây, kể cả những file nằm trong `web/src/features/site/**` và `web/src/lib/server/**`. Ngoài các file đó, mọi thứ trong hai thư mục này vẫn cấm.

Cả ba lỗi manager đã tái hiện trên trình duyệt thật (stack audit, bản build của worktree này).

## W1. Mục menu "Flash Sale" hiện cả khi cửa hàng không có đợt nào

**Tái hiện:** shop `da-nang` không có khung Flash Sale nào, kể cả khung sắp diễn ra. Đầu trang (máy tính), menu điện thoại, chân trang và hộp tìm kiếm vẫn có liên kết "Flash Sale". Bấm vào thì trang `/flash-sale` báo "… chưa mở khung Flash Sale".

**Cách sửa (đã chốt):**

1. **File mới `web/src/features/site/siteFlashNav.server.ts`:** export `loadShopHasFlashSale(shopId: string): Promise<boolean>`, bọc bằng `cache` của React.
   - Gọi `gw("/api/v1/flash-sales", { auth: "none", query: { include_upcoming: true }, revalidate: 30 })`.
     Kiểm `gw` trong `web/src/lib/server/gateway.ts` có nhận `revalidate` không. Có thể xem cách dùng ở `siteContext.server.ts`, nhưng **chỉ đọc file đó, không sửa**.
   - Trả `filterShopLiveFlashSales(res.flash_sales, shopId).length > 0`. Hàm này lấy từ `web/src/lib/server/shopSearch.ts`, chỉ import.
   - Lỗi gateway thì trả `true`. Lý do: giữ nguyên menu như hiện nay, không ẩn nhầm khi gateway chập chờn.
   - Không dùng `product.isFlashSale`.
2. **`web/src/features/site/siteNav.ts`:** thêm hàm thuần `withoutFlashSaleLinks<T extends { href: string; external?: boolean }>(items: readonly T[]): T[]`.
   - Bỏ mục **nội bộ** (`external` không bật) có đường dẫn đúng bằng `/flash-sale`. So sánh sau khi bỏ `?query` và `#hash`, và bỏ dấu `/` cuối.
   - Liên kết ngoài thì giữ nguyên.
3. **`web/src/app/(site)/s/[host]/layout.tsx`:** gọi `loadShopHasFlashSale(ctx.payload.site.shop_id)` rồi truyền `hasFlashSale` vào `SiteShell`.
4. **`SiteShell` (`web/src/features/site/SiteShell.tsx`):**
   - Thêm prop tùy chọn `hasFlashSale?: boolean`, mặc định `true`. Bản xem trước của người bán (`SitePreviewContent.tsx`) không truyền prop này nên chạy như cũ. Không sửa file đó.
   - Khi `hasFlashSale === false`, lọc bằng `withoutFlashSaleLinks` ở cả bốn nơi:
     - menu đầu trang: cả menu riêng của shop và 4 mục mặc định. Chú ý `SiteNav` tự dùng danh sách mặc định khi `items` rỗng, nên khi lọc phải truyền danh sách mặc định **đã lọc**;
     - menu điện thoại `shell/SiteMobileDrawer.tsx`: danh sách mặc định của file này cũng phải lọc;
     - chân trang: `FOOTER_LINKS` và các cột liên kết riêng của shop;
     - liên kết nhanh "Flash Sale" trong `shell/SiteSearchModal.tsx` (khoảng :92).
5. **Không đổi:**
   - trang `/flash-sale` vẫn mở được bằng URL;
   - khối Flash Sale trên trang chủ giữ nguyên logic hiện có.

**Giới hạn đã chấp nhận:** nếu mọi sản phẩm trong đợt đều đã ẩn hoặc xóa, menu vẫn hiện trong khi trang báo rỗng. Ghi một dòng `ponytail:` ở `loadShopHasFlashSale` nêu rõ giới hạn này.

**Test:**
- `web/src/features/site/siteNav.test.mjs` (file mới) test `withoutFlashSaleLinks` với các trường hợp:
  - bỏ `/flash-sale`, `/flash-sale/`, `/flash-sale?x=1` và `/flash-sale#a`;
  - giữ `/flash-sale-x` và `/products`;
  - giữ liên kết ngoài `https://x.vn/flash-sale`.
- Nếu làm được trong 2 phút theo mẫu mock gateway của `web/src/lib/server/sitesShopDiscountS18.test.mjs`, thêm test cho `loadShopHasFlashSale` ở ba ca:
  - không có đợt nào → `false`;
  - có đợt của shop khác nhưng không có đợt của shop này → `false`;
  - gateway lỗi → `true`.

## W2. Khối danh mục hiện giá gốc dù sản phẩm đang được giảm giá shop

**Tái hiện:**
- Shop `bach-dang` (shop_id `ae7eecec-b19a-434b-9ed5-f1fef697fcfa`) có chương trình giảm giá shop đang chạy.
- Trên trang chủ, sản phẩm "Áo thun Cotton Compact 220gsm Xám đá" hiện "-12% / từ 166.320₫ / 189.000₫" ở khối `featured_products` và khối gợi ý. Nhưng ở khối `collection` (kiểu `split`), sản phẩm đó chỉ hiện "189.000₫".

**Nguyên nhân gốc:**
- `loadPublicCollectionProductsBySlug` (`web/src/lib/server/collections.ts:291`) nạp sản phẩm của khối danh mục riêng, rồi map thẳng, không áp chương trình giảm giá shop.
- Danh sách sản phẩm chung lại áp giảm giá ở `lib/server/sites.ts`, qua `applyActiveShopDiscountsToProducts` (khoảng :380 và :440).
- `SiteProductCard` và `cardPrimaryPriceVnd` không có lỗi. Đừng sửa hai chỗ đó.

**Cách sửa:**
- Trong `collections.ts`, trong cùng `Promise.all`, gọi thêm `gw("/api/v1/shop-discounts/active", { auth: "none", query: { shop_id } })` với `shop_id` đúng như `sites.ts` đang gọi.
- Áp `applyActiveShopDiscountsToProducts(mapped, discounts, cleanShopId)`. Hàm này lấy từ `web/src/features/site/homeDiscovery.ts`, chỉ import.
- Gọi giảm giá thất bại thì giữ giá gốc, không làm hỏng khối.
- Kiểm cả `loadPublicCollectionPage` (cùng file, khoảng :383, phục vụ trang `/collections/[slug]`):
  - nếu cũng thiếu giảm giá thì sửa cùng cách;
  - đưa phần gọi và áp giảm giá vào **một** hàm nội bộ dùng chung cho cả hai, không chép code hai lần.

**Test:** file mới `web/src/lib/server/collectionsShopDiscount.test.mjs`, theo mẫu mock gateway của `sitesShopDiscountS18.test.mjs`:
- Cho một collection có một sản phẩm với SKU đang có giảm giá shop: kết quả phải mang giá giảm. Kiểm bằng `cardPrimaryPriceVnd` từ `web/src/features/site/cardPricing.ts`.
- Cho gateway giảm giá lỗi: vẫn trả sản phẩm với giá gốc.
- Ghi rõ test đầu fail trên code cũ.

## W3. Ở 390 px, thẻ chữ của banner đầu trang kiểu `atelier` che gần hết ảnh

**Tái hiện:**
- Shop `bach-dang`, khối hero có `data-section-variant="atelier"`.
- Ở 390 px, khung cao 460 px. Thẻ chữ (tiêu đề, mô tả, nút) phủ gần hết ảnh, chỉ còn một dải ảnh trên cùng.

**Nguyên nhân:** `web/src/features/site/sections/SiteHeroSection.tsx`, nhánh `mode === "atelier"` (khoảng :340–395):
- `<figure>` đặt `absolute inset-0` ở mọi khổ;
- thẻ chữ đè lên ảnh trong khung `min-h-115`.

**Cách sửa (đã chốt):**
- Dưới `md`: ảnh là một khối bình thường, tỉ lệ `aspect-[4/3]`. Thẻ chữ nằm **dưới** ảnh, không đè, giữ nền, bo góc và đổ bóng như hiện có.
- Từ `md` trở lên: giữ y nguyên bố cục đè hiện nay, gồm `md:absolute md:inset-0` và các `md:min-h-*` cũ.
- Chỉ dùng lớp Tailwind có sẵn trong thang của hợp đồng UI. Không `text-[..]`, `rounded-[..]` hay hex.
- Không đổi các biến thể hero khác.

**Test:** đây là lỗi bố cục CSS, node test không dựng được TSX. Không bắt buộc unit test. Manager sẽ kiểm trên trình duyệt ở 390, 768 và 1440 px. Ghi trong báo cáo đúng các lớp đã đổi.

## Được sửa

- `web/src/features/site/siteFlashNav.server.ts` (mới)
- `web/src/features/site/siteNav.ts`, `web/src/features/site/siteNav.test.mjs` (mới)
- `web/src/features/site/SiteShell.tsx`
- `web/src/features/site/shell/SiteMobileDrawer.tsx`
- `web/src/features/site/shell/SiteSearchModal.tsx`
- `web/src/app/(site)/s/[host]/layout.tsx`
- `web/src/lib/server/collections.ts`, `web/src/lib/server/collectionsShopDiscount.test.mjs` (mới)
- `web/src/features/site/sections/SiteHeroSection.tsx` (chỉ nhánh `atelier`)

## Cấm sửa, kể cả khi thấy tiện

- `web/src/lib/server/sites.ts`, `web/src/lib/server/sitePages.ts`, `web/src/features/site/siteContext.server.ts`: phiên 6 đang sửa.
- `web/src/lib/catalog-map.ts`: hotfix của phiên 4.
- `web/src/lib/server/shopSearch.ts`, `web/src/features/site/homeDiscovery.ts`, `web/src/features/site/cardPricing.ts`, `web/src/features/site/SiteRenderer.tsx`, `web/src/features/site/SiteChrome.tsx`: chỉ đọc hoặc import.
- Mọi file của swarm A: `web/src/features/seller/**`.

## Lệnh kiểm

Theo `common.md`, chạy trên đúng các file trên. Lần cuối chạy `npx tsc --noEmit -p .`. Swarm A chạy song song và sửa `web/src/features/seller/site/*`: lỗi tsc hoặc eslint ở đó thì ghi lại, không sửa.
