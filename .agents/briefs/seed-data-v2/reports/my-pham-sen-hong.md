# Báo cáo worker `my-pham-sen-hong` (`seed-data-v2`)

Worktree: `/Users/Apple/Document/nexusmart-seed` (nhánh `feat/seed-data-v2`). Không commit, không chạy `make up/seed/e2e`, không sửa `tools/seed/data/images.json` hay bất kỳ tệp nào ngoài phạm vi được giao.

## 1. Tóm tắt đã làm

| Hạng mục | Giá trị |
| --- | --- |
| Tệp dữ liệu cửa hàng | `tools/seed/data/shops/my-pham-sen-hong.json` |
| Tệp mảnh ảnh | `.agents/briefs/seed-data-v2/images/my-pham-sen-hong.json` |
| Tên cửa hàng / `slug` / `subdomain` | Mỹ Phẩm Sen Hồng / `my-pham-sen-hong` / `senhong-beauty` |
| Người bán / `email_local` / SĐT | Trần Ngọc Minh Châu / `my-pham-sen-hong` / `0907624815` (duy nhất toàn repo) |
| Địa chỉ lấy hàng (ĐVHC 2025) | `Số 124 đường Hai Bà Trưng`, `Phường Tân Định` (mã `26737`), `Thành phố Hồ Chí Minh` (mã `79`) — tra trực tiếp từ `http://localhost:48080/api/v1/shipping/provinces/79/wards` |
| Mẫu giao diện (`template_key`) | `luxury-maison` (chép cấu trúc từ `do-go-moc-dong-ky.json`, viết lại toàn bộ nội dung và bảng màu riêng) |
| Độ tương phản màu sắc | Chữ/nền `#24181C` trên `#FBF7F6` = **16,15:1**; chữ/bề mặt `#FFFFFF` = **17,18:1**; chữ nhấn `#FFFFFF` trên `#8C2D4A` = **8,11:1** (vượt chuẩn AA `>= 4,5:1`) |
| Tổng số sản phẩm | **40 sản phẩm** (trải đều 10 lá cấp 3 của ngành trang điểm, chống nắng và chăm sóc da; tách biệt hoàn toàn với thảo mộc cơ thể của `moc-lan-thao-moc`) |
| Tổng số SKU | **90 SKU** (`MSH-*`; hết hàng `stock = 0`: **5 SKU = 5,6%**; tồn thấp `1–5`: **10 SKU = 11,1%**) |
| Độ dài mô tả | **604–711 ký tự** (4–6 câu/SP, đủ thông số có đơn vị, cách dùng, bảo quản, lưu ý; không khẳng định chữa bệnh, không thương hiệu thật, không từ khóa cấm) |
| Bộ sưu tập | **5 bộ sưu tập** (8–12 SP/bộ, phủ đủ cả 40 SP, `cover_image` dùng ảnh cửa hàng) |
| Mã giảm giá (`vouchers`) | **3 mã** (`SENHONG10`, `TRANGDIEM30`, `DUONGDA65`, duy nhất toàn repo) |
| Ảnh mới (`my-pham/*`) | **112 ảnh** (1 `logo`, 1 `banner` + 110 ảnh sản phẩm, 2–3 ảnh/SP; 0 ảnh dùng lại logo/banner, 0 SP dùng chung ảnh, 0 trùng Pixabay ID trong nội bộ và với cả 18 mảnh ảnh + `images.json` khác) |

### Quy trình chọn và kiểm ảnh (tuân thủ giới hạn ảnh trong phiên)

