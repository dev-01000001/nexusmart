# Báo cáo worker nội dung `pet-shop-meo-mun` (`seed-data-v2`)

Worktree: `/Users/Apple/Document/nexusmart-seed` (nhánh `feat/seed-data-v2`). Không commit, không chạy `make up/seed/e2e`, không sửa `tools/seed/data/images.json` hay bất kỳ tệp nào ngoài phạm vi được giao.

## 1. Tóm tắt đã làm

| Hạng mục | Chi tiết |
| --- | --- |
| Cửa hàng mới | **Pet Shop Mèo Mun** (`slug = email_local = "pet-shop-meo-mun"`, `subdomain = "meomun-pets"`) |
| Tệp dữ liệu cửa hàng | `tools/seed/data/shops/pet-shop-meo-mun.json` |
| Tệp mảnh ảnh | `.agents/briefs/seed-data-v2/images/pet-shop-meo-mun.json` |
| Người bán & địa chỉ lấy hàng | `Trần Minh Hạnh` · SĐT `0974218653` (duy nhất toàn repo) · `Số 54 phố Chùa Láng, Phường Láng, Thành phố Hà Nội` (tra trực tiếp từ `GET http://localhost:48080/api/v1/shipping/provinces/01/wards`, mã `00199`) |
| Mẫu giao diện (`site`) | `one-page-launch` (chép cấu trúc từ `nha-co-be.json`, viết mới toàn bộ nội dung; độ tương phản đạt AA: chữ/nền `14.91:1`, chữ/bề mặt `15.8:1`, chữ nhấn/màu nhấn `6.66:1`) |
| Sản phẩm | **40 sản phẩm** mới, trải đều 10/10 lá cấp 3 (4 SP mỗi lá), độ dài mô tả `647–768` ký tự (4–6 câu), không thương hiệu thật, không nói chữa bệnh; sản phẩm bổ sung dầu cá Omega-3 có đầy đủ câu `"không phải là thuốc"` |
| SKU | **112 SKU** (`PMM-*`, giá `55.000₫–1.250.000₫`, toàn bộ chia hết cho `1.000`, đồng nhất bộ khoá `attributes` trong mỗi SP); hết hàng `stock = 0`: **6 SKU (5,4%)**; tồn thấp `1–5`: **11 SKU (9,8%)** |
| Bộ sưu tập | **5 bộ sưu tập** (`8 SP/bộ`, phủ đủ 40/40 SP, `cover_image` dùng ảnh của cửa hàng) |
| Mã giảm giá | **3 mã giảm giá** (`MEOMUN10`, `THUCUNG30`, `COMBOMEO60`, duy nhất toàn repo) |
| Ảnh mới (`thu-cung/*`) | **121 ảnh Pixabay** (`thu-cung/logo`, `thu-cung/banner` + 119 ảnh sản phẩm, 2–3 ảnh/SP, 0 trùng khoá hoặc trùng Pixabay ID giữa các SP hay với logo/banner) |

### Quy trình chọn và kiểm ảnh

- Tìm ảnh qua `node tools/seed/pixabay-search.mjs`, chỉ xem qua bảng ảnh contact sheet dựng bằng `.agents/briefs/seed-data-v2/sheet.sh` đặt tại `/tmp/agy-pet-shop-meo-mun/` (không mở trực tiếp tệp lớn trong `pixabay-preview/` hay `.cache/images/`), ghi ngay vào cả hai tệp JSON sau từng nhóm sản phẩm.
- Sau khi nén đủ 121 tệp `.webp` (`<= 1200px`, `<= 200 KB`) vào `tools/seed/.cache/images/thu-cung/`, đã ghép 2 bảng ảnh kiểm chứng (`verify_webp_1.jpg`, `verify_webp_2.jpg`, scale 240 px bằng `ffmpeg`) kiểm tra trực quan 24 tệp `.webp` (gồm `logo.webp`, `banner.webp` và 22 ảnh trải đủ 10 danh mục): đúng loại hàng, sáng rõ, không logo/thương hiệu/watermark/người làm chủ thể.

