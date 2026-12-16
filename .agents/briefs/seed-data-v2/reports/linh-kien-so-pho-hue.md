# Báo cáo Worker `linh-kien-so-pho-hue` — `seed-data-v2`

- **Phạm vi phụ trách**: 1 shop cũ `linh-kien-so-pho-hue` trong worktree `/Users/Apple/Document/nexusmart-seed` (không đụng `/Users/Apple/Document/nexusmart`).
- **Tệp đã sửa / tạo**:
  - `tools/seed/data/shops/linh-kien-so-pho-hue.json` (cập nhật)
  - `.agents/briefs/seed-data-v2/images/linh-kien-so-pho-hue.json` (tạo mới — 92 khoá ảnh mới)
  - `tools/seed/.cache/images/linh-kien/*.webp` (tải và nén 92 tệp WebP mới)
  - `.agents/briefs/seed-data-v2/reports/linh-kien-so-pho-hue.md` (báo cáo này)
- **Không sửa**: `tools/seed/data/images.json`, `tools/seed/data/categories.json`, các shop khác hoặc mã nguồn; không commit; không chạy `make up`/`make seed`/`make e2e`.

---

## 1. Phần đã làm

- **Đổi `subdomain`**: `linh-kien-so-pho-hue` → `phohue-tech` (theo bảng mục 1 hợp đồng).
- **Giữ nguyên khoá idempotent**: `slug` (`linh-kien-so-pho-hue`), `name`, `seller` (`Phạm Đức Anh`, `0983146720`, `email_local: "linh-kien-so-pho-hue"`), `pickup_address` (`Số 214 Phố Huế`, `Phường Hai Bà Trưng`, `Thành phố Hà Nội`), `logo_image` (`linh-kien/logo`), `banner_image` (`linh-kien/banner`), toàn bộ **10 `key` SP cũ**, **21 `sku_code` cũ**, **2 slug bộ sưu tập cũ** (`am-thanh-bluetooth-va-thu-am`, `sac-nhanh-usb-c-va-ban-lam-viec`) và **2 mã voucher cũ** (`PHOHUE10`, `SOHANOI35`).
- **Nâng chuẩn toàn bộ 10 sản phẩm cũ**:
  - Chuyển `category_slug` từ cấp 2 (`thiet-bi-am-thanh`, `phu-kien-dien-thoai-may-tinh`) sang đúng 9 lá cấp 3 hợp lệ trong `leaves.md`.
  - Mở rộng mô tả từ ~430–485 ký tự lên **730–787 ký tự** (6 câu/SP), đầy đủ thông số kỹ thuật có đơn vị, cách dùng, bảo quản và bảo hành.
  - Sửa ảnh SP cũ chưa đạt chuẩn:
    - `tai-nghe-chup-tai-bluetooth-chong-on`: thay `linh-kien/tai-nghe-chup-den` (trùng Pixabay ID `#8210087` với `linh-kien/logo`) bằng `linh-kien/tai-nghe-chup-anc-den` (`#2789078`), thay `linh-kien/tai-nghe-chup-bac` (lộ chữ `SONY` trên củ tai) bằng `linh-kien/tai-nghe-chup-anc-bac` (`#5064411`, đồng bộ màu/thuộc tính SKU `LKS-TN01-BAC` sang `Ánh đồng xám`).
    - `de-sac-khong-day-chuan-qi-15w-sieu-mong`: bổ sung ảnh thứ 2 `linh-kien/de-sac-qi-den-2` (`#4721549`) cho đủ 2 ảnh và gán cho SKU `LKS-QI08-COMBO`.
    - `ke-nang-man-hinh-va-sap-xep-ban-lam-viec`: thay `linh-kien/ban-may-tinh-nhom` (ảnh cũ chỉ là laptop đóng trên bàn kính, không có kệ màn hình) bằng `linh-kien/ke-nang-man-hinh-go-2` (`#1834328`), gán cho SKU `LKS-KN09-100`.
- **Thêm 30 sản phẩm mới → đủ 40 SP, 95 SKU**:
  - Trải đều toàn bộ **9 lá cấp 3** của ngành (4–5 SP/lá).
  - Dải giá bán lẻ thực tế: **85.000₫ – 3.490.000₫** (100% nguyên, chia hết cho 1.000).
  - Phân bố tồn kho: `stock = 0` có **5 SKU (5,3%)**; `stock = 1..5` có **11 SKU (11,6%)**.
  - Mô tả toàn bộ 40 SP: **677–803 ký tự**, **6 câu/SP**; không chứa thương hiệu thật, không quảng cáo phóng đại, không từ khoá cấm, chuẩn chính tả và thuật ngữ `glossary.md`.
