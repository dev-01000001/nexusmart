# INTEGRATE: gộp dữ liệu v2 và kiểm toàn bộ

Đọc trước `.agents/briefs/seed-data-v2/contract.md` và mọi báo cáo trong `.agents/briefs/seed-data-v2/reports/`. Các worker
nội dung (W01–W10, APPAREL) đã xong. Bạn là worker **INTEGRATE**. Được sửa:
- `tools/seed/data/images.json`
- `tools/seed/data/activity.json`
- `tools/seed/data/shops/*.json`, chỉ để sửa lỗi kiểm tra chéo dưới đây
- `web/src/data/products.ts`, cùng điều kiện
- `web/scripts/check-data.mjs`, chỉ phần đọc mảnh tạm, xem bước 4
- `.agents/briefs/seed-data-v2/reports/INTEGRATE.md`

## Việc

1. **Gộp ảnh.**
   - Gộp mọi mảnh `.agents/briefs/seed-data-v2/images/*.json` vào `tools/seed/data/images.json`.
   - Sắp khoá theo thứ tự chữ, giữ nguyên mục cũ.
   - Khoá trùng giữa hai mảnh mà khác `id`: dừng và báo.
2. **Bỏ khoá ảnh mồ côi.** Khoá trong `images.json` mà không file dữ liệu nào dùng (shop JSON, `products.ts`, `activity.json`):
   liệt kê, rồi xoá khỏi manifest.
3. **`activity.json`.** Sửa 6 mục `moderation_products[*].product.category_slug` đang trỏ vào danh mục cấp 2 sang lá cấp 3
   phù hợp. Xem `tools/seed/data/categories.json` và `.agents/briefs/seed-data-v2/leaves.md`.
4. **`web/scripts/check-data.mjs`.** Bỏ phần đọc mảnh tạm `.agents/briefs/seed-data-v2/images/apparel.json`, vì sau khi
   gộp chỉ còn `images.json`; sửa test tương ứng.
5. **Tải ảnh và kiểm dung lượng.**
   - Lệnh: `PIXABAY_API_KEY="$(sed -n 's/^PIXABAY_API_KEY=//p' .env)" node tools/seed/fetch-images.mjs`
   - Phải ra `DONE`, 0 lỗi, tổng dung lượng dưới 400 MB.
6. **Kiểm chéo toàn bộ** bằng một script tạm, không lưu vào repo:
   - **Tên miền:** 24 subdomain đúng bảng mục 1 và 2 hợp đồng, không trùng, hợp `^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$`.
   - **Số lượng:** 20 shop đa ngành, mỗi shop đúng 40 SP; 4 shop thời trang, mỗi shop đúng 25 SP.
   - **Không trùng toàn repo:** `key`/`slug` SP, `sku_code`, mã voucher, `phone` người bán, `email_local`.
   - **Danh mục:** mọi `category_slug` là lá cấp 3.
   - **Ảnh:** mọi khoá ảnh có trong `images.json` và có tệp cache; không SP nào dùng ảnh logo hay banner; không hai SP dùng
     chung ảnh.
   - **SKU:** giá chia hết 1.000; stock và weight là số nguyên; trong mỗi SP, mọi SKU có cùng bộ khoá `attributes`.
   - **Chữ:** không chứa từ trong `banned-keywords.json`; không thương hiệu thật hay phổ biến (dò tên hãng lớn: Apple,
     Samsung, Nike, Adidas, Gucci, Xiaomi, Anker, Sony, Logitech, Royal Canin, Whiskas, Pedigree, Yamaha, Fender, Taylor,
     Pandora, Uniqlo, Zara, Hermès, Louis Vuitton, Highlands, Trung Nguyên, Vinamilk, The North Face…).
   - **Giữ khoá cũ:** so với `git show main:<file>`, mọi `key`, `slug`, `sku_code`, mã voucher, slug bộ sưu tập, `email_local`
     cũ vẫn còn.

   Lỗi gì thì sửa tại chỗ, chỉ sửa tối thiểu, và ghi vào báo cáo.
7. **Chạy và giữ xanh:**
   ```bash
   cd tools/seed && node --test seed.test.mjs fetch-images.test.mjs pixabay-search.test.mjs lib/*.test.mjs
   cd web && npm run lint && npm run format:check && npm run test:unit && npm run check:data
   ```

Không chạy `make up/seed/e2e` (manager chạy). Không commit.

## Báo xong

Ghi `.agents/briefs/seed-data-v2/reports/INTEGRATE.md`. Có:
- bảng 24 shop: subdomain, số SP, số SKU, số ảnh, template;
- tổng số SP, SKU, ảnh; dung lượng cache;
- đầu ra script kiểm chéo và các lệnh test;
- danh sách chỗ đã sửa.