---

## 2. Bảng lá danh mục cấp 3 → số sản phẩm

| Lá danh mục (`category_slug`) | Tên danh mục | Số SP |
| --- | --- | ---: |
| `hat-kho-cho-meo` | Hạt khô cho chó mèo | 4 |
| `pate-thuc-an-uot-thu-cung` | Pate & Thức ăn ướt | 4 |
| `banh-thuong-dinh-duong-thu-cung` | Bánh thưởng & Dinh dưỡng | 4 |
| `cat-ve-sinh-khay-cat` | Cát vệ sinh & Khay cát | 4 |
| `sua-tam-khu-mui-thu-cung` | Sữa tắm & Khử mùi thú cưng | 4 |
| `luoc-chai-cat-mong-thu-cung` | Lược chải lông & Cắt móng | 4 |
| `o-nem-nha-thu-cung` | Ổ nệm & Nhà thú cưng | 4 |
| `day-dat-vong-co-thu-cung` | Dây dắt & Vòng cổ thú cưng | 4 |
| `bat-an-binh-nuoc-thu-cung` | Bát ăn & Bình nước thú cưng | 4 |
| `do-choi-van-chuyen-thu-cung` | Đồ chơi, trụ cào & Vận chuyển | 4 |
| **Tổng** | **10/10 lá ngành Thú cưng** | **40** |

---

## 3. Lệnh kiểm đã chạy và đầu ra

### 3.1. `fetch-images.mjs` (121 ảnh mới)

**Ghi chú môi trường máy dev (tương tự báo cáo W08):**
`/opt/homebrew/bin/ffmpeg` (phiên bản Homebrew `9.0.1`) trên máy không biên dịch kèm encoder `libwebp` và máy chưa cài `cwebp`. Không sửa `tools/seed/fetch-images.mjs`; worker đã gọi trực tiếp `resolveDownloadUrl`, `fetchImageBytesWithRetry` và `runFetchQueue` của `tools/seed/fetch-images.mjs` (đảm bảo kiểm `isAiGenerated === false`, `isLowQuality === false`, `type === "photo"` và nhịp gọi API Pixabay) rồi nén sang `.webp` bằng Python Pillow (`<= 1200px`, `<= 200 KB`, xoá EXIF, giữ nguyên bảng ngưỡng chất lượng của `fetch-images.mjs`) vào `tools/seed/.cache/images/thu-cung/`. Sau đó chạy lại đúng lệnh `fetch-images.mjs` để xác minh toàn bộ 121 tệp cache:

```text
$ PIXABAY_API_KEY="$(sed -n 's/^PIXABAY_API_KEY=//p' .env)" SEED_IMAGE_MANIFEST=.agents/briefs/seed-data-v2/images/pet-shop-meo-mun.json node tools/seed/fetch-images.mjs

DONE 121 ảnh (tải mới: 0, dùng cache: 121), tổng 12938.8 KB (12.64 MB) tại /Users/Apple/Document/nexusmart-seed/tools/seed/.cache/images
```

**Ghi chú phụ về `sheet.sh` cho manager:** khi danh sách ID đưa vào `.agents/briefs/seed-data-v2/sheet.sh` có ảnh xem trước dạng `RGBA` PNG (ví dụ `#2842905`) lẫn với `RGB` JPEG, lệnh `ffmpeg -i "$tmp/%02d.png" -vf tile=4x3` bỏ qua khung khác `pix_fmt` khiến thứ tự ô bị lệch 1 vị trí. Worker đã phát hiện sớm, lọc trước chỉ truyền ảnh `RGB` cho `sheet.sh` và kiểm đối chiếu toàn bộ 121 ảnh chọn; đề xuất thêm `,format=rgb24` vào bộ lọc scale của `sheet.sh` nếu dùng tiếp cho các đợt sau.

