# Báo cáo worker `nhac-cu-ben-thanh` (`seed-data-v2`)

Worktree: `/Users/Apple/Document/nexusmart-seed` (nhánh `feat/seed-data-v2`). Không commit, không chạy `make up/seed/e2e`, không sửa `tools/seed/data/images.json`, `tools/seed/data/categories.json` hay bất kỳ tệp nào ngoài phạm vi được giao.

## 1. Tóm tắt đã làm

| Hạng mục | Chi tiết (`nhac-cu-ben-thanh`) |
| --- | --- |
| Tệp cửa hàng | `tools/seed/data/shops/nhac-cu-ben-thanh.json` |
| Tệp mảnh ảnh | `.agents/briefs/seed-data-v2/images/nhac-cu-ben-thanh.json` |
| Tên cửa hàng / Subdomain | **Nhạc Cụ Bến Thành** · `benthanh-music` |
| Người bán / SĐT | `Trần Quốc Huy` · `0937482615` (`email_local`: `nhac-cu-ben-thanh`) |
| Địa chỉ lấy hàng (2025) | `Số 142 đường Lê Lai`, `Phường Bến Thành` (mã `26743`), `Thành phố Hồ Chí Minh` (tra qua `localhost:48080/api/v1/shipping/provinces/79/wards`) |
| Mẫu website (`template_key`) | `craft-atelier` (chép cấu trúc schema v2 chuẩn của `craft-atelier`, viết mới toàn bộ nội dung và màu thương hiệu gỗ ấm) |
| Độ tương phản màu (WCAG AA) | `text/bg = 15.72:1`, `text/surface = 17.38:1`, `accentText/accent = 8.29:1` (`#1F1915` trên `#F7F3EC`/`#FFFFFF`; `#FFFFFF` trên `#7A3E1D`) |
| Sản phẩm | **40 SP** mới (mô tả 651–816 ký tự, 4–7 câu, không thương hiệu thật, không từ khóa cấm) |
| SKU | **95 SKU** (tiền tố `NBT-*`; hết hàng `0`: **5** = 5,3%; tồn `1–5`: **12** = 12,6%; giá chia hết 1.000₫) |
| Bộ sưu tập | **5 bộ sưu tập** (6–10 SP/bộ, bao phủ đủ 40 SP) |
| Mã giảm giá | **3 mã** (`BENTHANH10`, `NHACCU50`, `GUITAR200`) |
| Ảnh mới (`nhac-cu/*`) | **114 ảnh** (`nhac-cu/logo`, `nhac-cu/banner` + 112 ảnh cho 40 SP, 2–3 ảnh/SP, 0 ảnh trùng giữa các SP hoặc trùng logo/banner) |

### Quy trình kiểm ảnh trực quan (tuân thủ giới hạn ảnh trong phiên)

- Toàn bộ 114 ảnh được tìm qua `node tools/seed/pixabay-search.mjs`, lọc bỏ ảnh đen trắng/thương hiệu/người làm chủ thể rồi ghép thành **bảng ảnh 4×3 (240 px)** bằng `.agents/briefs/seed-data-v2/sheet.sh` đặt tại `/tmp/agy-nhac-cu-ben-thanh/` trước khi chọn (không mở trực tiếp ảnh lớn trong `pixabay-preview/`).
- Sau khi tải và nén toàn bộ 114 tệp `.webp` vào `tools/seed/.cache/images/nhac-cu/`, đã ghép 24 tệp `.webp` đại diện (`logo`, `banner` và sản phẩm đủ 10 lá danh mục) thành 2 bảng ảnh `/tmp/agy-nhac-cu-ben-thanh/webp_verify_1.jpg` (93 KB) và `webp_verify_2.jpg` (89 KB) để kiểm tra lại: 100% ảnh đúng loại hàng, đúng hướng, sáng rõ, không logo thương hiệu hay watermark.

---

## 2. Bảng lá danh mục cấp 3 → số sản phẩm (10 lá, 40 SP)

| Lá danh mục (`category_slug`) | Tên danh mục | Số SP |
| --- | --- | ---: |
| `dan-guitar` | Đàn Guitar | 7 |
| `trong-cajon-bo-go` | Trống Cajon & Bộ gõ | 7 |
| `dan-phim-melodica` | Đàn phím & Melodica | 5 |
| `sao-truc-tieu` | Sáo trúc & Tiêu | 5 |
| `day-dan-phim-gay` | Dây đàn & Phím gảy | 4 |
| `dan-ukulele` | Đàn Ukulele | 3 |
| `capo-may-len-day` | Capo & Máy lên dây | 3 |
| `bao-dan-gia-do-nhac-cu` | Bao đàn & Giá đỡ nhạc cụ | 3 |
| `ken-harmonica` | Kèn Harmonica | 2 |
| `dan-kalimba` | Đàn Kalimba | 1 |
| **Tổng** | | **40** |

