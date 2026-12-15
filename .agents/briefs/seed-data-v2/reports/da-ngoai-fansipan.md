# Báo cáo worker `da-ngoai-fansipan` (`seed-data-v2`)

Worktree: `/Users/Apple/Document/nexusmart-seed` (nhánh `feat/seed-data-v2`). Không commit, không chạy `make up/seed/e2e`, không sửa `tools/seed/data/images.json` hay bất kỳ tệp nào ngoài phạm vi được giao.

## 1. Tóm tắt đã làm

| Hạng mục | Giá trị |
| --- | --- |
| Tệp dữ liệu cửa hàng | `tools/seed/data/shops/da-ngoai-fansipan.json` |
| Tệp mảnh ảnh | `.agents/briefs/seed-data-v2/images/da-ngoai-fansipan.json` |
| Tên cửa hàng / `slug` / `email_local` | Dã Ngoại Fansipan · `da-ngoai-fansipan` |
| `subdomain` | `fansipan-outdoor` |
| Người bán & SĐT | Trần Mạnh Hùng · `0357428196` (duy nhất toàn repo) |
| Địa chỉ lấy hàng (tra API hành chính 2025) | `Số 46 đường Fansipan`, `Phường Sa Pa` (mã `03006`, `cod_supported: true`), `Tỉnh Lào Cai` (mã `15`) |
| Mẫu giao diện (`template_key`) | `sport-active` (bảng màu rừng thông tối `#101916` / `#192622`, chữ `#F1F5F3`, nhấn cam lửa trại `#F2992E`) |
| Độ tương phản WCAG | `text/bg = 16.28:1`, `text/surface = 14.23:1`, `accentText/accent = 7.99:1` (đạt AA/AAA) |
| Sản phẩm | **40 SP** mới (mô tả 601–723 ký tự, 5–6 câu, đủ thông số, cách dùng, bảo quản) |
| SKU | **112 SKU** (hết hàng `stock=0`: 6 = **5,4%**; tồn `1–5`: 11 = **9,8%**; mọi giá chia hết 1.000₫) |
| Bộ sưu tập | **5 bộ sưu tập** (6–12 SP/bộ, phủ toàn bộ 40 SP) |
| Mã giảm giá | **3 mã** (`FANSIPAN10`, `TREKKING40`, `CAMTRAI100` — duy nhất toàn repo) |
| Ảnh mới (`da-ngoai/*`) | **114 ảnh Pixabay** (`da-ngoai/logo`, `da-ngoai/banner` + 112 ảnh cho 40 SP; 2–3 ảnh/SP; 0 trùng lặp ID hay dùng chung giữa các SP) |

### Chi tiết triển khai & tuân thủ chất lượng

- **Dữ liệu sản phẩm & câu chữ:** Toàn bộ 40 sản phẩm đều là hàng của cửa hàng, không thương hiệu thật/nhãn hiệu đăng ký, không từ khóa cấm trong `tools/seed/data/banned-keywords.json`, không khẳng định y tế, đúng chuẩn thuật ngữ trong `.agents/briefs/thuat-ngu-chuan/glossary.md` và giữ đúng tiền tố nhãn `Cửa hàng mẫu minh hoạ nền tảng NexusMart.` ở `description`, `announcement_text`, `hero`, `story` và `seo`.
- **Bộ sưu tập (5 bộ):**
  1. `leu-trai-va-giac-ngu-ngoai-troi` (7 SP)
  2. `bep-da-ngoai-va-chieu-sang` (8 SP)
  3. `ba-lo-va-phu-kien-leo-nui` (9 SP)
  4. `cap-nuoc-va-do-uong-da-ngoai` (6 SP)
  5. `yoga-va-the-hinh-tai-nha` (12 SP)