### 3.2. Tự kiểm toàn diện (`node --experimental-strip-types -e`)

Kiểm tra: JSON hợp lệ, đúng 40 SP, `key`/`sku_code`/voucher/SĐT/subdomain không trùng với toàn bộ 19 tệp shop khác + `web/src/data/products.ts` + `web/src/data/vouchers.ts`, 100% `category_slug` là lá cấp 3 trong `tools/seed/data/categories.json`, 121/121 khoá ảnh có trong tệp mảnh và có tệp `.webp` hợp lệ `<= 200 KB` trong cache, 0 SP trùng ảnh/Pixabay ID với logo/banner hay với SP khác, giá chia hết `1.000`, `stock` và `weight_grams` nguyên hợp lệ, đồng nhất bộ khoá `attributes`, 0 từ khoá cấm (`banned-keywords.json`), 0 lỗi `validateSiteTemplateJson` (`web/src/features/site/templateValidator.ts`), tương phản màu vượt chuẩn AA `>= 4.5:1`.

```text
=== pet-shop-meo-mun (meomun-pets, template=one-page-launch) ===
Checked uniqueness against 19 other shop JSONs + web/src/data/products.ts & vouchers.ts
Level-3 leaves in categories.json: 170
Products: 40, SKUs: 112 (zero=6 [5.4%], low1-5=11 [9.8%])
Description length: 647..768 chars | Price range: 55,000..1,250,000 VND
Collections: 5, Vouchers: 3
Referenced images: 121, Fragment entries: 121 (all cached .webp <= 200 KB)
Contrast: text/bg=14.91:1, text/surface=15.8:1, accentText/accent=6.66:1
Leaves: {
  'hat-kho-cho-meo': 4,
  'banh-thuong-dinh-duong-thu-cung': 4,
  'pate-thuc-an-uot-thu-cung': 4,
  'sua-tam-khu-mui-thu-cung': 4,
  'luoc-chai-cat-mong-thu-cung': 4,
  'o-nem-nha-thu-cung': 4,
  'day-dat-vong-co-thu-cung': 4,
  'do-choi-van-chuyen-thu-cung': 4,
  'bat-an-binh-nuoc-thu-cung': 4,
  'cat-ve-sinh-khay-cat': 4
}
TOTAL ERRORS: 0
ALL SELF-CHECKS PASSED!
```

### 3.3. Kiểm thử đơn vị `tools/seed/lib/verticals.test.mjs`

```text
$ cd tools/seed && node --test lib/verticals.test.mjs
ℹ tests 13
ℹ pass 12
ℹ fail 1
✖ T33: empty imageDir in dev profile uses unique fallback PNGs, skips 0 shops, and is idempotent; prod profile aborts with 0 API calls; real cache uses 0 fallbacks
  AssertionError [ERR_ASSERTION]: dev check failed for bac-chau-khe (missing manifest keys in tools/seed/data/images.json)
```

- 12/13 bài kiểm thử vượt qua; riêng `T33` đọc toàn bộ `tools/seed/data/shops/*.json` đối chiếu với `tools/seed/data/images.json` chính và báo đỏ do các shop mới song song (`bac-chau-khe`, `pet-shop-meo-mun`, …) chưa được manager gộp các tệp mảnh `.agents/briefs/seed-data-v2/images/*.json` vào `tools/seed/data/images.json`. Worker không sửa code hay `images.json` theo đúng hợp đồng.

---

## 4. Phần chưa xong / cần manager xử lý ở bước gộp

- Không còn phần dở dang trong phạm vi `pet-shop-meo-mun`.
- Bước tiếp theo của manager: gộp `.agents/briefs/seed-data-v2/images/pet-shop-meo-mun.json` (121 khoá ảnh `thu-cung/*`) vào `tools/seed/data/images.json`, chạy lại `node --test lib/verticals.test.mjs` và chạy `make seed` trên stack thử nghiệm.
