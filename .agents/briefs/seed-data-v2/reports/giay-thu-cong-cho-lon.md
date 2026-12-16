# Báo cáo Worker nội dung — `giay-thu-cong-cho-lon` (`seed-data-v2`)

- **Phạm vi phụ trách**: 1 cửa hàng mới `giay-thu-cong-cho-lon` (**Giày Thủ Công Chợ Lớn**, subdomain `cholon-footwear`) trong worktree `/Users/Apple/Document/nexusmart-seed` (nhánh `feat/seed-data-v2`).
- **Tệp đã tạo**:
  - `tools/seed/data/shops/giay-thu-cong-cho-lon.json`
  - `.agents/briefs/seed-data-v2/images/giay-thu-cong-cho-lon.json` (114 khóa ảnh tiền tố `giay-dep/*`)
  - `tools/seed/.cache/images/giay-dep/*.webp` (114 tệp WebP hợp lệ `<= 200 KB`)
  - `.agents/briefs/seed-data-v2/reports/giay-thu-cong-cho-lon.md` (báo cáo này)
- **Cam kết tuân thủ**: không sửa `tools/seed/data/images.json`, `categories.json` hay bất kỳ tệp của shop/worker khác; không đụng `/Users/Apple/Document/nexusmart`; không commit; không chạy `make up`/`make seed`/`make e2e`.

---

## 1. Tóm tắt dữ liệu đã tạo

| Hạng mục | Chi tiết |
| --- | --- |
| `slug` / `email_local` | `giay-thu-cong-cho-lon` |
| Tên cửa hàng / Subdomain | `Giày Thủ Công Chợ Lớn` · `cholon-footwear` |
| Người bán / SĐT | `Huỳnh Tấn Tài` · `0908472615` (duy nhất toàn repo) |
| Địa chỉ lấy hàng (tra API 2025) | `Thành phố Hồ Chí Minh` (mã `79`) / `Phường Chợ Lớn` (mã `27343`) / `Số 248 đường Trần Hưng Đạo` |
| Sản phẩm | **40 sản phẩm** (đủ 5 lá cấp 3 của nhóm `Thời trang > Giày dép`) |
| SKU | **137 SKU** (tiền tố `GCL-*`; tồn kho `0`: 8 SKU = 5,8%; tồn kho `1–5`: 13 SKU = 9,5%) |
| Khoảng giá | `75.000₫` – `1.950.000₫` (100% nguyên, chia hết cho `1.000`) |
| Độ dài mô tả | `667` – `792` ký tự (4–6 câu, đủ thông số chất liệu/kích cỡ/khối lượng, cách dùng, bảo quản, bảo hành) |
| Bộ sưu tập | **5 bộ sưu tập** (7–10 SP/bộ, phủ toàn bộ 40 SP) |
| Mã giảm giá (`vouchers`) | **4 mã**: `CHOLON10`, `GIAYDEP40`, `GIAYDA120`, `PHUKIEN20` (duy nhất toàn repo) |
| Giao diện website (`site`) | Mẫu `craft-atelier` (Xưởng thủ công), bảng màu da thủ công tương phản vượt chuẩn AA (`#1E1915` trên `#F7F4EF` = `15.88:1`, trên `#FFFFFF` = `17.43:1`; `#FFFFFF` trên `#7C3A1D` = `8.47:1`), đạt `validateSiteTemplateJson` (`ok: true`) |
| Ảnh mới | **114 khóa ảnh** (`giay-dep/logo`, `giay-dep/banner`, `giay-dep/xuong-che-tac` + 111 ảnh riêng cho 40 SP, 2–3 ảnh/SP, không dùng chung ảnh giữa các SP, không dùng logo/banner làm ảnh SP) |

---

## 2. Bảng lá danh mục cấp 3 → số sản phẩm

| Lá danh mục (`category_slug`) | Tên danh mục lá | Số SP |
| --- | --- | ---: |
| `giay-da-cong-so` | Giày da công sở | 9 |
| `giay-luoi-boot-da` | Giày lười & Boot da | 10 |
| `giay-the-thao-sneaker` | Giày thể thao & Sneaker vải | 9 |
| `sandal-dep-thu-cong` | Sandal & Dép thủ công | 7 |
| `phu-kien-cham-soc-giay` | Phụ kiện & Chăm sóc giày | 5 |
| **Tổng** | **5 lá cấp 3** | **40** |

---

## 3. Ảnh Pixabay, kiểm tra trực quan & lưu ý môi trường WebP

