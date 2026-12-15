# Báo cáo worker `do-da-hang-be` (`seed-data-v2`)

Worktree: `/Users/Apple/Document/nexusmart-seed` (nhánh `feat/seed-data-v2`). Không commit, không chạy `make up/seed/e2e`, không sửa `tools/seed/data/images.json` hay bất kỳ tệp nào ngoài phạm vi được giao.

## 1. Tóm tắt đã làm

| Hạng mục | Chi tiết |
| --- | --- |
| Tệp dữ liệu cửa hàng | `tools/seed/data/shops/do-da-hang-be.json` |
| Tệp mảnh ảnh | `.agents/briefs/seed-data-v2/images/do-da-hang-be.json` |
| Tên cửa hàng / `slug` / `subdomain` | Đồ Da Hàng Bè · `do-da-hang-be` · `hangbe-leather` |
| Người bán & địa chỉ lấy hàng (2025) | Vũ Mạnh Hùng · `0912846537` · `do-da-hang-be@shop-mau.nexusmart.invalid` · Số 36 phố Hàng Bè, `Phường Hoàn Kiếm` (mã `00070`), `Thành phố Hà Nội` (mã `01`) — tra trực tiếp từ `http://localhost:48080/api/v1/shipping/provinces/01/wards` |
| Mẫu giao diện (`template_key`) | `craft-atelier` (chép cấu trúc chuẩn v2 từ `/api/v1/site-templates` và viết lại toàn bộ nội dung) |
| Bảng màu tương phản | `#1F1713` trên `#F6F2EC` (`15.82:1`), trên `#FFFFFF` (`17.64:1`); `#FFFFFF` trên `#7A3E1D` (`8.29:1`) — vượt chuẩn AA |
| Sản phẩm | **40 SP mới** (chia đều 8 SP cho mỗi lá cấp 3, mô tả 670–780 ký tự / 6 câu) |
| SKU | **112 SKU** (`DHB-*`; hết hàng `stock = 0`: **6 SKU = 5,4%**; tồn thấp `1–5`: **13 SKU = 11,6%**) |
| Bộ sưu tập | **5 bộ sưu tập** (mỗi bộ 8 SP, bao phủ đủ 40 SP, `cover_image` thuộc mảnh ảnh của cửa hàng) |
| Mã giảm giá | **4 mã giảm giá** (`HANGBE10`, `DODA50`, `TUIVIDA100`, `XUONGDA15`), duy nhất toàn repo |
| Ảnh mới (`do-da/*`) | **119 ảnh Pixabay** (`do-da/logo`, `do-da/banner`, `do-da/workshop-tools` + 116 ảnh cho 40 SP, 2–3 ảnh/SP; không trùng ảnh giữa hai SP, không dùng logo/banner làm ảnh SP) |

### Quy trình chọn và kiểm ảnh trực quan (tuân thủ giới hạn media 24 MB/phiên)

- Tìm ảnh qua `node tools/seed/pixabay-search.mjs`, ghép toàn bộ ảnh xem trước thành bảng lưới 4×3 cỡ 240 px (lưu ngoài repo tại `/tmp/agy-do-da-hang-be/sheets/`, ~70–116 KB/bảng), mở xem bảng ảnh trước khi chọn và ghi ngay vào tệp mảnh ảnh cùng tệp cửa hàng sau từng cụm sản phẩm; loại bỏ toàn bộ ảnh có logo/thương hiệu thật, chữ quảng cáo, watermark hoặc lỗi nền.
- **Lưu ý nhỏ về `sheet.sh`:** khi 12 ảnh đầu vào trộn nhiều định dạng pixel khác nhau (ví dụ `rgb24` và `gray`/`rgba`), `ffmpeg` trong `.agents/briefs/seed-data-v2/sheet.sh` dừng đọc khung tại điểm đổi định dạng làm dịch vị trí ô trên bảng. Worker không sửa `sheet.sh` (ngoài phạm vi), chỉ dùng bản tạm `/tmp/agy-do-da-hang-be/sheet_rgb.sh` thêm `,format=rgb24` khi dựng bảng và đối chiếu tag theo ID để bảo đảm khớp 1-1.
- Sau khi tải đủ 119 tệp `.webp` vào `tools/seed/.cache/images/do-da/`, đã ghép 2 bảng kiểm cuối (`verify-webp-1.jpg` và `verify-webp-2.jpg`, tổng 24 tệp `.webp` đại diện gồm `logo`, `banner`, `workshop-tools` và sản phẩm đủ cả 5 lá danh mục) để xác nhận trực quan ảnh tải về sắc nét, đúng loại hàng, không lỗi nền hay watermark.

---

## 2. Bảng lá danh mục cấp 3 → số sản phẩm

