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
1b. **Khử ảnh Pixabay trùng.** Manager đếm được 23 id Pixabay mà nhiều khoá cùng dùng. Ví dụ:
   - `4806076`: `giay-do/so-bia-da-1` và `do-da/bia-so-tay-da-1`;
   - `6611595`: `nha-sach/andersen-2` và `da-ngoai/day-den-led-dong`;
   - logo dùng lại làm ảnh SP: `nha-co-be/logo` = `nha-co-be/xep-hinh-mau`, `linh-kien/logo` = `linh-kien/tai-nghe-chup-den`,
     `bep-nho/logo` = `bep-nho/am-thuy-tinh-1`, `giay-do/logo` và `giay-do/banner` cũng vậy.

   Luật: mỗi id Pixabay chỉ được dùng cho **một** khoá.
   - Với mỗi cặp, giữ khoá ở nơi ảnh khớp nhất (logo/banner luôn giữ). Khoá còn lại đổi sang ảnh mới đúng SP: tìm bằng
     `tools/seed/pixabay-search.mjs`, chỉ xem bảng ảnh `.agents/briefs/seed-data-v2/sheet.sh`, không mở preview lớn (giới hạn
     24 MB ảnh mỗi phiên).
   - Giữ nguyên tên khoá, chỉ đổi mục manifest; tạo lại tệp cache `.webp` cho khoá đó.
   - `ffmpeg` Homebrew trên máy này không có encoder `libwebp`, nên `fetch-images.mjs` không tự tạo WebP được. Tạo WebP bằng
     `/usr/bin/python3` (có Pillow 11.3) với cùng luật: cạnh dài ≤ 1200 px, ≤ 200 KB, bỏ EXIF, nền trắng cho ảnh trong suốt.
     Tham khảo `/tmp/agy-bep-nho-tien-ich/fetch_webp_pillow.py`; script đặt ngoài repo.
   - Sau cùng, đếm lại để chứng minh 0 id trùng.
2. **Bỏ khoá ảnh mồ côi.** Khoá trong `images.json` mà không file dữ liệu nào dùng (shop JSON, `products.ts`, `activity.json`):
   liệt kê, rồi xoá khỏi manifest.
3. **`activity.json`.** Sửa 6 mục `moderation_products[*].product.category_slug` đang trỏ vào danh mục cấp 2 sang lá cấp 3
   phù hợp. Xem `tools/seed/data/categories.json` và `.agents/briefs/seed-data-v2/leaves.md`.
4. **`web/scripts/check-data.mjs`.** Bỏ phần đọc mảnh tạm `.agents/briefs/seed-data-v2/images/apparel.json`, vì sau khi
   gộp chỉ còn `images.json`; sửa test tương ứng.
5. **Kiểm cache và dung lượng.**
   - Lệnh: `PIXABAY_API_KEY="$(sed -n 's/^PIXABAY_API_KEY=//p' .env)" node tools/seed/fetch-images.mjs`
   - Phải ra `DONE`, tải mới 0, 0 lỗi, tổng dung lượng dưới 400 MB. Mọi tệp phải có sẵn từ trước, xem 1b về WebP.
6. **Kiểm chéo toàn bộ** bằng một script tạm, không lưu vào repo:
   - **Tên miền:** 24 subdomain đúng bảng mục 1 và 2 hợp đồng, không trùng, hợp `^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$`.
   - **Số lượng:** 20 shop đa ngành, mỗi shop đúng 40 SP; 4 shop thời trang, mỗi shop đúng 25 SP (`web/src/data/products.ts`).
   - **Id Pixabay:** 0 id dùng cho hơn một khoá, xem 1b.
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