- **Chọn ảnh qua bảng ảnh (`sheet.sh`)**: toàn bộ ảnh được tìm qua `node tools/seed/pixabay-search.mjs`, lọc chỉ đưa ảnh RGB không alpha vào `.agents/briefs/seed-data-v2/sheet.sh` (đặt ngoài repo tại `/tmp/agy-giay-thu-cong-cho-lon/`) để bảo đảm đúng thứ tự lưới 4×3 và tuân thủ giới hạn dung lượng ảnh trong phiên. Toàn bộ ảnh có logo/thương hiệu thật (Nike, Adidas, Converse, New Balance, Asics, Brooks, Jordan...), chữ hoặc nền không đạt đều bị loại.
- **Lưu ý môi trường `ffmpeg` trên máy Mac**: tương tự ghi nhận của các worker trước (`W02`, `W08`), `/opt/homebrew/bin/ffmpeg` bản 9.0.1 trên máy không bật encoder `libwebp` nên khi chạy trực tiếp `tools/seed/fetch-images.mjs` trên ảnh chưa có cache sẽ báo `Unknown encoder 'libwebp'`. Không sửa `tools/seed/fetch-images.mjs` và không cài gói hệ thống; worker đã dùng script tạm ngoài repo (`/tmp/agy-giay-thu-cong-cho-lon/fetch_webp.mjs`) gọi lại chính hàm `resolveDownloadUrl`, `fetchImageBytesWithRetry` và `runFetchQueue` của `tools/seed/fetch-images.mjs` (kiểm đủ `isAiGenerated === false`, `isLowQuality === false`, `type === "photo"`) rồi nén sang WebP bằng Pillow 11.3.0 theo đúng thang kích thước/chất lượng (`<= 1200 px`, `<= 200 KB`, xóa EXIF) vào `tools/seed/.cache/images/giay-dep/`, sau đó chạy lại nguyên bản `fetch-images.mjs` để xác nhận.
- **Kiểm tra trực quan ảnh `.webp` sau tải**: đã ghép 24 tệp `.webp` đại diện (gồm `logo`, `banner`, `xuong-che-tac` và sản phẩm thuộc đủ 5 lá danh mục) thành 2 bảng ảnh 4×3 (tile 240 px, tại `/tmp/agy-giay-thu-cong-cho-lon/verify_webp_1.jpg` và `verify_webp_2.jpg`) và mở xem xác nhận ảnh đúng sản phẩm, sáng nét, không vỡ hình, không chữ hay watermark.

---

## 4. Lệnh kiểm đã chạy và đầu ra

### 4.1. Xác nhận cache bằng `tools/seed/fetch-images.mjs`

```text
$ PIXABAY_API_KEY="$(sed -n 's/^PIXABAY_API_KEY=//p' .env)" SEED_IMAGE_MANIFEST=.agents/briefs/seed-data-v2/images/giay-thu-cong-cho-lon.json node tools/seed/fetch-images.mjs

DONE 114 ảnh (tải mới: 0, dùng cache: 114), tổng 10154.8 KB (9.92 MB) tại /Users/Apple/Document/nexusmart-seed/tools/seed/.cache/images
```

### 4.2. Tự kiểm toàn diện (`node --experimental-strip-types -e`)

Đối chiếu với toàn bộ 19 shop đa ngành khác trong `tools/seed/data/shops/*.json`, 4 shop thời trang (`web/src/data/products.ts`, `web/src/data/vouchers.ts`), `tools/seed/data/images.json`, toàn bộ file mảnh ảnh trong `.agents/briefs/seed-data-v2/images/*.json`, `tools/seed/data/categories.json`, `tools/seed/data/banned-keywords.json`, `findMissingImageKeys(..., { allowFallback: false })` và `validateSiteTemplateJson`:

```json
{
  "checkedAgainstOtherShops": 19,
  "shop": "giay-thu-cong-cho-lon",
  "subdomain": "cholon-footwear",
  "template": "craft-atelier",
  "products": 40,
  "skus": 137,
  "zeroStock": "8 (5.8%)",
  "lowStock": "13 (9.5%)",
  "priceRangeVnd": "75,000..1,950,000",
  "descChars": "667..792",
  "collections": 5,
  "vouchers": 4,
  "imagesNew": 114,
  "imagesReferenced": 114,
  "missingInProdStrict": 0,
  "webpTotalKB": 10154.8,
  "leafCounts": {
    "giay-da-cong-so": 9,
    "giay-luoi-boot-da": 10,
    "giay-the-thao-sneaker": 9,
    "sandal-dep-thu-cong": 7,
    "phu-kien-cham-soc-giay": 5
  },
  "contrast": {
    "textOnBg": 15.88,
    "textOnSurface": 17.43,
    "accentTextOnAccent": 8.47
  },
  "templateValidatorOk": true,
  "errorsCount": 0,
  "errors": []
}
```

### 4.3. Kết quả `cd tools/seed && node --test lib/verticals.test.mjs`

```text
ℹ tests 13
ℹ suites 0
ℹ pass 12
ℹ fail 1
```

- **12/13 test xanh**.
- Test đỏ duy nhất: `T33` (`empty imageDir in dev profile...`), thất bại trên toàn repo (`dev check failed for bac-chau-khe`) vì `tools/seed/data/images.json` chưa được manager gộp các file mảnh `.agents/briefs/seed-data-v2/images/*.json` của các worker mới. Khi kiểm riêng `giay-thu-cong-cho-lon` với manifest gộp `images.json + images/giay-thu-cong-cho-lon.json` ở chế độ strict prod (`allowFallback: false`), kết quả là `missingInProdStrict: 0`. Không sửa code test/seed theo đúng hợp đồng.

---

## 5. Phần chưa xong / Lưu ý cho manager

- Không còn hạng mục dang dở trong phạm vi `giay-thu-cong-cho-lon`.
- Manager cần gộp `.agents/briefs/seed-data-v2/images/giay-thu-cong-cho-lon.json` (114 khóa ảnh `giay-dep/*`) cùng các mảnh ảnh của các worker khác vào `tools/seed/data/images.json` trước khi chạy `T33` và `make seed`.