- **Bộ sưu tập (5 bộ, 9–10 SP/bộ)**: giữ 2 bộ cũ (`am-thanh-bluetooth-va-thu-am`, `sac-nhanh-usb-c-va-ban-lam-viec`), thêm 3 bộ mới (`phim-chuot-va-goc-may-tinh`, `luu-tru-du-lieu-va-ket-noi`, `di-dong-gon-nhe-moi-ngay`), phủ đủ 40/40 SP.
- **Mã giảm giá (4 mã)**: giữ `PHOHUE10`, `SOHANOI35`; thêm `PHOHUETECH80` (giảm 80.000₫ đơn từ 950.000₫) và `AMTHANH12` (giảm 12% tối đa 150.000₫ đơn từ 1.200.000₫).
- **Cấu hình website (`site.config`)**: cập nhật `lks-featured` với 8 `product_keys` tiêu biểu (kết hợp SP cũ và mới), cập nhật văn bản hero, banner, story, catalog và SEO khớp danh mục 40 SP / 9 nhóm sản phẩm, giữ nhãn `Cửa hàng mẫu minh hoạ nền tảng NexusMart.` và `Ảnh minh hoạ: Pixabay.`.

---

## 2. Bảng lá danh mục cấp 3 → số sản phẩm (40 SP — 9 lá)

| Lá danh mục cấp 3 (`category_slug`) | Tên danh mục | SP cũ | SP mới | Tổng SP |
| --- | --- | ---: | ---: | ---: |
| `cap-sac-cu-sac` | Cáp sạc & Củ sạc | 1 | 4 | **5** |
| `pin-sac-du-phong-de-sac` | Pin sạc dự phòng & Đế sạc | 2 | 2 | **4** |
| `ban-phim-chuot` | Bàn phím & Chuột máy tính | 1 | 4 | **5** |
| `bo-chuyen-doi-luu-tru` | Bộ chuyển đổi & Lưu trữ | 0 | 5 | **5** |
| `gia-do-den-ban-phu-kien` | Giá đỡ, đèn bàn & Phụ kiện máy tính | 2 | 3 | **5** |
| `tai-nghe-chup-tai` | Tai nghe chụp tai | 1 | 3 | **4** |
| `tai-nghe-nhet-tai-khong-day` | Tai nghe nhét tai không dây | 1 | 3 | **4** |
| `loa-di-dong-loa-de-ban` | Loa di động & Loa để bàn | 1 | 3 | **4** |
| `micro-phu-kien-thu-am` | Micro & Phụ kiện thu âm | 1 | 3 | **4** |
| **Tổng** | | **10** | **30** | **40** |

---

## 3. Thống kê ảnh mới & kiểm tra trực quan

- **Tổng khoá ảnh mới trong `.agents/briefs/seed-data-v2/images/linh-kien-so-pho-hue.json`**: **92 ảnh** (4 ảnh sửa/bổ sung cho SP cũ + 88 ảnh cho 30 SP mới), tổng **114 ảnh tham chiếu** toàn shop (22 ảnh cũ giữ lại từ `images.json` + 92 ảnh mới).
- **Không trùng lặp**: 0 khoá trùng và 0 Pixabay ID trùng với `tools/seed/data/images.json` và toàn bộ các file mảnh ảnh khác trong `.agents/briefs/seed-data-v2/images/`.
- **Kiểm tra bảng ảnh (tuân thủ giới hạn dung lượng ảnh trong phiên)**:
  - Không mở trực tiếp tệp lớn trong `pixabay-preview/` hay `.webp`; toàn bộ ảnh cũ và ảnh ứng viên Pixabay đều được xem qua bảng ảnh lưới 4×3 (240 px, ~60–140 KB/bảng) lưu tại `/tmp/agy-linh-kien-so-pho-hue/`.
  - Sau khi tải và nén WebP xong 92 ảnh mới, đã dựng 2 bảng ảnh kiểm tra cuối (`verify_webp_1.jpg` và `verify_webp_2.jpg`, gồm **24 tệp `.webp`** tiêu biểu trải đủ 9 lá danh mục) và mở xác nhận trực quan: tất cả đều đúng loại hàng, sáng nét, không logo thương hiệu, không watermark.
