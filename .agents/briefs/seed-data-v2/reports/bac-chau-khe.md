# Báo cáo worker nội dung `bac-chau-khe` (`seed-data-v2`)

Worktree: `/Users/Apple/Document/nexusmart-seed` (nhánh `feat/seed-data-v2`). Không commit, không chạy `make up/seed/e2e`, không sửa `tools/seed/data/images.json` hay bất kỳ tệp nào ngoài phạm vi được giao.

## 1. Tóm tắt đã làm

| Hạng mục | Chi tiết |
| --- | --- |
| Cửa hàng | **Trang Sức Bạc Châu Khê** (`slug = email_local = "bac-chau-khe"`) |
| Tên miền phụ (`subdomain`) | `chaukhe-silver` |
| Tệp cửa hàng | `tools/seed/data/shops/bac-chau-khe.json` |
| Tệp mảnh ảnh | `.agents/briefs/seed-data-v2/images/bac-chau-khe.json` |
| Người bán & địa chỉ lấy hàng | `Nguyễn Thị Minh Châu` · SĐT `0379482615` · `Thành phố Hải Phòng` / `Xã Đường An` (mã `10972`, tra từ `http://localhost:48080/api/v1/shipping/provinces/31/wards`) · `Số 28 đường Làng Nghề, thôn Châu Khê` |
| Mẫu giao diện (`template_key`) | `luxury-maison` (chép cấu trúc schema v2 từ `do-go-moc-dong-ky.json`, viết mới toàn bộ nội dung và bảng màu ánh bạc trên nền tối) |
| Độ tương phản màu (WCAG AA) | `bg/text = 16,76:1`, `surface/text = 14,86:1`, `accent/accentText = 12,19:1` (vượt chuẩn AA `>= 4,5:1`) |
| Sản phẩm | **40 SP** mới (mô tả 672–804 ký tự, 4–7 câu, đầy đủ thông số, cách dùng, bảo quản, đổi trả) |
| SKU | **115 SKU** (`BCK-*`): hết hàng `stock = 0`: **6** (`5,2%`); tồn thấp `1–5`: **13** (`11,3%`) |
| Bộ sưu tập | **5 bộ sưu tập** (8–10 SP/bộ, `cover_image` dùng ảnh của cửa hàng) |
| Mã giảm giá (`vouchers`) | **3 mã** (`CHAUKHE10`, `BAC925CK50`, `QUATANGCK120`) |
| Ảnh mới (`bac/*`) | **117 ảnh** (`bac/logo`, `bac/banner` + 115 ảnh sản phẩm, 2–3 ảnh/SP, 0 trùng Pixabay ID giữa các SP hay với logo/banner) |

### Quy trình kiểm ảnh và tuân thủ giới hạn phiên

- Toàn bộ ảnh mới được tìm bằng `node tools/seed/pixabay-search.mjs`, lọc các ảnh xem trước RGB JPEG và ghép thành bảng lưới 4×3 qua `.agents/briefs/seed-data-v2/sheet.sh` đặt tại `/tmp/agy-bac-chau-khe/` trước khi xem chọn; tuyệt đối không mở trực tiếp tệp lớn trong `pixabay-preview/` hay `.webp`.
- Ghi tăng dần vào `tools/seed/data/shops/bac-chau-khe.json` và `.agents/briefs/seed-data-v2/images/bac-chau-khe.json` theo từng nhóm ngay khi chọn ảnh xong.
- Loại bỏ toàn bộ ảnh có thương hiệu/logo, chữ viết, watermark hoặc lấy chân dung người làm chủ thể.
- Sau khi tải và nén WebP vào `tools/seed/.cache/images/bac/`, đã ghép 2 bảng kiểm cuối bằng `ffmpeg` (24 tệp `.webp` đại diện `logo`, `banner`, nhẫn, dây chuyền, vòng cổ, lắc tay, vòng kiềng, khuyên tai, hạt charm, trâm cài và hộp đựng) ở kích thước ô 240 px và mở xem xác nhận ảnh đúng loại hàng, đúng chiều xoay, sáng nét, không lỗi nén.

---

## 2. Bảng lá danh mục cấp 3 → số sản phẩm

Phủ đủ toàn bộ 5 lá cấp 3 của ngành trang sức bạc trong `.agents/briefs/seed-data-v2/leaves.md`:

| Lá danh mục (`category_slug`) | Tên danh mục | Số SP |
| --- | --- | ---: |
| `nhan-bac` | Nhẫn bạc | 10 |
| `day-chuyen-mat-bac` | Dây chuyền & Mặt dây bạc | 10 |
| `lac-tay-lac-chan-bac` | Lắc tay, vòng tay & Lắc chân bạc | 8 |
| `khuyen-tai-bac` | Khuyên tai bạc | 7 |
| `charm-phu-kien-trang-suc` | Hạt charm & Chăm sóc trang sức | 5 |
| **Tổng** | | **40** |

