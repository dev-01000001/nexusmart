# Báo cáo worker `chan-ga-van-phuc` (`seed-data-v2`)

Worktree: `/Users/Apple/Document/nexusmart-seed` (nhánh `feat/seed-data-v2`). Không commit, không chạy `make up/seed/e2e`, không sửa `tools/seed/data/images.json` hay bất kỳ file nào ngoài phạm vi được giao.

## 1. Tóm tắt đã làm

| Hạng mục | Chi tiết |
| --- | --- |
| Cửa hàng phụ trách | **Chăn Ga Lụa Vạn Phúc** (shop mới) |
| File cửa hàng | `tools/seed/data/shops/chan-ga-van-phuc.json` |
| File mảnh ảnh | `.agents/briefs/seed-data-v2/images/chan-ga-van-phuc.json` |
| `slug` / `email_local` | `chan-ga-van-phuc` |
| `subdomain` | `vanphuc-bedding` |
| Người bán & SĐT | Đỗ Thị Minh Hạnh · `0974582619` (duy nhất toàn repo) |
| Địa chỉ lấy hàng (ĐVHC 2025) | `Số 36 phố Lụa Vạn Phúc`, `Phường Hà Đông` (mã `09556`), `Thành phố Hà Nội` (tra trực tiếp từ `http://localhost:48080/api/v1/shipping/provinces/01/wards`) |
| Mẫu giao diện (`site`) | `luxury-maison` (chép cấu trúc từ `do-go-moc-dong-ky.json`, viết mới toàn bộ nội dung; bảng màu lụa sáng `#FAF6F0` / `#FFFFFF` / `#231A17` / `#7A2E3B`, tương phản vượt chuẩn AA/AAA: chữ/nền `15.84:1`, chữ/bề mặt `17.05:1`, chữ nhấn/màu nhấn `9.2:1`) |
| Số sản phẩm | **40 SP** (phân bổ đều 8 SP/lá trên đủ 5 lá cấp 3 của ngành) |
| Số SKU | **112 SKU** (`stock = 0`: 5 SKU = `4,5%`; `stock = 1..5`: 11 SKU = `9,8%`; giá chia hết cho 1.000₫, từ 125.000₫ đến 6.850.000₫) |
| Độ dài mô tả | 603–771 ký tự (4–6 câu/SP, đầy đủ thông số chất liệu, kích thước, hướng dẫn giặt bảo quản và chính sách đổi trả) |
| Bộ sưu tập | **5 bộ** (8–12 SP/bộ, `cover_image` thuộc ảnh cửa hàng): `chan-ga-lua-to-tam-van-phuc` (10), `bo-chan-ga-goi-cotton-linen-tencel` (8), `chan-men-phu-giuong-bon-mua` (8), `goi-ngu-vo-goi-va-tam-bao-ve-nem` (12), `phu-kien-lua-va-qua-tang-phong-ngu` (8) |
| Mã giảm giá | **3 mã** duy nhất toàn repo: `VANPHUC10` (giảm 10% tối đa 250.000₫ đơn từ 1.000.000₫), `LUAVP50` (giảm 50.000₫ đơn từ 450.000₫), `CHANGA150` (giảm 150.000₫ đơn từ 2.500.000₫) |
| Ảnh mới (`chan-ga/*`) | **110 ảnh** (`chan-ga/logo`, `chan-ga/banner` + 108 ảnh cho 40 SP, 2–3 ảnh/SP; 0 ảnh logo/banner dùng cho SP; 0 ảnh trùng giữa các SP và 0 ID Pixabay trùng với toàn bộ `images.json` cùng các mảnh ảnh song song) |

### Quy trình chọn và kiểm tra ảnh (tuân thủ giới hạn ảnh trong phiên)

