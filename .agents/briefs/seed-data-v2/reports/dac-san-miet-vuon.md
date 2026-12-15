# Báo cáo worker `dac-san-miet-vuon` (`seed-data-v2`)

Worktree: `/Users/Apple/Document/nexusmart-seed` (nhánh `feat/seed-data-v2`). Không commit, không chạy `make up/seed/e2e`, không sửa `tools/seed/data/images.json` hay bất kỳ file nào ngoài phạm vi được giao.

## 1. Tóm tắt đã làm

| Hạng mục | Chi tiết (`dac-san-miet-vuon`) |
| --- | --- |
| File cửa hàng | `tools/seed/data/shops/dac-san-miet-vuon.json` |
| File mảnh ảnh | `.agents/briefs/seed-data-v2/images/dac-san-miet-vuon.json` |
| Subdomain | `mietvuon-pantry` (đổi từ `dac-san-miet-vuon`) |
| Template | `dense-grid` (giữ nguyên) |
| Sản phẩm | **40 SP** (giữ nguyên 10 SP cũ + thêm 30 SP mới) |
| SKU | **94 SKU** (hết hàng `0`: 5 = **5,3%**; tồn `1–5`: 11 = **11,7%**) |
| Bộ sưu tập | **5 bộ sưu tập** (giữ 2 slug cũ + thêm 3 bộ mới; 6–11 SP/bộ) |
| Voucher | **3 mã giảm giá** (giữ `MIETVUON10`, `CANTHO20` + thêm `DACSAN45`) |
| Ảnh | **110 khoá ảnh** (25 ảnh sẵn có trong `images.json` + **85 ảnh mới** trong `dac-san-miet-vuon.json`) |

### Chi tiết xử lý

1. **Giữ nguyên khoá idempotent & thông tin cửa hàng cũ:**
   - Đổi `subdomain` từ `dac-san-miet-vuon` sang `mietvuon-pantry` theo bảng §1 hợp đồng.
   - Giữ nguyên `slug`, `name`, `seller` (`Võ Thị Ngọc Mai`, `0918634219`, `email_local: "dac-san-miet-vuon"`), `pickup_address` (`Thành phố Cần Thơ`, `Phường Ninh Kiều`), `logo_image`, `banner_image`, toàn bộ 10 `key` SP cũ, 21 `sku_code` cũ, 2 slug bộ sưu tập cũ (`dac-san-kho-va-mat-ong-mien-tay`, `an-vat-trai-cay-say-va-banh-hat`) và 2 mã giảm giá cũ (`MIETVUON10`, `CANTHO20`).
2. **Nâng cấp 10 sản phẩm cũ:**
   - Chuyển toàn bộ `category_slug` từ danh mục cấp 2 sang đúng lá cấp 3 trong `leaves.md`.
   - Kiểm tra trực quan cả 25 ảnh `dac-san/*` hiện có qua bảng ảnh: tất cả đều sắc nét, đúng sản phẩm, không trùng `logo`/`banner`, không chữ/watermark.
   - Mở rộng mô tả cả 10 SP cũ lên 738–803 ký tự (5 câu, đầy đủ thông số/đơn vị, cách dùng, bảo quản, hạn sử dụng, lưu ý dị ứng, không nói chữa bệnh, không bịa chứng nhận).
   - Chuẩn hóa bộ khóa `attributes` cho 2 SP cũ bị lệch khóa giữa các SKU: `hat-mac-ca-say-nut-vo` (đồng nhất `{"Khối lượng", "Quy cách"}`) và `dua-say-gion-ben-tre` (đồng nhất `{"Khối lượng", "Quy cách"}`).
3. **Thêm 30 sản phẩm mới (tổng 40 SP, 94 SKU):**
   - Trải đều trên toàn bộ 8 lá cấp 3 gợi ý cho cửa hàng, đủ tầm giá phổ thông (48.000₫–98.000₫), trung cấp (105.000₫–275.000₫) và quà biếu cao cấp (295.000₫–560.000₫).
   - Toàn bộ mô tả dài 648–779 ký tự (5 câu), tuân thủ `glossary.md` và không chứa từ trong `banned-keywords.json`.
   - Giá chia hết cho 1.000, `stock` và `weight_grams` nguyên, mỗi SP có 2–3 ảnh riêng biệt (không 2 SP chung ảnh hoặc chung Pixabay ID, không SP dùng `logo`/`banner`).