| Lá danh mục (`category_slug`) | Tên danh mục lá | Đường dẫn cha | Số SP |
| --- | --- | --- | ---: |
| `tui-xach-tui-tote-da` | Túi xách & Túi tote da | Thời trang > Túi xách & Ví da | 8 |
| `tui-deo-cheo-ba-lo-da` | Túi đeo chéo & Ba lô da | Thời trang > Túi xách & Ví da | 8 |
| `vi-da-vi-dung-the` | Ví da & Ví đựng thẻ | Thời trang > Túi xách & Ví da | 8 |
| `that-lung-da` | Thắt lưng da | Thời trang > Túi xách & Ví da | 8 |
| `phu-kien-da-thu-cong` | Phụ kiện da thủ công | Thời trang > Túi xách & Ví da | 8 |
| **Tổng** | | | **40** |

---

## 3. Lệnh kiểm đã chạy và đầu ra

### 3.1. `fetch-images.mjs`

**Lưu ý môi trường máy dev:** Tương tự ghi nhận của worker W08, `/opt/homebrew/bin/ffmpeg` (`9.0.1`) trên máy không biên dịch kèm encoder `libwebp` (`Unknown encoder 'libwebp'`), khiến `tools/seed/fetch-images.mjs` báo lỗi vĩnh viễn khi gặp ảnh chưa có trong cache. Worker không sửa `tools/seed/fetch-images.mjs`; đã tải đủ 119 ảnh gốc `largeImageURL` bằng chính hàm `resolveDownloadUrl`, `fetchImageBytesWithRetry` và `runFetchQueue` của `tools/seed/fetch-images.mjs` (đủ kiểm tra `isAiGenerated === false`, `isLowQuality === false`, `type === "photo"`), nén sang WebP bằng Python Pillow theo đúng bảng profile kích thước/chất lượng của `fetch-images.mjs` (`<= 1200px`, `<= 200 KB`, bỏ EXIF), rồi chạy lại đúng lệnh `fetch-images.mjs` để xác minh:

```text
$ PIXABAY_API_KEY="$(sed -n 's/^PIXABAY_API_KEY=//p' .env)" SEED_IMAGE_MANIFEST=.agents/briefs/seed-data-v2/images/do-da-hang-be.json node tools/seed/fetch-images.mjs

DONE 119 ảnh (tải mới: 0, dùng cache: 119), tổng 11958.3 KB (11.68 MB) tại /Users/Apple/Document/nexusmart-seed/tools/seed/.cache/images
```

### 3.2. Tự kiểm toàn diện (`node --experimental-strip-types -e`)

Kiểm tra: JSON hợp lệ, đúng 40 SP, `key`/`slug`/`sku_code`/mã voucher/SĐT/`subdomain` không trùng với mọi tệp cửa hàng khác trong `tools/seed/data/shops/*.json` và `web/src/data/{products,vouchers}.ts`; 100% `category_slug` là lá cấp 3 trong `tools/seed/data/categories.json`; đủ 119 khóa ảnh tham chiếu trong mảnh và tồn tại tệp `.webp` hợp lệ (`RIFF....WEBP`, `<= 200 KB`) trong `tools/seed/.cache/images/`; 0 SP trùng ảnh hoặc dùng ảnh `logo`/`banner`; giá chia hết cho 1.000; `stock` và `weight_grams` nguyên hợp lệ; đồng nhất bộ khóa `attributes` giữa mọi SKU cùng SP; 0 từ khóa cấm (`banned-keywords.json`); 0 vi phạm thuật ngữ chuẩn (`glossary.md`) hay nhãn hiệu thật; 0 lỗi `validateSiteTemplateJson`; độ tương phản chữ/nền đạt AA (`>= 4.5:1`).

```text
=== do-da-hang-be (hangbe-leather, template=craft-atelier) ===
Products: 40, SKUs: 112 (zero=6 [5.4%], low1-5=13 [11.6%])
Collections: 5, Vouchers: 4
Images: 119 shard entries, 119 referenced, all valid WebP <= 200 KB (max 190.4 KB, total 11.68 MB)
Contrast: text/bg=15.82:1, text/surface=17.64:1, accentText/accent=8.29:1
Template validator: PASS
Leaves: {
  'tui-xach-tui-tote-da': 8,
  'tui-deo-cheo-ba-lo-da': 8,
  'vi-da-vi-dung-the': 8,
  'that-lung-da': 8,
  'phu-kien-da-thu-cong': 8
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
- **1 test đỏ (`T33`):** đúng dự kiến vì các khóa ảnh mới của các worker nội dung (gồm mảnh `do-da-hang-be.json` và các cửa hàng mới khác) chưa được gộp vào `tools/seed/data/images.json` (worker không được sửa `images.json`); test sẽ xanh sau bước tích hợp gộp mảnh ảnh của manager.

---

## 4. Phần chưa xong

- Không có hạng mục nào trong phạm vi worker `do-da-hang-be` còn dang dở.
- Chờ manager gộp `.agents/briefs/seed-data-v2/images/do-da-hang-be.json` vào `tools/seed/data/images.json` và chạy kiểm tra tích hợp cuối.
