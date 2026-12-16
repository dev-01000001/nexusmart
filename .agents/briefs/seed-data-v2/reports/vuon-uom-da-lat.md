# Báo cáo worker `vuon-uom-da-lat` (`seed-data-v2`)

Worktree: `/Users/Apple/Document/nexusmart-seed` (nhánh `feat/seed-data-v2`). Không commit, không chạy `make up/seed/e2e`, không sửa `tools/seed/data/images.json` hay bất kỳ file nào ngoài phạm vi được giao.

## 1. Tóm tắt đã làm

| Hạng mục | Chi tiết |
| --- | --- |
| File dữ liệu shop | `tools/seed/data/shops/vuon-uom-da-lat.json` |
| File mảnh ảnh | `.agents/briefs/seed-data-v2/images/vuon-uom-da-lat.json` |
| Tên cửa hàng / `slug` / `subdomain` | **Vườn Ươm Đà Lạt** · `vuon-uom-da-lat` · `dalat-garden` |
| Tài khoản người bán | `Phạm Thị Minh Châu` · `vuon-uom-da-lat@shop-mau.nexusmart.invalid` · SĐT `0394816257` (duy nhất toàn repo) |
| Địa chỉ lấy hàng (hành chính 2025) | `Tỉnh Lâm Đồng` (mã `68`) / `Phường Lâm Viên - Đà Lạt` (mã `24778`), `Số 48 đường Thái Phiên` (tra qua `http://localhost:48080/api/v1/shipping/provinces/68/wards`) |
| Mẫu website (`site.template_key`) | `minimal-fashion` (chép cấu trúc từ `may-tre-phu-vinh.json`, viết mới toàn bộ chữ và bảng màu xanh vườn Đà Lạt) |
| Số sản phẩm | **40 sản phẩm** (trải đều 6/6 lá cấp 3 của ngành) |
| Số SKU | **105 SKU** (tiền tố `VUD-*`; hết hàng `stock = 0`: **5 SKU = 4,8%**; tồn thấp `1–5`: **10 SKU = 9,5%**) |
| Độ dài mô tả | 624–746 ký tự (4–6 câu mỗi sản phẩm), đầy đủ thông số + đơn vị, cách trồng/dùng và bảo quản |
| Số bộ sưu tập | **5 bộ sưu tập** (7–12 sản phẩm/bộ, phủ đủ 40/40 sản phẩm) |
| Số mã giảm giá | **3 mã giảm giá** (`VUONUOM10`, `SENDA25`, `LAMVUON50`, duy nhất toàn repo) |
| Số ảnh mới | **122 khóa ảnh** (`vuon-uom/logo`, `vuon-uom/banner` và 120 ảnh sản phẩm — đúng 3 ảnh riêng cho mỗi sản phẩm, không trùng Pixabay ID, không dùng logo/banner cho sản phẩm) |
| Tương phản màu (`theme`) | Chữ/nền `#18241C`/`#F5F7F2` = **14.89:1**; chữ/bề mặt `#18241C`/`#FFFFFF` = **16.06:1**; chữ nhấn/màu nhấn `#FFFFFF`/`#1F5B3B` = **8.02:1** (vượt chuẩn AA/AAA) |

### Quy trình chọn và kiểm tra ảnh (tuân thủ giới hạn ảnh trong phiên)

- Tìm ảnh xem trước bằng `node tools/seed/pixabay-search.mjs`, **không mở trực tiếp** tệp trong `tools/seed/.cache/pixabay-preview/` hay `.webp` cỡ lớn; toàn bộ quá trình chọn ảnh thực hiện qua bảng ảnh lưới 4×3 (240 px, ~70–120 KB/bảng) tạo bởi `.agents/briefs/seed-data-v2/sheet.sh` đặt tại `/tmp/agy-vuon-uom-da-lat/`.
- Lưu ý nhỏ khi dùng `sheet.sh`: khi danh sách ID có ảnh xem trước định dạng `rgba`, bộ lọc `tile=4x3` của `ffmpeg` bị đặt lại chỉ số khung hình (đã phát hiện ở `orchid` và `lavender`, lọc loại ảnh `rgba` trước khi dựng bảng để bảo đảm đúng thứ tự đọc 1–1 và đã sửa lại 3 ảnh `vuon-uom/lan-ho-diep-*` cho khớp ảnh đã xem).
- Ghi liên tục vào `.agents/briefs/seed-data-v2/images/vuon-uom-da-lat.json` và `tools/seed/data/shops/vuon-uom-da-lat.json` theo từng đợt ngay sau khi chọn ảnh.
- Sau khi tải 122 ảnh WebP về `tools/seed/.cache/images/vuon-uom/`, đã ghép **toàn bộ 122 tệp `.webp`** thành 11 bảng ảnh kiểm tra (`v_01.jpg`–`v_11.jpg`, 240 px) và mở xem trực quan toàn bộ 122/122 ảnh: đúng loại hàng, sáng rõ, không logo/thương hiệu, không chữ/watermark, không lấy người làm chủ thể.

---

## 2. Bảng lá danh mục cấp 3 → số sản phẩm

