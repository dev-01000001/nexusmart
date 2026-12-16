# Báo cáo Worker `may-tre-phu-vinh` — `seed-data-v2`

- **Phạm vi phụ trách**: 1 cửa hàng cũ `may-tre-phu-vinh` (`phuvinh-rattan`) trong worktree `/Users/Apple/Document/nexusmart-seed`
- **Tệp đã sửa / tạo**:
  - `tools/seed/data/shops/may-tre-phu-vinh.json` (cập nhật)
  - `.agents/briefs/seed-data-v2/images/may-tre-phu-vinh.json` (tạo mới — 94 khoá ảnh)
  - `tools/seed/.cache/images/may-tre/*.webp` (94 ảnh WebP mới, tổng 114 tệp gồm 20 tệp cũ)
  - `.agents/briefs/seed-data-v2/reports/may-tre-phu-vinh.md` (báo cáo này)
- **Không đụng**: `tools/seed/data/images.json`, mã nguồn seed/test, không commit, không chạy `make up`/`make seed`/`make e2e`.

---

## 1. Phần đã làm

- **Đổi tên miền phụ (`subdomain`)**: `may-tre-phu-vinh` → `phuvinh-rattan`.
- **Giữ nguyên các khoá idempotent cũ**:
  - `slug`: `may-tre-phu-vinh`, `seller` (`Nguyễn Hữu Thành`, `0915382741`, `email_local: "may-tre-phu-vinh"`), `pickup_address` (`Thành phố Hà Nội` / `Xã Phú Nghĩa`), `logo_image` (`may-tre/logo`), `banner_image` (`may-tre/banner`).
  - Toàn bộ **10 `key` sản phẩm cũ**, **20 `sku_code` cũ**, **2 slug bộ sưu tập cũ** (`gio-va-tui-may-coi-phu-vinh`, `trang-tri-nha-cua-tu-nhien`) và **2 mã giảm giá cũ** (`MAYTRE10`, `PHUVINH25`).
- **Nâng chuẩn 10 sản phẩm cũ**:
  - Chuyển toàn bộ `category_slug` từ cấp 2 (`may-tre-dan`, `trang-tri-nha-cua`) sang 7 lá cấp 3 hợp lệ.
  - Thay toàn bộ ảnh `logo`/`banner` dùng lẫn trong sản phẩm bằng ảnh thật từ Pixabay:
    - `gio-may-quai-xach-vuong`: thay `may-tre/banner` & `may-tre/logo` → `may-tre/gio-quai-vuong-1`, `may-tre/gio-quai-vuong-2`.
    - `gio-coi-quai-vom-co-dien`: thay `may-tre/logo` → `may-tre/gio-quai-vom-1`, `may-tre/gio-quai-vom-2`.
    - `gio-coi-hoa-van-tho-cam`: thay `may-tre/banner` → `may-tre/gio-coi-tho-cam-1`, `may-tre/gio-coi-tho-cam-2`.
    - `ghe-may-tua-lung-nghe-thuat`: thay `may-tre/logo` → `may-tre/ghe-may-tua-1`, `may-tre/ghe-may-tua-2`.
    - Bổ sung ảnh `may-tre/hop-coi-cam` cùng SKU cam đất cho `bo-hop-coi-vuong-quai-thung`.
  - Đồng nhất bộ khoá `attributes` giữa các SKU trong cùng sản phẩm (khắc phục lỗi lệch bộ khoá ở `bo-hop-coi-vuong-quai-thung` và `chau-gio-coi-boc-cay-noi-that`), chuẩn hoá ký tự kích thước `×` và chính tả dấu kiểu cũ (`hủy/xóa/khóa/hóa/thủy/lũy`).
  - Mở rộng mô tả 10 sản phẩm cũ lên 623–724 ký tự (5–6 câu có đủ thông số, cách dùng và bảo quản).
- **Bổ sung 30 sản phẩm mới** → tổng **40 sản phẩm**, **103 SKU**:
  - `stock = 0`: **5 SKU (4,9%)**; `stock = 1..5`: **11 SKU (10,7%)**.
  - Dải giá: **75.000₫ – 4.650.000₫** (đều chia hết cho 1.000).