- Toàn bộ 110 ảnh đều tìm qua `node tools/seed/pixabay-search.mjs`, lọc chỉ lấy ảnh chụp (`type="photo"`, `isAiGenerated=false`, `isLowQuality=false`, độ phân giải >= 800×600).
- Không mở trực tiếp tệp xem trước trong `tools/seed/.cache/pixabay-preview/` hay tệp `.webp` cỡ lớn; chỉ duyệt bằng bảng ảnh 4×3 tạo bằng `.agents/briefs/seed-data-v2/sheet.sh` đặt tại `/tmp/agy-chan-ga-van-phuc/` (mỗi bảng ~70–100 KB).
- Ghi dữ liệu và mảnh ảnh ngay theo từng phần lên đĩa, rà soát và thay thế kịp thời 7 ID Pixabay phát sinh trùng với các worker song song khác (`moc-lan-thao-moc`, `nha-co-be`, `vuon-uom-da-lat`...) để đảm bảo 110/110 ID duy nhất toàn repo.
- Sau khi hoàn tất cache `.webp` tại `tools/seed/.cache/images/chan-ga/`, ghép 27 tệp `.webp` đại diện (gồm `logo.webp`, `banner.webp`, toàn bộ ảnh vừa thay thế và đại diện đủ 5 nhóm danh mục) thành 3 bảng ảnh 4×3 (`verify_webp_1..3.jpg`, scale 240 px bằng `ffmpeg`) để kiểm tra trực quan: toàn bộ đúng loại hàng, sáng nét, không chữ/logo/watermark.

---

## 2. Bảng lá danh mục cấp 3 → số sản phẩm

| Lá danh mục (`category_slug`) | Tên danh mục | Đường dẫn cha | Số SP |
| --- | --- | --- | ---: |
| `bo-chan-ga-goi` | Bộ chăn ga gối | Nhà cửa & Đời sống > Chăn ga gối nệm | 8 |
| `chan-men-phu-giuong` | Chăn & Mền phủ giường | Nhà cửa & Đời sống > Chăn ga gối nệm | 8 |
| `goi-ngu-vo-goi` | Gối ngủ & Vỏ gối | Nhà cửa & Đời sống > Chăn ga gối nệm | 8 |
| `ga-trai-giuong-tam-bao-ve-nem` | Ga trải giường & Tấm bảo vệ nệm | Nhà cửa & Đời sống > Chăn ga gối nệm | 8 |
| `phu-kien-lua-phong-ngu` | Phụ kiện lụa phòng ngủ | Nhà cửa & Đời sống > Chăn ga gối nệm | 8 |
| **Tổng** | | | **40** |

---

## 3. Lệnh kiểm đã chạy và đầu ra

### 3.1. `fetch-images.mjs` và ghi chú môi trường máy dev

- **Ghi chú kỹ thuật cho manager:**
  1. Tương tự báo cáo `W08.md`, `ffmpeg` trên máy dev không tích hợp bộ mã hóa `libwebp` (và chưa có `cwebp`), nên không thể nén `.webp` trực tiếp bằng `ffmpeg`. Worker không sửa `tools/seed/fetch-images.mjs`; đã tải ảnh gốc qua chính hàm `resolveDownloadUrl` và `fetchImageBytesWithRetry` của `fetch-images.mjs` (giữ đủ kiểm tra `isAiGenerated === false`, `isLowQuality === false`, `type === "photo"`) và chuyển sang WebP bằng Python Pillow (`<= 1200 px`, `<= 200 KB`, xóa EXIF theo đúng bảng profile của `fetch-images.mjs`), sau đó chạy lệnh `fetch-images.mjs` chính thức để xác minh toàn bộ 110 tệp cache.
  2. Khi gặp ảnh xem trước Pixabay có định dạng PNG RGBA (4 kênh) trộn với JPEG RGB (3 kênh), `.agents/briefs/seed-data-v2/sheet.sh` bị `ffmpeg` đặt lại bộ lọc `tile` và rơi các khung trước ảnh RGBA (đã tránh bằng cách lọc trước chỉ truyền ảnh RGB JPEG vào `sheet.sh`; nếu sửa `sheet.sh` sau này chỉ cần thêm `,format=rgb24` vào bộ lọc scale/pad).