- Toàn bộ ứng viên Pixabay được tìm qua `node tools/seed/pixabay-search.mjs`, ghép thành các bảng ảnh 4×3 (ô 240 px, ~40–108 KB/bảng) bằng `.agents/briefs/seed-data-v2/sheet.sh` đặt ngoài repo tại `/tmp/agy-my-pham-sen-hong/sheets/`, không mở trực tiếp tệp gốc trong `pixabay-preview/`.
- Mỗi ảnh được xem trực tiếp trên bảng ảnh để loại ảnh dính logo/thương hiệu mỹ phẩm, chữ quảng cáo, watermark hoặc người làm chủ thể. Khi phát hiện 17 Pixabay ID trùng với mảnh ảnh `moc-lan-thao-moc.json` vừa tạo song song, đã thay thế toàn bộ để đạt **0 trùng lặp Pixabay ID toàn repo**.
- Sau khi tạo tệp `.webp` vào `tools/seed/.cache/images/my-pham/`, đã ghép 24 tệp `.webp` đại diện (gồm `logo`, `banner` và 22 ảnh SP trải đều cả 10 lá danh mục) thành 2 bảng kiểm cuối (`webp-check-1.jpg` 71 KB, `webp-check-2.jpg` 58 KB) bằng `ffmpeg` (ô 240 px) và mở kiểm trực quan: toàn bộ 24 ảnh sắc nét, đúng loại hàng, không lỗi mã hóa hay dính thương hiệu.

---

## 2. Bảng lá danh mục cấp 3 → số sản phẩm

| Lá danh mục (`category_slug`) | Tên danh mục | Đường dẫn cha | Số SP |
| --- | --- | --- | ---: |
| `son-moi` | Son môi | Sức khỏe & Làm đẹp > Trang điểm | 4 |
| `trang-diem-nen` | Trang điểm nền | Sức khỏe & Làm đẹp > Trang điểm | 4 |
| `trang-diem-mat` | Trang điểm mắt | Sức khỏe & Làm đẹp > Trang điểm | 4 |
| `ma-hong-tao-khoi` | Má hồng & Tạo khối | Sức khỏe & Làm đẹp > Trang điểm | 4 |
| `dung-cu-trang-diem` | Dụng cụ trang điểm | Sức khỏe & Làm đẹp > Trang điểm | 4 |
| `sua-rua-mat-tay-trang` | Sữa rửa mặt & Tẩy trang | Sức khỏe & Làm đẹp > Chăm sóc da | 4 |
| `nuoc-can-bang-tinh-chat` | Nước cân bằng & Tinh chất | Sức khỏe & Làm đẹp > Chăm sóc da | 4 |
| `kem-duong-am` | Kem dưỡng ẩm | Sức khỏe & Làm đẹp > Chăm sóc da | 4 |
| `kem-chong-nang` | Kem chống nắng | Sức khỏe & Làm đẹp > Chăm sóc da | 4 |
| `mat-na-tay-da-chet-mat` | Mặt nạ & Tẩy tế bào chết mặt | Sức khỏe & Làm đẹp > Chăm sóc da | 4 |
| **Tổng cộng** | **10 lá cấp 3** | | **40** |

---

## 3. Lệnh kiểm đã chạy và đầu ra

### 3.1. Tải ảnh và xác minh `fetch-images.mjs`

**Lưu ý môi trường máy dev (giống ghi nhận của W08):** `/opt/homebrew/bin/ffmpeg` trên máy không biên dịch kèm bộ mã hóa `libwebp` và chưa có `cwebp`. Không sửa `tools/seed/fetch-images.mjs` (ngoài phạm vi worker); đã tải đủ 112 ảnh gốc `largeImageURL` (đã qua kiểm `isAiGenerated === false`, `isLowQuality === false`, `type === "photo"`), nén sang WebP bằng Python Pillow theo đúng bảng profile `<= 1200 px`, `<= 200 KB`, xóa EXIF vào `tools/seed/.cache/images/my-pham/`, sau đó chạy đúng lệnh `fetch-images.mjs` để xác minh:

```text
$ PIXABAY_API_KEY="$(sed -n 's/^PIXABAY_API_KEY=//p' .env)" SEED_IMAGE_MANIFEST=.agents/briefs/seed-data-v2/images/my-pham-sen-hong.json node tools/seed/fetch-images.mjs

DONE 112 ảnh (tải mới: 0, dùng cache: 112), tổng 5100.9 KB (4.98 MB) tại /Users/Apple/Document/nexusmart-seed/tools/seed/.cache/images
```