- **Bộ sưu tập**: mở rộng từ 2 lên **5 bộ sưu tập** (8–11 sản phẩm/bộ, phủ 40/40 sản phẩm).
- **Mã giảm giá**: mở rộng từ 2 lên **4 mã** (thêm `DANLAT12` và `PHUVINH80`, duy nhất toàn repo).
- **Website cửa hàng (`site.config`)**: giữ nguyên template `minimal-fashion` và cấu trúc `schema_version: 2`; bổ sung 6 `product_keys` tiêu biểu (kết hợp sản phẩm cũ và mới) vào khối `mt-featured`; cập nhật nội dung `mt-hero`, `mt-story`, `pages.catalog` và `seo.meta_description` khớp danh mục 40 sản phẩm, giữ nguyên nhãn `Cửa hàng mẫu minh hoạ nền tảng NexusMart.` và `Ảnh minh hoạ: Pixabay.`.

---

## 2. Bảng lá danh mục cấp 3 → số sản phẩm

| Lá danh mục cấp 3 (`category_slug`) | Tên danh mục lá | SP cũ | SP mới | Tổng SP |
| --- | --- | ---: | ---: | ---: |
| `gio-may-khay-may` | Giỏ mây & Khay mây | 3 | 3 | **6** |
| `hop-coi-sot-dung-do` | Hộp cói & Sọt đựng đồ | 2 | 4 | **6** |
| `tui-coi-tui-may-dan` | Túi cói & Túi mây đan | 1 | 5 | **6** |
| `met-tre-do-bep-may-tre` | Mẹt tre & Đồ bếp mây tre | 1 | 5 | **6** |
| `chau-coi-den-may-trang-tri` | Chậu cói & Đèn mây trang trí | 1 | 5 | **6** |
| `tam-lot-phu-kien-ban-an` | Tấm lót & Phụ kiện bàn ăn | 1 | 4 | **5** |
| `ghe-don-ghe-tua-thu-cong` | Ghế đôn & Ghế tựa thủ công | 1 | 4 | **5** |
| **Tổng** | **7 lá cấp 3** | **10** | **30** | **40** |

---

## 3. Số ảnh mới & kiểm tra trực quan

- **Số ảnh mới trong `.agents/briefs/seed-data-v2/images/may-tre-phu-vinh.json`**: **94 ảnh** (cùng 20 ảnh `may-tre/*` có sẵn trong `tools/seed/data/images.json` → tổng 114 khoá ảnh tham chiếu trong shop, tổng dung lượng cache WebP **15.389,6 KB**; riêng 94 ảnh mới **12.649,3 KB / 12,35 MB**).
- **Trùng lặp**: 0 khoá trùng với `images.json`, 0 Pixabay ID trùng với toàn bộ `images.json` và 18 file mảnh ảnh khác trong `.agents/briefs/seed-data-v2/images/`, 0 sản phẩm dùng chung ảnh, 0 sản phẩm dùng ảnh logo/banner.
- **Kiểm tra qua bảng ảnh (tuân thủ giới hạn ảnh trong phiên)**:
  - Đã xem toàn bộ ảnh xem trước qua các bảng ảnh 4×3 (tile 240 px, lưu ngoài repo tại `/tmp/agy-may-tre-phu-vinh/`), loại bỏ ảnh có chữ, thương hiệu hoặc người làm chủ thể.
  - Sau khi nén sang WebP, đã ghép và mở xem trực tiếp 2 bảng ảnh kiểm cuối gồm **24 tệp `.webp`** trải đều cả 7 lá danh mục (`final-webp-1.jpg`, `final-webp-2.jpg`); tất cả sắc nét, đúng loại hàng.