4. **Bộ sưu tập, mã giảm giá và cấu hình website (`site.config`):**
   - Cập nhật 2 bộ sưu tập cũ và thêm 3 bộ mới (`hat-dinh-duong-rang-moc`, `mat-ong-do-ngam-va-gia-vi-bep-viet`, `keo-mut-thu-cong-va-qua-bieu`), mỗi bộ 6–11 SP, bao phủ đủ 40 SP.
   - Thêm mã giảm giá `DACSAN45` (giảm cố định 45.000₫ cho đơn từ 400.000₫).
   - Cập nhật `ds-featured` (`product_ids` trỏ 10 `key` tiêu biểu đủ 8 lá), `ds-collection` (`category_slug: "trai-cay-say"`, `limit: 8`), lời giới thiệu hero, câu chuyện cửa hàng, chính sách và thẻ SEO khớp 40 SP (giữ nhãn `Cửa hàng mẫu minh hoạ nền tảng NexusMart.`).
5. **Ảnh Pixabay & kiểm tra trực quan (tuân thủ giới hạn ảnh trong phiên):**
   - Toàn bộ 85 ảnh mới trong `.agents/briefs/seed-data-v2/images/dac-san-miet-vuon.json` được tìm bằng `node tools/seed/pixabay-search.mjs`, ghép bảng ảnh 4×3 qua `.agents/briefs/seed-data-v2/sheet.sh` vào `/tmp/agy-dac-san-miet-vuon/` để duyệt trực quan trước khi chọn (loại bỏ ảnh có biển giá, chữ viết tay, nhãn hiệu, bàn tay/người làm chủ thể), và ghi ngay vào file mảnh ảnh + file cửa hàng sau từng lô.
   - Sau khi tải về `tools/seed/.cache/images/dac-san/*.webp`, đã ghép 3 bảng ảnh kiểm định (30 tệp `.webp`, 1 ảnh đại diện cho mỗi SP mới) bằng `ffmpeg` (scale 240 px) và mở xem trực tiếp: toàn bộ ảnh đúng mặt hàng, đúng hướng xoay, sắc nét, không lỗi nền hay watermark.

---

## 2. Bảng lá danh mục cấp 3 → số sản phẩm

| Lá danh mục (`category_slug`) | Tên danh mục | SP cũ | SP mới | Tổng SP |
| --- | --- | ---: | ---: | ---: |
| `hat-dinh-duong` | Hạt dinh dưỡng | 2 | 4 | 6 |
| `gia-vi-nong-san-kho` | Gia vị, mắm & Nông sản khô | 0 | 6 | 6 |
| `hai-san-kho` | Hải sản khô | 1 | 4 | 5 |
| `mat-ong-do-ngam` | Mật ong & Đồ ngâm | 1 | 4 | 5 |
| `trai-cay-say` | Trái cây sấy | 3 | 2 | 5 |
| `keo-mut-dac-san` | Kẹo & Mứt đặc sản | 0 | 5 | 5 |
| `thit-kho-cha-bong` | Thịt khô & Chà bông | 1 | 3 | 4 |
| `banh-quy-ngu-coc` | Bánh quy & Thanh ngũ cốc | 2 | 2 | 4 |
| **Tổng** | **8 lá cấp 3** | **10** | **30** | **40** |

---

## 3. Lệnh kiểm đã chạy và đầu ra

### 3.1. Tải ảnh & xác minh `fetch-images.mjs`

**Lưu ý môi trường máy dev:** `/opt/homebrew/bin/ffmpeg` trên máy không biên dịch kèm encoder `libwebp` (`Unknown encoder 'libwebp'`) và máy chưa cài `cwebp`. Không sửa `tools/seed/fetch-images.mjs` (ngoài phạm vi worker); đã tải toàn bộ 85 ảnh gốc `largeImageURL` bằng chính `resolveDownloadUrl` + `fetchImageBytesWithRetry` của `tools/seed/fetch-images.mjs` (kiểm đủ `isAiGenerated === false`, `isLowQuality === false`, `type === "photo"`), chuyển sang WebP bằng Python Pillow (`<= 1200px`, `<= 200 KB`, xóa EXIF, đúng bảng profile kích thước/chất lượng của `fetch-images.mjs`) vào `tools/seed/.cache/images/dac-san/*.webp`, sau đó chạy đúng lệnh `fetch-images.mjs` để xác minh:

