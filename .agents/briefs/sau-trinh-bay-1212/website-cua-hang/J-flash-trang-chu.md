# Swarm J: khối flash trang chủ bỏ mất flash item ngoài 500 sản phẩm đầu (tàu 4, bổ sung)

Đọc `CHUNG.md`, `P2-CHUNG.md` và `I-ngoai-500.md` cùng thư mục trước. Nhánh: `feat/r2-website-cua-hang-t4b`, tách từ `release/r2-t4` @ `a9ef3b3f`. Bản đó đã có `fetchMissingSkuProducts` (`lib/catalog.ts`) và phần flash của `loadShopSiteRenderData` (`lib/server/sites.ts`) từ swarm I.

## Lỗi

`web/src/app/(site)/s/[host]/page.tsx:54-56`:

```ts
const liveFlashSlots = liveFlash.ok
  ? buildFlashSlots(liveFlash.sales, products, nowMs)
  : flashSlots;
```

- `products` là `bundle.products`, tức 500 sản phẩm đầu.
- Khi lời gọi flash live thành công, trang chủ dựng lại slot từ danh sách này. Flash item của sản phẩm ngoài 500 bị bỏ khỏi khối flash trên trang chủ của shop lớn.
- Nhánh `bundle.flashSlots`, đã sửa ở swarm I, chỉ dùng khi lời gọi live lỗi.

Không phải lỗi, **không sửa**: `lib/server/shopSearch.ts:511`, `lib/server/sites.ts:934` và `products/[slug]/page.tsx:135`. Ba chỗ này chỉ dùng slot để gắn nhãn flash cho chính các sản phẩm đang hiện trong danh sách.

## Cách sửa (đã chốt): một đường dựng slot duy nhất

1. **Trong `lib/server/sites.ts`:** tách phần flash hiện có của `loadShopSiteRenderData` (gom `sku_id`, `fetchMissingSkuProducts`, rồi `buildFlashSlots(sales, [...products, ...extra], nowMs)`) thành **một** hàm export, ví dụ:

   ```ts
   buildShopFlashSlots({ sales, products, shopId, mergeCtx, cacheOpts?, gwCats?, nowMs? }): Promise<SiteFlashSaleSlot[]>
   ```

   `loadShopSiteRenderData` gọi hàm này. Hành vi giữ y như hiện tại. Không thêm bản sao logic thứ hai.
2. **Trong `page.tsx` (trang chủ site):** khi `liveFlash.ok`, gọi `buildShopFlashSlots` thay cho `buildFlashSlots(liveFlash.sales, products, nowMs)`.
   - `mergeCtx` tối thiểu: `{ content: PRODUCTS, shopIdByBackend }`. Map `shopIdByBackend` có một cặp `payload.site.shop_id → bundle.shopProfile?.id`, có `shopProfile` thì thêm. `categories` để hàm tự lấy theo cơ chế sẵn có của `fetchMissingSkuProducts`.
   - Nhánh `liveFlash.ok === false` giữ `flashSlots` như cũ.
   - Không đổi `include_upcoming`, không đổi nguồn `loadShopLiveFlashSales`.
3. Không đưa sản phẩm tra thêm vào `products` truyền cho `SiteRenderer` hay lưới trang chủ. Chúng chỉ dùng để dựng slot.

## File được sửa

- `web/src/lib/server/sites.ts` và `sites.test.mjs`
- `web/src/app/(site)/s/[host]/page.tsx`

Cấm sửa: mọi file khác, kể cả `lib/catalog.ts` (chỉ được import), `shopSearch.ts`, `catalog-map.ts`, `SiteRenderer`.

## Test (`sites.test.mjs`)

1. `buildShopFlashSlots`: flash item có sản phẩm không nằm trong `products` xuất hiện trong slot, sản phẩm được tra qua `sku_ids`.
2. Khi mọi flash item đã có trong `products`: không gọi tra thêm, tức 0 lời gọi `/api/v1/products?sku_ids`.
3. Test flash hiện có của `loadShopSiteRenderData` (swarm I) vẫn xanh, không sửa ý kiểm.

Trang chủ là Server Component. Không cần test render, chỉ cần test hàm.

## Lệnh phải xanh (trong `web/`)

- `npx eslint` và `npx prettier --check` trên các file đã sửa
- `npx tsc --noEmit -p .`
- `npm run test:unit`

Không build. Không chạy stack. Không commit.

## Báo cáo

Diff tóm tắt và kết quả từng lệnh.