- **Ghi chú kỹ thuật môi trường**:
  - `/opt/homebrew/bin/ffmpeg` trên máy Mac hiện tại không biên dịch encoder `libwebp`; không sửa `tools/seed/fetch-images.mjs`, đã dùng script tạm ngoài repo (`/tmp/agy-linh-kien-so-pho-hue/fetch_webp.py`) gọi trực tiếp API Pixabay kiểm `isAiGenerated=false`, `isLowQuality=false`, `type="photo"`, tải `largeImageURL` và nén WebP bằng `Pillow 11.3.0` (`<= 1200 px`, `<= 200 KB`, xoá EXIF, ghép nền trắng cho alpha), sau đó chạy xác thực lại bằng chính `tools/seed/fetch-images.mjs`.
  - Khi thử `sheet.sh` với lô có xen ảnh preview PNG RGBA (ví dụ `#1766244`), `ffmpeg tile` bị reset bộ lọc khi đổi pixel format từ `rgb24` sang `rgba` làm rớt các ô trước đó; đã dùng script tạo bảng ảnh tương đương 4×3 240 px bằng `Pillow` ngoài repo (`/tmp/agy-linh-kien-so-pho-hue/psheet.py`) có in trực tiếp `#thứ_tự: <id>` trên từng ô để tránh tuyệt đối lệch ID.

---

## 4. Đầu ra các bước kiểm tra

### 4.1. `fetch-images.mjs` (xác thực 92 tệp WebP trong cache)
```text
$ PIXABAY_API_KEY="$(sed -n 's/^PIXABAY_API_KEY=//p' .env)" SEED_IMAGE_MANIFEST=.agents/briefs/seed-data-v2/images/linh-kien-so-pho-hue.json node tools/seed/fetch-images.mjs

DONE 92 ảnh (tải mới: 0, dùng cache: 92), tổng 4705.7 KB (4.60 MB) tại /Users/Apple/Document/nexusmart-seed/tools/seed/.cache/images
```

### 4.2. Đoạn tự kiểm `node -e` (đối chiếu 19 shop khác, `web/src/data/products.ts`, `categories.json`, `banned-keywords.json`, `images.json`, mảnh ảnh và cache `.webp`)
```json
{
  "checkedAgainstShops": 19,
  "products": 40,
  "skus": 95,
  "zeroStock": "5 (5.3%)",
  "lowStock": "11 (11.6%)",
  "priceRangeVnd": "85,000..3,490,000",
  "descChars": "677..803",
  "sentences": "6..6",
  "collections": 5,
  "vouchers": 4,
  "newImgsInFrag": 92,
  "totalReferencedImgs": 114,
  "cachedWebpVerified": 114,
  "maxWebpKB": "187.6",
  "leafCounts": {
    "tai-nghe-chup-tai": 4,
    "tai-nghe-nhet-tai-khong-day": 4,
    "loa-di-dong-loa-de-ban": 4,
    "micro-phu-kien-thu-am": 4,
    "ban-phim-chuot": 5,
    "cap-sac-cu-sac": 5,
    "pin-sac-du-phong-de-sac": 4,
    "gia-do-den-ban-phu-kien": 5,
    "bo-chuyen-doi-luu-tru": 5
  },
  "errors": [],
  "warnings": []
}
```

### 4.3. Kiểm tra `findMissingImageKeys` của `linh-kien-so-pho-hue` (khi gộp tạm mảnh ảnh vào `images.json` trong bộ nhớ)
```json
{
  "totalKeys": 114,
  "prodCheck": {
    "missingInManifest": [],
    "missingFiles": [],
    "fallbackKeys": [],
    "missing": []
  },
  "devCheck": {
    "missingInManifest": [],
    "missingFiles": [],
    "fallbackKeys": [],
    "missing": []
  }
}
```

### 4.4. `cd tools/seed && node --test lib/verticals.test.mjs`
- **Kết quả**: **12/13 pass**, **1 fail (`T33`)**.
- **Nguyên nhân fail `T33`**: test kiểm tra toàn bộ `tools/seed/data/shops/*.json` với `tools/seed/data/images.json` hiện chưa được manager gộp các file mảnh ảnh `.agents/briefs/seed-data-v2/images/*.json` (báo lỗi đầu tiên ở `bac-chau-khe` do các khoá `bac/*` đang nằm ở file mảnh riêng). Không sửa mã test hay `images.json` theo đúng hợp đồng.

---

## 5. Phần chưa xong / chờ manager

- Gộp `.agents/briefs/seed-data-v2/images/linh-kien-so-pho-hue.json` (cùng các file mảnh khác) vào `tools/seed/data/images.json`.
- Chạy lại `cd tools/seed && node --test lib/verticals.test.mjs`, commit và chạy `make seed` trên stack nghiệm thu.