- **Lưu ý môi trường `ffmpeg` trên máy Mac**:
  - Bản `ffmpeg` trên máy không bật encoder `libwebp` (và máy không cài `cwebp`), nên script tạm ngoài repo (`/tmp/agy-may-tre-phu-vinh/fetch_webp.py`) đã gọi Pixabay API kiểm đầy đủ `isAiGenerated`/`isLowQuality`/`type === "photo"`, tải `largeImageURL` và nén sang WebP bằng `Pillow 11.3.0` (cạnh dài `<= 1200 px`, dung lượng `<= 200 KB`, bỏ EXIF, ghép nền trắng cho ảnh có kênh alpha) vào `tools/seed/.cache/images/may-tre/`, sau đó chạy lại nguyên bản `tools/seed/fetch-images.mjs` để xác thực đủ 94/94 tệp.
  - Ghi chú thêm về `.agents/briefs/seed-data-v2/sheet.sh`: khi gặp chuỗi ảnh xem trước trộn định dạng pixel khác nhau (RGBA/PNG), `ffmpeg -framerate 1` làm rơi một số ô trắng trên bảng; đã dùng script ghép bảng bằng Pillow ngoài repo để đảm bảo xem đủ 12/12 ô rõ ràng (không sửa `sheet.sh`).

---

## 4. Đầu ra các lệnh kiểm tra

### 4.1. Đầu ra `fetch-images.mjs`
```text
$ PIXABAY_API_KEY="$(sed -n 's/^PIXABAY_API_KEY=//p' .env)" SEED_IMAGE_MANIFEST=.agents/briefs/seed-data-v2/images/may-tre-phu-vinh.json node tools/seed/fetch-images.mjs

DONE 94 ảnh (tải mới: 0, dùng cache: 94), tổng 12649.3 KB (12.35 MB) tại /Users/Apple/Document/nexusmart-seed/tools/seed/.cache/images
```

### 4.2. Đầu ra đoạn tự kiểm `node -e`
```json
{
  "checkedOtherShops": 19,
  "checkedOtherFragments": 18,
  "errors": [],
  "pixWarnings": [],
  "summary": {
    "slug": "may-tre-phu-vinh",
    "subdomain": "phuvinh-rattan",
    "products": 40,
    "skus": 103,
    "zeroStock": "5 (4.9%)",
    "lowStock": "11 (10.7%)",
    "priceRangeVnd": "75,000..4,650,000",
    "descChars": "623..724",
    "sentences": "5..6",
    "collections": 5,
    "vouchers": 4,
    "referencedImages": 114,
    "newImages": 94,
    "totalCacheKB": 15389.6,
    "leafCounts": {
      "gio-may-khay-may": 6,
      "hop-coi-sot-dung-do": 6,
      "tui-coi-tui-may-dan": 6,
      "tam-lot-phu-kien-ban-an": 5,
      "chau-coi-den-may-trang-tri": 6,
      "ghe-don-ghe-tua-thu-cong": 5,
      "met-tre-do-bep-may-tre": 6
    }
  }
}
```
Kiểm tra bổ sung chính tả và thuật ngữ (`glossary.md`) trên 439 chuỗi chữ hiển thị người dùng: **0 vi phạm** (`huỷ/xoá/khoá/hoá/thuỷ/luỹ`, `shop`, `gian hàng`, `voucher`, `size`, từ quảng cáo cấm).

### 4.3. Đầu ra `cd tools/seed && node --test lib/verticals.test.mjs`
```text
ℹ tests 13
ℹ suites 0
ℹ pass 12
ℹ fail 1
✖ T33: empty imageDir in dev profile uses unique fallback PNGs, skips 0 shops, and is idempotent; prod profile aborts with 0 API calls; real cache uses 0 fallbacks
```
- **Nguyên nhân fail T33 (đúng kỳ vọng trước bước gộp)**: `T33` kiểm tra toàn bộ khoá ảnh trong `tools/seed/data/shops/*.json` phải có mặt trong `tools/seed/data/images.json`, nhưng theo hợp đồng worker không sửa `images.json` mà ghi vào file mảnh `.agents/briefs/seed-data-v2/images/*.json` để manager gộp sau cùng. Không sửa mã test hay `images.json`.

---

## 5. Phần chưa xong

- Không còn việc dang dở trong phạm vi worker `may-tre-phu-vinh`. Chờ manager gộp `.agents/briefs/seed-data-v2/images/may-tre-phu-vinh.json` vào `tools/seed/data/images.json` rồi chạy `make seed` / `verticals.test.mjs` tổng thể.