- **Kiểm duyệt ảnh trực quan & ngân sách phiên:**
  - Không mở trực tiếp tệp gốc trong `tools/seed/.cache/pixabay-preview/` hay tệp `.webp` cỡ lớn; toàn bộ việc chọn ảnh thực hiện qua bảng ảnh lưới 4×3 (ô 240 px, ~60–140 KB/bảng) lưu tại `/tmp/agy-da-ngoai-fansipan/`.
  - Loại bỏ toàn bộ ứng viên dính thương hiệu/logo (`PETZL`, `DORCY`, `Stanley`, `Gregory`, `Herschel`, `Klean Kanteen`, `Manduka`, `Rogue`, `Nike`...), dính chữ hoặc lấy người làm chủ thể.
  - Ghi ngay vào `tools/seed/data/shops/da-ngoai-fansipan.json` và `.agents/briefs/seed-data-v2/images/da-ngoai-fansipan.json` ngay sau từng nhóm sản phẩm chọn xong.
  - Sau khi tải `.webp` về `tools/seed/.cache/images/da-ngoai/`, ghép ngẫu nhiên **24 tệp `.webp`** trải đều cả 10 danh mục cùng `logo` và `banner` thành 2 bảng ảnh kiểm cuối (`final_webp_check_1.jpg` 116 KB, `final_webp_check_2.jpg` 109 KB) và mở xem trực tiếp: cả 24 ảnh sắc nét, đúng sản phẩm, không lỗi nén hay watermark.

---

## 2. Bảng lá danh mục cấp 3 → số sản phẩm

Toàn bộ 40 sản phẩm trải đều trên đủ **10/10 lá cấp 3** gợi ý cho `da-ngoai-fansipan` trong `.agents/briefs/seed-data-v2/leaves.md`:

| Lá danh mục (`category_slug`) | Tên danh mục | Số SP |
| --- | --- | ---: |
| `ta-tay-dung-cu-the-hinh` | Tạ tay & Dụng cụ thể hình | 6 |
| `gay-trekking-phu-kien-leo-nui` | Gậy trekking & Phụ kiện leo núi | 5 |
| `leu-bat-cam-trai` | Lều & Bạt cắm trại | 4 |
| `ban-ghe-bep-da-ngoai` | Bàn ghế & Bếp dã ngoại | 4 |
| `den-pin-den-cam-trai` | Đèn pin & Đèn cắm trại | 4 |
| `ba-lo-leo-nui` | Ba lô leo núi & Dã ngoại | 4 |
| `binh-nuoc-tui-chong-nuoc` | Bình nước & Túi chống nước | 4 |
| `day-khang-luc-day-nhay` | Dây kháng lực & Dây nhảy | 4 |
| `tui-ngu-tham-cach-nhiet` | Túi ngủ & Thảm cách nhiệt | 3 |
| `tham-yoga-gach-tap` | Thảm tập Yoga & Gạch tập | 2 |
| **Tổng** | **10 lá cấp 3** | **40** |

---

## 3. Lệnh kiểm đã chạy và đầu ra

### 3.1. Tải ảnh & xác minh `fetch-images.mjs`

**Lưu ý môi trường cho manager:**
1. Trên máy dev, `/opt/homebrew/bin/ffmpeg` không có encoder `libwebp` (và chưa cài `cwebp`), nên `tools/seed/fetch-images.mjs` không thể tự mã hóa tệp chưa có trong cache. Không sửa `tools/seed/fetch-images.mjs` (ngoài phạm vi); worker gọi trực tiếp `resolveDownloadUrl` + `fetchImageBytesWithRetry` + `runFetchQueue` từ `fetch-images.mjs` (đảm bảo kiểm `isAiGenerated === false`, `isLowQuality === false`, `type === "photo"` và tải `largeImageURL`), nén WebP bằng Python Pillow theo đúng bảng cấu hình kích thước/chất lượng (`<= 1200px`, `<= 200 KB`, xóa EXIF) vào `tools/seed/.cache/images/da-ngoai/`, đạt `Finished: fetched=114, failed=0`, sau đó chạy lại đúng lệnh `fetch-images.mjs` để xác minh:

```text
$ PIXABAY_API_KEY="$(sed -n 's/^PIXABAY_API_KEY=//p' .env)" SEED_IMAGE_MANIFEST=.agents/briefs/seed-data-v2/images/da-ngoai-fansipan.json node tools/seed/fetch-images.mjs

DONE 114 ảnh (tải mới: 0, dùng cache: 114), tổng 12345.3 KB (12.06 MB) tại /Users/Apple/Document/nexusmart-seed/tools/seed/.cache/images
```