```text
$ PIXABAY_API_KEY="$(sed -n 's/^PIXABAY_API_KEY=//p' .env)" SEED_IMAGE_MANIFEST=.agents/briefs/seed-data-v2/images/dac-san-miet-vuon.json node tools/seed/fetch-images.mjs

DONE 85 ảnh (tải mới: 0, dùng cache: 85), tổng 9059.7 KB (8.85 MB) tại /Users/Apple/Document/nexusmart-seed/tools/seed/.cache/images
```

### 3.2. Tự kiểm toàn diện (`node --experimental-strip-types -e`)

Kiểm tra: JSON hợp lệ, đủ 40 SP, giữ đủ 10 `key` + 21 `sku_code` + 2 slug bộ sưu tập + 2 mã giảm giá cũ, `key`/`sku_code`/voucher/phone/subdomain/image key không trùng toàn bộ 19 file shop còn lại + 18 mảnh ảnh còn lại + `web/src/data/products.ts` + `web/src/data/vouchers.ts`, 100% `category_slug` thuộc 170 lá cấp 3 của `categories.json`, độ dài mô tả 600–1.200 ký tự (4–7 câu), đủ 110 tệp `.webp` hợp lệ `<= 200 KB` trong cache, 0 SP dùng logo/banner, 0 ảnh/Pixabay ID trùng giữa 2 SP, giá chia hết 1.000, đồng nhất khóa `attributes`, 0 từ khóa cấm (`banned-keywords.json`), 0 vi phạm `glossary.md`, 0 lỗi `validateSiteTemplateJson`, độ tương phản WCAG AA ≥ 4.5:1.

```text
=== dac-san-miet-vuon (mietvuon-pantry, template=dense-grid) ===
Products: 40, SKUs: 94 (zero=5 [5.3%], low1-5=11 [11.7%])
Description lengths: 648..779 chars
Collections: 5, Vouchers: 3
Referenced images: 110 (existing: 25, new in fragment: 85)
Contrast: bgText=15.19:1, surfaceText=16.33:1, accentText=6.39:1
Leaves: {
  'hat-dinh-duong': 6,
  'trai-cay-say': 5,
  'mat-ong-do-ngam': 5,
  'hai-san-kho': 5,
  'banh-quy-ngu-coc': 4,
  'thit-kho-cha-bong': 4,
  'gia-vi-nong-san-kho': 6,
  'keo-mut-dac-san': 5
}
Warnings: 0
TOTAL ERRORS: 0
ALL SELF-CHECKS PASSED!
```

Đối chiếu trùng lặp chéo lần cuối với toàn bộ các file đã hoàn thành song song:

```text
Checked against 19 other shop files and 18 other image fragments.
Total hard conflicts: 0
```

### 3.3. `cd tools/seed && node --test lib/verticals.test.mjs`

```text
ℹ tests 13
ℹ suites 0
ℹ pass 12
ℹ fail 1
```

- **12/13 test xanh.**
- **1 test đỏ (`T33`)**: kiểm tra toàn bộ `tools/seed/data/shops/*.json` khớp với `tools/seed/data/images.json` (báo thiếu khoá ảnh mới từ `bac-chau-khe` và các shop đang ghi ảnh vào file mảnh `.agents/briefs/seed-data-v2/images/*.json`). Đây là trạng thái kỳ vọng trước khi manager gộp các file mảnh vào `tools/seed/data/images.json`; không sửa code test theo đúng chỉ dẫn.

---

## 4. Phần chưa xong / lưu ý bàn giao

- Không còn hạng mục nào dở trong phạm vi worker `dac-san-miet-vuon`.
- Đã kiểm `git status`: chỉ thay đổi `tools/seed/data/shops/dac-san-miet-vuon.json`, thêm `.agents/briefs/seed-data-v2/images/dac-san-miet-vuon.json` và báo cáo này; không sửa `tools/seed/data/images.json`, chưa commit.
- Bước tiếp theo của manager: gộp `.agents/briefs/seed-data-v2/images/dac-san-miet-vuon.json` cùng các mảnh ảnh khác vào `tools/seed/data/images.json`, chạy lại `lib/verticals.test.mjs` và `make seed`.
