# Swarm N: khối flash trang chủ bỏ item có sản phẩm ngoài 500 sản phẩm đã nạp (tàu 7, P2)

Đọc `CHUNG.md`, `P2-CHUNG.md` và `J-flash-trang-chu.md` cùng thư mục trước. Nhánh: `feat/r2-website-cua-hang-t7`, tách từ `release/r2-t6` @ `f3ffa54d`.

## Lỗi

- Swarm J đã làm cho `buildShopFlashSlots` (`web/src/lib/server/sites.ts`) tra thêm các sản phẩm flash ngoài 500 sản phẩm đầu, nhờ đó slot có đủ item. Nhưng hàm chỉ trả về slot, còn các sản phẩm tra thêm thì bị bỏ.
- Khối flash trang chủ chọn item bằng `selectHomeLiveFlashSale(liveFlashSlots, effectiveProducts, …)` (`web/src/features/site/SiteRenderer.tsx:1376`).
- Hàm đó (`web/src/features/site/homeDiscovery.ts:672-702`) bỏ mọi item mà sản phẩm không có trong `products`: `if (!product || …) continue;` ở `:692`.
- Hệ quả: trên shop lớn như Kho Đại Lý, một khung đang diễn ra mà mọi sản phẩm đều ngoài 500 thì trang chủ không có khối flash. `/flash-sale` vẫn đúng. Đã kiểm trên audit 13/12.

## Cách sửa (đã chốt)

1. **`lib/server/sites.ts`, `buildShopFlashSlots`:** trả `{ slots: SiteFlashSaleSlot[]; extraProducts: Product[] }`.
   - `extraProducts` là các sản phẩm đã tra thêm qua `sku_ids`, lấy luôn từ cache 15 giây sẵn có. Không tra thêm thì là `[]`.
   - Logic tra và cache giữ nguyên.
   - `loadShopSiteRenderData` dùng `.slots`. Hành vi không đổi, bundle không thêm field.
2. **`features/site/homeDiscovery.ts`, `selectHomeLiveFlashSale`:** thêm tham số cuối không bắt buộc `extraProducts: readonly Product[] = []`.
   - Khi dựng map tra sản phẩm, chỉ thêm sản phẩm từ `extraProducts` nếu `id` của nó, và `backendId` nếu có, **chưa** có trong map. `products` luôn thắng, nên không ra hai thẻ cho một sản phẩm và bản đã áp giảm giá shop của `products` được giữ.
   - `extraProducts` rỗng thì kết quả y như cũ.
   - Điều kiện `products.length === 0` ở đầu hàm phải xét cả `extraProducts`. Chỉ trả `null` sớm khi cả hai đều rỗng.
3. **`features/site/SiteRenderer.tsx`:** file của phiên 1. Điều phối cho ngoại lệ hẹp, chỉ được:
   - thêm prop không bắt buộc `flashProducts?: Product[]` vào `SiteRendererProps`, kèm 1 dòng JSDoc, và destructure nó;
   - truyền `flashProducts` làm tham số cuối của lời gọi `selectHomeLiveFlashSale` ở `:1376`.
   Không đổi dòng nào khác. Bản xem trước của trình sửa và các trang khác không truyền prop này, nên hành vi giữ nguyên.
4. **`app/(site)/s/[host]/page.tsx`:**
   - khi `liveFlash.ok`, lấy `{ slots, extraProducts }` từ `buildShopFlashSlots`;
   - còn lại dùng `flashSlots` của bundle với `extraProducts = []`;
   - truyền `liveFlashSlots={slots}` và `flashProducts={extraProducts}` cho `SiteRenderer`;
   - không đưa `extraProducts` vào `products`.

Ngoài phạm vi: nhánh dự phòng khi gọi flash live lỗi (`bundle.flashSlots`) vẫn không có sản phẩm tra thêm. Chấp nhận, không sửa.

## File được sửa

- `web/src/lib/server/sites.ts` và `sites.test.mjs`
- `web/src/features/site/homeDiscovery.ts` và `homeDiscovery.test.mjs`
- `web/src/app/(site)/s/[host]/page.tsx`
- `web/src/features/site/SiteRenderer.tsx`: chỉ đúng hai việc ở mục 3

Cấm sửa mọi file khác, kể cả `lib/catalog.ts` (chỉ được import) và `components/**`.

## Test

1. `homeDiscovery.test.mjs`:
   - slot đang diễn ra có item mà sản phẩm chỉ nằm trong `extraProducts`: kết quả có thẻ của sản phẩm đó;
   - cùng dữ liệu nhưng không truyền `extraProducts`: kết quả `null`, như cũ;
   - một sản phẩm có trong cả `products` (giá đã giảm) và `extraProducts`: chỉ một thẻ, lấy bản trong `products`.
2. `sites.test.mjs`:
   - test J có sẵn: đổi theo dạng trả về mới (`.slots`) và kiểm thêm `extraProducts` chứa sản phẩm ngoài 500;
   - ca "0 lời gọi sku_ids" kiểm `extraProducts` là `[]`;
   - không đổi ý kiểm nào khác.

## Lệnh phải xanh (trong `web/`)

- `npx eslint` và `npx prettier --check` trên các file đã sửa
- `npx tsc --noEmit -p .`
- `npm run test:unit`

Không build. Không chạy stack. Không commit.

## Báo cáo

Diff tóm tắt và kết quả từng lệnh.
