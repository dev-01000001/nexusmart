# APPAREL: thêm SP cho 4 shop thời trang (`web/src/data/products.ts`)

Đọc trước `.agents/briefs/seed-data-v2/contract.md` (bắt buộc). Bạn là worker **APPAREL**; chỉ sửa
`web/src/data/products.ts` và `.agents/briefs/seed-data-v2/images/apparel.json`.

## Việc

- 4 shop `shop-bach-dang`, `shop-sai-gon`, `shop-da-nang`, `shop-ha-noi` (xem `web/src/data/shops.ts`) hiện có 18 SP. Thêm
  SP cho **mỗi shop đủ 25 SP**, đúng chuyên môn từng shop:
  - Bạch Đằng: áo thun cotton, đồ lót modal;
  - Sài Gòn: đồ chạy bộ, street basic;
  - Đà Nẵng: công sở sợi tự nhiên, sợi tre;
  - Hà Nội: dệt kim thu đông, tất.

  Đọc trường `specialty`, `story` và `collections` của từng shop.
- Theo đúng kiểu dữ liệu `Product` đang có trong file: mọi trường bắt buộc, `colors`, `sizes`, SKU theo màu × size, giá,
  tồn, khối lượng. Xem SP cũ làm mẫu.
- `categorySlug` là lá có sẵn của nhánh `thoi-trang` trong `tools/seed/data/categories.json`; nếu worker P1 đã thêm lá mới
  dưới `thoi-trang` thì dùng được. Xem `.agents/briefs/seed-data-v2/leaves.md`.
- **Ảnh SP mới** ghi dạng chuỗi `img:<khoá>` với khoá `apparel/<tên>` ở mọi trường ảnh (`image`, `gallery`, `colors[].image`…).
  Worker CODE đang thêm hỗ trợ `img:` cho seed và `check:data` song song với bạn. SP cũ giữ nguyên `/products/...`.
- Ảnh theo mục 5 hợp đồng:
  - tìm bằng `tools/seed/pixabay-search.mjs`, tự mở xem từng ảnh;
  - ảnh có người mặc thì được;
  - không logo hay thương hiệu;
  - màu ảnh phải khớp màu của biến thể đặt ảnh đó.
- Ghi khoá vào `.agents/briefs/seed-data-v2/images/apparel.json`, rồi tải về:
  `SEED_IMAGE_MANIFEST=.agents/briefs/seed-data-v2/images/apparel.json node tools/seed/fetch-images.mjs`.
- **Không đổi** SP cũ, id, `sku_code` cũ; không sửa `orders.ts`, `vouchers.ts`, `flash-sale.ts`, `shops.ts`.
- SP mới: id, slug, `sku_code` duy nhất toàn repo. Tiền tố SKU theo kiểu hiện có của từng shop.

## Giới hạn ảnh trong phiên (bắt buộc)

Làm đúng mục "Giới hạn ảnh trong phiên" của `.agents/briefs/seed-data-v2/content.md`: chỉ xem bảng ảnh từ `sheet.sh`, và ghi
ngay vào `products.ts` cùng file mảnh sau mỗi SP. Lượt đầu bạn chết vì vượt 24 MB ảnh mà chưa ghi gì.

## Kiểm

```bash
cd web && npx tsc --noEmit -p . && npm run lint && npm run test:unit
cd web && npm run check:data   # có thể đỏ vì img: cho tới khi worker CODE xong; ghi lại lỗi
```

Tự kiểm bằng `node -e` (không lưu): mỗi shop đúng 25 SP; không trùng id, slug, `sku_code`; mọi `img:` có trong file mảnh và
có tệp `.webp` trong cache.

## Báo xong

Ghi `.agents/briefs/seed-data-v2/reports/APPAREL.md` theo mục 7 hợp đồng.