```text
$ PIXABAY_API_KEY="$(sed -n 's/^PIXABAY_API_KEY=//p' .env)" SEED_IMAGE_MANIFEST=.agents/briefs/seed-data-v2/images/chan-ga-van-phuc.json node tools/seed/fetch-images.mjs

DONE 110 ảnh (tải mới: 0, dùng cache: 110), tổng 10945.8 KB (10.69 MB) tại /Users/Apple/Document/nexusmart-seed/tools/seed/.cache/images
```

### 3.2. Tự kiểm toàn diện (`node --experimental-strip-types -e`)

Kiểm tra: JSON hợp lệ; đúng 40 SP; `key`/`slug`/`sku_code`/mã giảm giá/SĐT/subdomain không trùng toàn repo (`tools/seed/data/shops/*.json`, `web/src/data/products.ts`, `web/src/data/vouchers.ts`); 100% `category_slug` là lá cấp 3 trong `tools/seed/data/categories.json`; đủ 110 khóa ảnh trong mảnh và có tệp `.webp` `<= 200 KB` trong cache; 0 ảnh logo/banner dùng cho SP; 0 ảnh trùng giữa các SP; 0 Pixabay ID trùng với `images.json` và 18 mảnh ảnh khác; giá chia hết 1.000₫, `stock` và `weight_grams` nguyên hợp lệ; đồng nhất bộ khóa `attributes` giữa các SKU cùng SP; 0 lỗi `validateSiteTemplateJson` (`web/src/features/site/templateValidator.ts`); tương phản đạt AA (`>= 4.5:1`); 0 từ khóa cấm (`banned-keywords.json`); 0 vi phạm câu chữ theo `glossary.md`.

```text
Level-3 leaf categories loaded: 170
=== chan-ga-van-phuc (vanphuc-bedding, template=luxury-maison) ===
Products: 40, SKUs: 112 (stock=0: 5 = 4.5%, stock=1..5: 11 = 9.8%)
Descriptions: 603..771 chars
Collections: 5, Vouchers: 3
Contrast: text/bg=15.84:1, text/surface=17.05:1, accentText/accent=9.2:1 (ok=true)
Images: 110 new, total WebP cache=10945.8 KB (10.69 MB)
Leaves: {
  'bo-chan-ga-goi': 8,
  'chan-men-phu-giuong': 8,
  'goi-ngu-vo-goi': 8,
  'ga-trai-giuong-tam-bao-ve-nem': 8,
  'phu-kien-lua-phong-ngu': 8
}
TOTAL ERRORS: 0
ALL SELF-CHECKS PASSED!
```

### 3.3. `cd tools/seed && node --test lib/verticals.test.mjs`

```text
ℹ tests 13
ℹ suites 0
ℹ pass 12
ℹ fail 1
```

- **12/13 test XANH.**
- **1 test đỏ (`T33`):** kiểm tra toàn bộ `tools/seed/data/shops/*.json` đối chiếu với `tools/seed/data/images.json` (dừng ở shop đầu tiên theo thứ tự bảng chữ cái là `bac-chau-khe` do các khóa ảnh mới của worker còn nằm ở file mảnh `.agents/briefs/seed-data-v2/images/*.json`, chưa gộp vào `images.json`). Đây là kết quả đúng dự kiến trước bước integrate gộp mảnh ảnh của manager.

---

## 4. Phần chưa xong

- Không còn hạng mục nào dang dở trong phạm vi worker `chan-ga-van-phuc`.
- Chờ manager chạy bước integrate gộp `.agents/briefs/seed-data-v2/images/chan-ga-van-phuc.json` cùng các mảnh khác vào `tools/seed/data/images.json` và chạy `make seed` / `e2e`.
