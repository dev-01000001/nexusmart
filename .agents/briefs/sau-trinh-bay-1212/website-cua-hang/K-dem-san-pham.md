# Swarm K: badge "N sản phẩm · M SKU" của hero catalog đếm sai trên shop lớn (tàu 5, P3)

Đọc `CHUNG.md` và `P2-CHUNG.md` cùng thư mục trước. Nhánh: `feat/r2-website-cua-hang-t5`, tách từ `main` @ `8b11e1a6`.

## Lỗi

`web/src/features/site/MultiSkuDirectory.tsx:50` và `:62-64`:

```tsx
const totalSkus = products.reduce((sum, p) => sum + p.skus.length, 0);
...
{formatInt(products.length)} sản phẩm · {formatInt(totalSkus)} SKU
```

- `products` là danh sách site đã nạp. `fetchShopProductsRaw` (`lib/server/sites.ts`) chỉ nạp tối đa 5 trang × 100, tức 500 sản phẩm.
- Kho Đại Lý có 19.878 sản phẩm (gateway trả `total`), nhưng hero ghi "500 sản phẩm · 1.014 SKU". Cả hai số đều sai.
- Gateway `GET /api/v1/products?shop_id=` có `total`, tức số sản phẩm công khai của shop. Gateway không có tổng SKU của shop.

## Cách sửa (đã chốt)

1. **`lib/server/sites.ts`:**
   - `fetchShopProductsRaw` trả thêm `total` lấy từ phản hồi gateway. Chỉ nhận số nguyên hữu hạn `>= 0`, ngược lại là `null`. Vòng lặp và giới hạn 500 giữ nguyên.
   - `ShopSiteRenderData` thêm `productTotal: number | null`. Gọi gateway lỗi thì là `null`.
   - `loadShopSiteRenderData` trả `productTotal`.
2. **`features/site/siteContext.server.ts`:** thêm `productTotal: number | null` vào `SiteTemplateBundle`. Giá trị đã đi theo `...renderData`.
3. **`app/(site)/s/[host]/page.tsx`:** truyền `productTotal={bundle.productTotal}` cho `SiteRenderer`.
4. **`features/site/SiteRenderer.tsx`:** đây là file của phiên 1, điều phối cho ngoại lệ hẹp. Chỉ được làm hai việc:
   - thêm prop không bắt buộc `productTotal?: number | null` vào `SiteRendererProps`, kèm một dòng JSDoc;
   - chuyển tiếp nó vào lời gọi `renderHeroSection` (khoảng dòng 1642), thêm làm tham số cuối.
   Không đổi dòng nào khác trong file.
5. **`features/site/sections/SiteHeroSection.tsx`:** `renderHeroSection` nhận thêm tham số cuối `productTotal?: number | null` và truyền vào `MultiSkuDirectory`. Không đổi nhánh hero nào khác.
6. **File mới `features/site/catalogCountLabel.ts`:** một hàm thuần.

   ```ts
   export function catalogCountLabel(
     products: readonly { skus: readonly unknown[] }[],
     productTotal: number | null | undefined
   ): string | null
   ```

   - `productTotal` không phải số nguyên hữu hạn `>= 0`: trả `null`.
   - `products.length >= productTotal`, tức đã nạp đủ: trả `` `${formatInt(productTotal)} sản phẩm · ${formatInt(tổng skus.length)} SKU` ``.
   - Còn lại, tức nạp thiếu: trả `` `${formatInt(productTotal)} sản phẩm` ``, không có số SKU.
   - Dùng `formatInt` có sẵn ở `@/lib/format` (định dạng vi-VN). Không tự viết lại hàm định dạng số.
7. **`features/site/MultiSkuDirectory.tsx`:** thêm prop `productTotal?: number | null`. Bỏ `totalSkus`. Badge chỉ render khi `catalogCountLabel(products, productTotal)` khác `null`. Không đổi phần nào khác của component.

Không sửa trang xem trước của người bán (`app/(seller)/**`, `features/seller/**`). Ở đó không truyền `productTotal`, nên badge ẩn. Đây là hành vi đã chốt.

## File được sửa

- `web/src/lib/server/sites.ts`
- `web/src/features/site/siteContext.server.ts`
- `web/src/app/(site)/s/[host]/page.tsx`
- `web/src/features/site/SiteRenderer.tsx`: chỉ đúng hai việc ở mục 4
- `web/src/features/site/sections/SiteHeroSection.tsx`
- `web/src/features/site/MultiSkuDirectory.tsx`
- `web/src/features/site/catalogCountLabel.ts` và `catalogCountLabel.test.mjs` (đều mới)
- Test có sẵn trong `web/src/lib/server/` chỉ được sửa khi `tsc` hay test hỏng vì kiểu trả về mới. Không đổi ý kiểm.

Cấm sửa mọi file khác, kể cả `lib/catalog.ts`, `lib/site/types.ts`, `components/**` và `app/(seller)/**`.

## Test

`catalogCountLabel.test.mjs` theo mẫu của một test cùng thư mục, ví dụ `siteMetrics.test.mjs` hay `cardPricing.test.mjs`. Đủ 3 ca:

1. Có total, nạp thiếu: 2 sản phẩm (3 SKU) với `productTotal = 19878` cho `"19.878 sản phẩm"`, không có chữ "SKU".
2. Nạp đủ: 3 sản phẩm (tổng 5 SKU) với `productTotal = 3` cho `"3 sản phẩm · 5 SKU"`.
3. Không có total: `null`, `undefined`, `-1`, `NaN` và `1.5` đều cho `null`.

Thêm cho `loadShopSiteRenderData`: `sitesShopDiscountS18.test.mjs` đã có harness gọi hàm này. Thêm một test, file mới trong `web/src/lib/server/` hoặc thêm vào file đó:
- gateway trả `total: 19878` thì `productTotal === 19878`;
- gateway không trả `total` thì `productTotal === null`.

## Lệnh phải xanh (trong `web/`)

- `npx eslint` và `npx prettier --check` trên các file đã sửa
- `npx tsc --noEmit -p .`
- `npm run test:unit`

Không build. Không chạy stack. Không commit.

## Báo cáo

Diff tóm tắt và kết quả từng lệnh.