| Lá danh mục (`category_slug`) | Tên danh mục lá | Số SP |
| --- | --- | ---: |
| `cay-canh-noi-that` | Cây cảnh nội thất | 8 |
| `sen-da-xuong-rong` | Sen đá & Xương rồng | 7 |
| `chau-cay-khay-trong` | Chậu cây & Khay trồng | 7 |
| `hat-giong-cay-giong` | Hạt giống & Cây giống | 6 |
| `dat-trong-phan-bon` | Đất trồng & Phân bón | 6 |
| `dung-cu-lam-vuon` | Dụng cụ làm vườn | 6 |
| **Tổng** | **6/6 lá gợi ý trong `leaves.md`** | **40** |

---

## 3. Lệnh kiểm đã chạy và kết quả

### 3.1. Tải ảnh và kiểm cache (`fetch-images.mjs`)

**Lưu ý môi trường máy dev (giống báo cáo W08):** `/opt/homebrew/bin/ffmpeg` (`ffmpeg 9.0.1`) trên máy không biên dịch kèm encoder `libwebp` (`Unknown encoder 'libwebp'`). Không sửa `tools/seed/fetch-images.mjs`; đã tải toàn bộ 122 ảnh gốc `largeImageURL` thông qua chính các hàm `resolveDownloadUrl`, `fetchImageBytesWithRetry`, `runFetchQueue` nhập từ `tools/seed/fetch-images.mjs` (giữ nguyên kiểm tra `isAiGenerated === false`, `isLowQuality === false`, `type === "photo"`), nén sang WebP bằng `/usr/bin/python3` Pillow (`11.3.0`, xóa EXIF, theo đúng bảng profile `<= 1200px`, `<= 200 KB`) vào `tools/seed/.cache/images/vuon-uom/*.webp`, sau đó chạy lại đúng lệnh `fetch-images.mjs` để xác minh:

```text
$ PIXABAY_API_KEY="$(sed -n 's/^PIXABAY_API_KEY=//p' .env)" SEED_IMAGE_MANIFEST=.agents/briefs/seed-data-v2/images/vuon-uom-da-lat.json node tools/seed/fetch-images.mjs

DONE 122 ảnh (tải mới: 0, dùng cache: 122), tổng 11640.8 KB (11.37 MB) tại /Users/Apple/Document/nexusmart-seed/tools/seed/.cache/images
```

### 3.2. Tự kiểm toàn diện (`node --experimental-strip-types --no-warnings -e`)

Kiểm tra đầy đủ: JSON hợp lệ, đúng 40 SP, tính duy nhất toàn repo của `key`/`slug`/`sku_code`/mã giảm giá/SĐT/`subdomain`/khóa ảnh (so với toàn bộ `tools/seed/data/shops/*.json`, `tools/seed/data/activity.json`, `web/src/data/{products,vouchers}.ts`, `tools/seed/data/images.json` và các mảnh ảnh khác), 100% `category_slug` là lá cấp 3 trong `categories.json`, địa chỉ lấy hàng khớp `vn_admin_2025.json.gz`, 122/122 tệp `.webp` tồn tại và `<= 200 KB`, 0 ảnh dùng chung giữa các SP hay trùng logo/banner (cả khóa ảnh lẫn Pixabay ID), giá chia hết 1.000, `stock`/`weight_grams` nguyên hợp lệ, đồng nhất bộ khóa `attributes` giữa các SKU cùng SP, 0 từ khóa cấm (`banned-keywords.json`), 0 lỗi `validateSiteTemplateJson` (`web/src/features/site/templateValidator.ts`), độ tương phản AA/AAA, chuẩn câu chữ theo `glossary.md`.

```text
=== vuon-uom-da-lat (dalat-garden, template=minimal-fashion) ===
Products: 40, SKUs: 105 (zero=5 [4.8%], low=10 [9.5%])
Collections: 5, Vouchers: 3, Image keys: 122 (all cached .webp <= 200 KB)
Desc length: 624..746 chars; Sentences: 4..6
Contrast: text/bg=14.89:1, text/surface=16.06:1, accentText/accent=8.02:1
Leaves: {
  'cay-canh-noi-that': 8,
  'sen-da-xuong-rong': 7,
  'chau-cay-khay-trong': 7,
  'hat-giong-cay-giong': 6,
  'dat-trong-phan-bon': 6,
  'dung-cu-lam-vuon': 6
}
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

Bài test duy nhất đỏ là `T33` (`AssertionError: dev check failed for bac-chau-khe`) vì `T33` kiểm tra tất cả file trong `tools/seed/data/shops/*.json` đối chiếu với `tools/seed/data/images.json` trước khi manager gộp các mảnh ảnh trong `.agents/briefs/seed-data-v2/images/*.json` vào `images.json`. Không sửa mã kiểm thử theo đúng phạm vi worker.

---

## 4. Phần chưa xong / lưu ý bàn giao cho manager

- Không có phần việc dang dở trong phạm vi shop `vuon-uom-da-lat`.
- Khi manager gộp `.agents/briefs/seed-data-v2/images/vuon-uom-da-lat.json` vào `tools/seed/data/images.json`, toàn bộ 122 tệp `.webp` tương ứng đã sẵn sàng trong `tools/seed/.cache/images/vuon-uom/`.
- Chưa commit, chưa chạy `make up/seed/e2e`.