*(Ghi chú phân bổ: theo mục 5 hợp đồng, ảnh Pixabay không dính logo cho `dan-kalimba` và `ken-harmonica` ít hơn các nhóm nhạc cụ khác nên phân bổ lần lượt 1 SP và 2 SP với ảnh sạch 100%, chuyển các suất còn lại sang các lá cùng ngành có nguồn ảnh sạch phong phú hơn để đủ 40 SP chất lượng đồng đều trên đủ 10 lá.)*

---

## 3. Lệnh kiểm đã chạy và đầu ra

### 3.1. Tải ảnh và xác minh bằng `fetch-images.mjs`

**Lưu ý môi trường máy dev:** `ffmpeg` bản Homebrew hiện tại trên máy thiếu encoder `libwebp` (và máy chưa có `cwebp`). Không sửa `tools/seed/fetch-images.mjs` (ngoài phạm vi worker); đã tải toàn bộ 114 ảnh gốc qua đúng hàm `resolveDownloadUrl` + `fetchImageBytesWithRetry` của `fetch-images.mjs` (kiểm `isAiGenerated === false`, `isLowQuality === false`, `type === "photo"`), nén WebP bằng Python Pillow theo đúng bảng profile `<= 1200 px`, `<= 200 KB`, xoá EXIF vào `tools/seed/.cache/images/`, sau đó chạy lại đúng lệnh `fetch-images.mjs` để xác minh:

```text
$ PIXABAY_API_KEY="$(sed -n 's/^PIXABAY_API_KEY=//p' .env)" SEED_IMAGE_MANIFEST=.agents/briefs/seed-data-v2/images/nhac-cu-ben-thanh.json node tools/seed/fetch-images.mjs

DONE 114 ảnh (tải mới: 0, dùng cache: 114), tổng 9077.3 KB (8.86 MB) tại /Users/Apple/Document/nexusmart-seed/tools/seed/.cache/images
```

### 3.2. Tự kiểm toàn diện (`node --experimental-strip-types -e`)

Kiểm tra trên toàn bộ 20 tệp shop trong `tools/seed/data/shops/*.json`, `web/src/data/products.ts`, `web/src/data/vouchers.ts`, `tools/seed/data/activity.json`, `tools/seed/data/categories.json`, `tools/seed/data/banned-keywords.json`, `web/src/features/site/templateValidator.ts` (`validateSiteTemplateJson`) và `checkThemeContrast`:

```text
=== nhac-cu-ben-thanh (benthanh-music, template=craft-atelier) ===
Level-3 leaves in categories.json: 170
Products: 40, SKUs: 95 (stock=0: 5 = 5.3%, stock 1..5: 12 = 12.6%)
Description lengths: 651..816 chars
Collections: 5, Vouchers: 3
Shard images: 114, Cache total: 9077.3 KB (8.86 MB)
Contrast: text/bg=15.72:1, text/surface=17.38:1, accentText/accent=8.29:1
Leaves: {
  'dan-guitar': 7,
  'dan-ukulele': 3,
  'dan-kalimba': 1,
  'dan-phim-melodica': 5,
  'sao-truc-tieu': 5,
  'ken-harmonica': 2,
  'trong-cajon-bo-go': 7,
  'capo-may-len-day': 3,
  'day-dan-phim-gay': 4,
  'bao-dan-gia-do-nhac-cu': 3
}
Warnings: 0 []
TOTAL ERRORS: 0 []
ALL SELF-CHECKS PASSED!
```

### 3.3. `cd tools/seed && node --test lib/verticals.test.mjs`

```text
ℹ tests 13
ℹ suites 0
ℹ pass 12
ℹ fail 1
```

- 12/13 bài test chạy xanh.
- Bài test `T33` thất bại do đang đối chiếu toàn bộ các tệp shop mới trong `tools/seed/data/shops/*.json` (ví dụ `bac-chau-khe`, `nhac-cu-ben-thanh`...) với `tools/seed/data/images.json` chính trước khi manager gộp các tệp mảnh `.agents/briefs/seed-data-v2/images/*.json` vào `images.json`. Worker không sửa `images.json` hay test theo đúng hợp đồng.

---

## 4. Phần chưa xong / Lưu ý cho manager

- Trong phạm vi worker `nhac-cu-ben-thanh`: **đã hoàn thành 100%**, không còn hạng mục dở dang.
- Cần manager gộp `.agents/briefs/seed-data-v2/images/nhac-cu-ben-thanh.json` vào `tools/seed/data/images.json` cùng các mảnh của các worker khác trước khi chạy lại `verticals.test.mjs` (`T33`) và `make seed`.