---

## 3. Lệnh kiểm đã chạy và đầu ra

### 3.1. Tải cache WebP và xác minh bằng `fetch-images.mjs`

**Lưu ý môi trường máy dev:** `/opt/homebrew/bin/ffmpeg` trên máy không biên dịch kèm encoder `libwebp` (`ffmpeg -encoders | grep -i webp` rỗng và chưa có `cwebp`). Không sửa `tools/seed/fetch-images.mjs`; đã tải đủ 117 ảnh gốc qua đúng hàm `resolveDownloadUrl` + `fetchImageBytesWithRetry` của `fetch-images.mjs` (kiểm đủ `isAiGenerated === false`, `isLowQuality === false`, `type === "photo"`), xoay chuẩn EXIF (`ImageOps.exif_transpose`), xóa toàn bộ metadata và nén WebP bằng Python Pillow theo đúng bảng profile (`<= 1200 px`, `<= 200 KB`) vào `tools/seed/.cache/images/bac/`, sau đó chạy lại lệnh `fetch-images.mjs` chuẩn để xác minh:

```text
$ PIXABAY_API_KEY="$(sed -n 's/^PIXABAY_API_KEY=//p' .env)" SEED_IMAGE_MANIFEST=.agents/briefs/seed-data-v2/images/bac-chau-khe.json node tools/seed/fetch-images.mjs

DONE 117 ảnh (tải mới: 0, dùng cache: 117), tổng 9059.2 KB (8.85 MB) tại /Users/Apple/Document/nexusmart-seed/tools/seed/.cache/images
```

### 3.2. Tự kiểm toàn diện (`node --experimental-strip-types -e`)

Kiểm tra: JSON hợp lệ; đúng 40 SP; `key`, `sku_code`, `voucher.code`, `phone`, `subdomain` duy nhất so với toàn bộ 19 tệp cửa hàng còn lại trong `tools/seed/data/shops/` và `web/src/data/products.ts`, `web/src/data/vouchers.ts`; 0 trùng khóa ảnh giữa các mảnh worker trong `.agents/briefs/seed-data-v2/images/`; 100% `category_slug` là lá cấp 3 trong `categories.json`; đủ 117 khóa ảnh trong mảnh manifest và tệp `.webp` hợp lệ (`RIFF/WEBP`, `<= 200 KB`) trong cache; 0 SP dùng ảnh logo/banner hoặc chung ảnh/Pixabay ID; giá chia hết 1.000; `stock`/`weight_grams` nguyên hợp lệ; bộ khóa `attributes` đồng nhất trong từng SP; 0 từ khóa cấm (`banned-keywords.json`); chính tả và thuật ngữ đúng `glossary.md`; `validateSiteTemplateJson` (`web/src/features/site/templateValidator.ts`) đạt 0 lỗi; độ tương phản màu đạt AA/AAA.

```text
=== bac-chau-khe (chaukhe-silver, template=luxury-maison) ===
Products: 40, SKUs: 115 (stock=0: 6 [5.2%], stock 1..5: 13 [11.3%])
Descriptions: 672..804 chars
Collections: 5, Vouchers: 3
Images: 117 keys (117 new in manifest), WebP cache total: 9059.2 KB (8.85 MB)
Contrast: bg/text=16.76:1, surface/text=14.86:1, accent/accentText=12.19:1
Leaves: {
  'nhan-bac': 10,
  'day-chuyen-mat-bac': 10,
  'lac-tay-lac-chan-bac': 8,
  'khuyen-tai-bac': 7,
  'charm-phu-kien-trang-suc': 5
}
TOTAL ERRORS: 0
ALL SELF-CHECKS PASSED!
Image key collisions across all worker shards: 0 []
```

### 3.3. `cd tools/seed && node --test lib/verticals.test.mjs`

```text
ℹ tests 13
ℹ suites 0
ℹ pass 12
ℹ fail 1
✖ T33: empty imageDir in dev profile uses unique fallback PNGs, skips 0 shops, and is idempotent; prod profile aborts with 0 API calls; real cache uses 0 fallbacks
```

- **12/13 test XANH.**
- **1 test đỏ (`T33`):** chỉ báo 117 khóa ảnh `bac/*` của `bac-chau-khe` chưa có trong `tools/seed/data/images.json` (đúng dự kiến vì worker chỉ ghi mảnh ảnh vào `.agents/briefs/seed-data-v2/images/bac-chau-khe.json`, không sửa `images.json`; `T33` sẽ xanh sau khi manager gộp các mảnh ảnh vào `images.json`).

---

## 4. Phần chưa xong

- Toàn bộ phạm vi của worker `bac-chau-khe` đã hoàn tất.
- Chờ bước integrate của manager gộp `.agents/briefs/seed-data-v2/images/bac-chau-khe.json` vào `tools/seed/data/images.json` và chạy kiểm thử tích hợp/seed.