### 3.2. Tự kiểm toàn diện (`node --experimental-strip-types -e`)

Kiểm tra: JSON hợp lệ; đúng 40 SP; `key`, `sku_code`, mã voucher, `slug` bộ sưu tập, SĐT và `subdomain` không trùng với cả 19 tệp shop khác và `web/src/data/products.ts` + `web/src/data/vouchers.ts`; địa chỉ lấy hàng khớp API đơn vị hành chính 2025 (`localhost:48080`); 100% `category_slug` là lá cấp 3 trong `tools/seed/data/categories.json`; đủ 112/112 khoá ảnh (SP, SKU, logo, banner, bộ sưu tập, `img:` trong `site.config`) có trong mảnh ảnh và tệp `.webp` <= 200 KB trong cache; 0 ảnh mồ côi; 0 trùng Pixabay ID trong nội bộ và với cả 18 mảnh ảnh + `images.json`; không SP nào dùng logo/banner hay dùng chung ảnh; giá chia hết cho 1.000; `stock` và `weight_grams` nguyên hợp lệ; đồng nhất bộ khoá `attributes` giữa các SKU cùng SP; 0 từ khóa cấm (`banned-keywords.json`); 0 lỗi `validateSiteTemplateJson`; độ tương phản AA đạt chuẩn; 0 lỗi chính tả dấu cũ/thuật ngữ (`glossary.md`) và 0 tuyên bố chữa bệnh.

```text
=== my-pham-sen-hong (senhong-beauty, template=luxury-maison) ===
Checked against 19 other shop files + 18 other image fragments + images.json + web/src/data
Depth-3 leaves in categories.json: 170
Pickup address verified live: Thành phố Hồ Chí Minh / Phường Tân Định (2025 API OK)
Products: 40, SKUs: 90 (stock=0: 5 [5.6%], stock 1..5: 10 [11.1%])
Description lengths: min=604, max=711
Collections: 5, Vouchers: 3
Images: referenced=112, fragment=112, all WebP <= 200 KB in cache, cross-shop Pixabay overlaps=0
Site validation: validateSiteTemplateJson ok=true
Contrast: text/bg=16.15:1, text/surface=17.18:1, accentText/accent=8.11:1
Leaves: {
  'son-moi': 4,
  'trang-diem-nen': 4,
  'trang-diem-mat': 4,
  'ma-hong-tao-khoi': 4,
  'dung-cu-trang-diem': 4,
  'sua-rua-mat-tay-trang': 4,
  'nuoc-can-bang-tinh-chat': 4,
  'kem-duong-am': 4,
  'kem-chong-nang': 4,
  'mat-na-tay-da-chet-mat': 4
}
Warnings: 0
TOTAL ERRORS: 0
ALL SELF-CHECKS PASSED!
```

### 3.3. Unit test `tools/seed/lib/verticals.test.mjs`

```text
$ cd tools/seed && node --test lib/verticals.test.mjs
ℹ tests 13
ℹ pass 12
ℹ fail 1
```

Bài test duy nhất đỏ là `T33` (`dev check failed for bac-chau-khe`) do các mảnh ảnh `.agents/briefs/seed-data-v2/images/*.json` của các worker (bao gồm `bac-chau-khe`, `my-pham-sen-hong`, …) chưa được manager gộp vào `tools/seed/data/images.json`. Toàn bộ 12 bài test còn lại đều xanh; không sửa mã nguồn ngoài phạm vi.

## 4. Phần chưa xong / lưu ý cho manager

- Không có phần chưa xong trong phạm vi worker `my-pham-sen-hong`.
- Khi gộp mảnh ảnh `.agents/briefs/seed-data-v2/images/my-pham-sen-hong.json` vào `tools/seed/data/images.json`, toàn bộ 112 khoá ảnh `my-pham/*` đã có sẵn tệp `.webp` hợp lệ trong `tools/seed/.cache/images/my-pham/`.
