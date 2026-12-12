# Swarm `web-flash-sort` — sắp xếp và lọc giá trên site cửa hàng tính cả giá flash sale

Nhánh `fix/flash-price-sort` (từ `main` b84650e2), worktree `/Users/Apple/Document/nexusmart-wt-fix1212`. Đọc `web/CLAUDE.md` trước.

**Được sửa**: `web/src/lib/server/sites.ts`, `web/src/lib/server/shopSearch.ts`, `web/src/app/api/search/route.ts`,
`web/src/app/api/products/route.ts`, `web/src/features/site/SiteProductCard.tsx` (chỉ để dùng chung hàm giá), file helper mới + test
trong `web/src/lib/` hoặc `web/src/features/site/`.
**Cấm sửa**: `services/**`, `proto/**`, `gen/**`, `pkg/**`, `tests/**`, `tools/**`, mọi route group khác. Không commit.

## Hiện trạng (đã thấy trên prod, shop bach-dang, `?sort=price_asc`)
Thứ tự thẻ: "Flash Sale từ 152.000₫" → "189.000₫ (-17%)" → "Flash Sale từ 160.000₫" → "229.000₫". Thẻ thứ 3 rẻ hơn thẻ thứ 2 nhưng đứng sau.
Nguyên nhân: `loadShopCatalogPage` (`web/src/lib/server/sites.ts:760`) với sort giá/lọc giá lấy thứ tự và tập kết quả từ search
(`effective_price_vnd` = giá sau giảm giá cửa hàng, KHÔNG gồm flash sale). Giá flash chỉ được gắn vào thẻ sau đó, khi BFF làm giàu sản phẩm
(`enrichProductsWithLiveFlashSale` + `applyActiveShopDiscountsToProducts`, `sites.ts:~970-985`). `/api/search` (`searchShopProductsWithFallback`,
`shopSearch.ts:188`) cũng vậy nếu có sort/lọc giá.

## Quyết định của manager
Sắp xếp và lọc theo **đúng giá chính đang hiện trên thẻ** (cùng một nguồn với thẻ, nên không bao giờ lệch):
1. Tách một hàm thuần `cardPrimaryPriceVnd(product)` trả về giá chính thẻ đang hiện: giá flash ("từ X") khi thẻ đang ở trạng thái flash;
   giá sau giảm của cửa hàng khi có `shopDiscountPreview`; còn lại `product.price`. `SiteProductCard.tsx` dùng chính hàm này cho số tiền
   chính (hoặc test chứng minh hai bên bằng nhau trên mọi nhánh) — không nhân đôi logic.
2. Khi có sort `price_asc`/`price_desc` hoặc có `min_price`/`max_price` (catalog `/products`, `/api/products`, và `/api/search` trên site):
   lấy **toàn bộ** hit của shop theo các bộ lọc khác (từ khoá, danh mục, đánh giá, còn hàng) nhưng KHÔNG gửi lọc giá/sort giá xuống search,
   tối đa 200 hit (2 trang × 100, `maxPageSize` của search là 100); hydrate + làm giàu flash/giảm giá như hiện tại; lọc `min..max` (bao gồm hai
   đầu) và sắp xếp theo `cardPrimaryPriceVnd`; hoà giá thì giữ thứ tự search; rồi mới phân trang (`page`, `pageSize`, `upToPage`) và
   `total` = số sau lọc.
3. Shop có hơn 200 hit: giữ nguyên hành vi hiện tại (search sắp/lọc), kèm comment `ponytail:` nêu trần 200 và hướng nâng cấp (đưa giá flash
   vào index search qua sự kiện promotion).
4. Không đổi gì khi không có sort/lọc giá. Không thêm request thừa ở đường đó.

## Test (node --test, theo mẫu `web/src/lib/server/catalogSearch.test.mjs`)
- `cardPrimaryPriceVnd`: thẻ flash (152k, gốc 179k) → 152000; thẻ giảm giá cửa hàng → giá sau giảm; thẻ thường → `price`;
  flash đã hết (không còn preview) → giá thường.
- Hàm sắp/lọc/phân trang: 4 sản phẩm như hiện trạng ⇒ asc 152k, 160k, 189k, 229k; desc ngược lại; lọc 150.000–165.000 ⇒ đúng 2 thẻ flash;
  phân trang pageSize 2 trang 2 ⇒ 2 thẻ cuối, `total` 4; hoà giá giữ thứ tự đầu vào.
- Shop > 200 hit ⇒ đi đường cũ (mock fetch).

## Lệnh phải xanh trước khi báo xong (dán phần cuối output)
`cd web && npm run lint && npm run format:check && npm run test:unit && npm run check:data && npx tsc --noEmit`
và `NEXT_DIST_DIR=.next-flashsort npm run build` (xong thì hoàn nguyên `web/tsconfig.json`, `web/next-env.d.ts`, xoá `.next-flashsort`).
Báo rõ phần đã làm, phần chưa xong, và mọi chỗ lệch quyết định trên kèm lý do.