2. **Lưu ý nhỏ về `.agents/briefs/seed-data-v2/sheet.sh`:** Khi danh sách 12 ID đầu vào có chứa ảnh xem trước hệ màu `RGBA` (ví dụ Pixabay `#2572573`), lệnh `ffmpeg -i "$tmp/%02d.png" -vf "tile=4x3..."` trong `sheet.sh` khởi tạo lại filtergraph khi đổi pixel format (`rgb24` → `rgba` → `rgb24`) và làm rớt các khung hình đứng trước khiến vị trí ô lệch ID. Worker không sửa `sheet.sh` (ngoài phạm vi), đã dùng script tạo bảng ảnh Pillow riêng tại `/tmp/agy-da-ngoai-fansipan/pil_sheet.py` (chuyển đồng nhất sang `RGB` và in nhãn `#id` ngay dưới mỗi ô) và đã kiểm đối chiếu lại toàn bộ ảnh đã chọn.

### 3.2. Tự kiểm toàn diện (`validate.mjs --check-cache`)

Kiểm tra: JSON hợp lệ, đúng 40 SP, trùng lặp `key`/`slug`/`sku_code`/mã voucher/SĐT/`subdomain` trên toàn bộ `tools/seed/data/shops/*.json`, `web/src/data/products.ts`, `web/src/data/vouchers.ts`, 100% `category_slug` là lá cấp 3 trong `tools/seed/data/categories.json`, đủ 114 khoá ảnh trong mảnh ảnh và tệp `.webp` <= 200 KB trong `tools/seed/.cache/images/`, 0 SP dùng ảnh logo/banner, 0 hai SP chung ảnh hoặc Pixabay ID, 0 khoá ảnh thừa trong mảnh, giá chia hết 1.000, `stock` & `weight_grams` nguyên hợp lệ, đồng nhất bộ khoá `attributes` trong từng SP, 0 từ khóa cấm (`banned-keywords.json`), 0 lỗi `validateSiteTemplateJson` (`web/src/features/site/templateValidator.ts`), độ tương phản AA >= 4.5:1.

```text
$ node --experimental-strip-types /tmp/agy-da-ngoai-fansipan/validate.mjs --check-cache

=== da-ngoai-fansipan (fansipan-outdoor, template=sport-active) ===
Products: 40, SKUs: 112 (stock=0: 6 [5.4%], stock 1..5: 11 [9.8%])
Collections: 5, Vouchers: 3, Manifest images: 114
Contrast: text/bg=16.28:1, text/surface=14.23:1, accentText/accent=7.99:1
Leaves (10): {
  'leu-bat-cam-trai': 4,
  'tui-ngu-tham-cach-nhiet': 3,
  'ban-ghe-bep-da-ngoai': 4,
  'den-pin-den-cam-trai': 4,
  'ba-lo-leo-nui': 4,
  'gay-trekking-phu-kien-leo-nui': 5,
  'binh-nuoc-tui-chong-nuoc': 4,
  'tham-yoga-gach-tap': 2,
  'day-khang-luc-day-nhay': 4,
  'ta-tay-dung-cu-the-hinh': 6
}
TOTAL ERRORS: 0
ALL SELF-CHECKS PASSED!
```

*(Ghi chú: Hai cảnh báo chuỗi con ban đầu ở script regex là từ tiếng Việt hợp lệ như "thoáng/thoát/khoác" và slug ASCII `yoga-va-the-hinh-tai-nha`; kiểm lại bằng biên chữ cái Unicode xác nhận 0 lỗi chính tả dấu hay từ ngữ cấm theo `glossary.md`.)*

### 3.3. Unit test `tools/seed/lib/verticals.test.mjs`

```text
$ cd tools/seed && node --test lib/verticals.test.mjs

ℹ tests 13
ℹ suites 0
ℹ pass 12
ℹ fail 1
✖ failing tests:
✖ T33: empty imageDir in dev profile uses unique fallback PNGs, skips 0 shops, and is idempotent; prod profile aborts with 0 API calls; real cache uses 0 fallbacks
```

`T33` fail đúng như dự kiến trước bước hợp nhất vì bài test kiểm tra toàn bộ khóa ảnh của mọi cửa hàng trong `tools/seed/data/shops/*.json` phải có mặt trong `tools/seed/data/images.json`, trong khi worker chỉ ghi vào mảnh `.agents/briefs/seed-data-v2/images/*.json` để manager gộp sau.

---

## 4. Phần chưa xong

Không có. Đã hoàn thiện đủ dữ liệu cửa hàng, mảnh ảnh, cache `.webp`, tự kiểm và báo cáo.
