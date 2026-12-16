# Báo cáo Worker APPAREL — `seed-data-v2`

- **Phạm vi phụ trách**: Mở rộng 4 cửa hàng thời trang (`shop-bach-dang`, `shop-sai-gon`, `shop-da-nang`, `shop-ha-noi`) trong `web/src/data/products.ts` từ 18 sản phẩm lên đủ **25 sản phẩm/cửa hàng (tổng 100 sản phẩm)** trong worktree `/Users/Apple/Document/nexusmart-seed`.
- **Tệp đã sửa / tạo trong repo**:
  - `web/src/data/products.ts` (cập nhật: thêm kiểu `ApparelLeafCategorySlug`, mở rộng kiểu `categorySlug`, giữ nguyên toàn bộ 18 sản phẩm cũ và bổ sung 82 sản phẩm mới; `+9632 / -2` dòng)
  - `.agents/briefs/seed-data-v2/images/apparel.json` (tạo mới — **205 khoá ảnh** `apparel/*`)
  - `tools/seed/.cache/images/apparel/*.webp` (tạo mới — **205 tệp WebP**, gitignored)
  - `.agents/briefs/seed-data-v2/reports/APPAREL.md` (báo cáo này)
- **Không đụng**: `orders.ts`, `vouchers.ts`, `flash-sale.ts`, `shops.ts`, `media.ts`, `tools/seed/data/images.json`, các tệp shop đa ngành, mã nguồn `tools/seed/*.mjs`. Không commit, không chạy `make up`/`make seed`/`make e2e`/`make e2e-web`.

---

## 1. Phần đã làm

### 1.1. Bảo toàn dữ liệu cũ & mở rộng kiểu dữ liệu
- **18 sản phẩm cũ giữ nguyên 100%**: không sửa bất kỳ dòng nào của 18 sản phẩm cũ (giữ nguyên `id`, `slug`, `skuCode`, giá, tồn kho, đường dẫn `/products/...`, `/models/...`, `/atmosphere/...`, `salesRank` 1–18).
- **Kiểu danh mục lá cấp 3**: giữ nguyên `export type CategorySlug` (7 slug cấp 2) vì `web/src/data/media.ts` (ngoài phạm vi APPAREL) khai báo `Record<CategorySlug | "ao-khoac", CategoryTileMedia>`; bổ sung `export type ApparelLeafCategorySlug` gồm đủ 15 lá cấp 3 nhánh thời trang may mặc trong `tools/seed/data/categories.json` và mở rộng `Product.categorySlug` cùng tham số `getProductsByCategory` thành `CategorySlug | ApparelLeafCategorySlug`. Toàn bộ 82 sản phẩm mới trỏ trực tiếp vào lá cấp 3 hợp lệ.

### 1.2. Tổng hợp 4 cửa hàng thời trang

| Cửa hàng (`shopId`) | Tên miền mới | SP cũ | SP mới | Tổng SP | SKU cũ | SKU mới | Tổng SKU | SKU mới `stock=0` | SKU mới `stock 1..5` | Ảnh mới (`apparel/*`) | Dải giá SP mới (VND) | Độ dài mô tả SP mới (ký tự) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `shop-bach-dang` | `bachdang-cotton` | 4 | 21 | **25** | 45 | 200 | **245** | 13 (6,5%) | 10 (5,0%) | 53 | 139.000 – 469.000 | 649 – 718 |
| `shop-sai-gon` | `saigon-basics` | 5 | 20 | **25** | 40 | 220 | **260** | 15 (6,8%) | 16 (7,3%) | 47 | 139.000 – 479.000 | 612 – 695 |
| `shop-da-nang` | `danang-naturals` | 4 | 21 | **25** | 40 | 190 | **230** | 6 (3,2%) | 32 (16,8%) | 49 | 169.000 – 359.000 | 615 – 683 |
| `shop-ha-noi` | `hanoi-knit` | 5 | 20 | **25** | 34 | 170 | **204** | 5 (2,9%) | 24 (14,1%) | 56 | 99.000 – 399.000 | 605 – 705 |
| **Tổng cộng** | | **18** | **82** | **100** | **159** | **780** | **939** | **39 (5,00%)** | **82 (10,51%)** | **205** | **99.000 – 479.000** | **605 – 718** |

- Tính trên toàn bộ **939 SKU** (cũ + mới): `stock = 0` có **45 SKU (4,79%)**, `stock = 1..5` có **104 SKU (11,08%)**.
- Toàn bộ 82 sản phẩm mới có:
  - Tiền tố `skuCode` nhất quán theo từng cửa hàng (`BD-AT19..BD-AT35`, `BD-OS36..BD-OS38`, `BD-AT39`; `SG-DF40..SG-OS59`; `DN-PL60..DN-AT80`; `HN-PK81..HN-TT100`), `salesRank` liên tiếp `19..100`.
  - Tên tiếng Việt có dấu `<= 71` ký tự (`<= 120`), không viết hoa cả câu, không emoji, không từ quảng cáo phóng đại, không thương hiệu thật.
  - Mô tả `605–718` ký tự, `5–7` câu đầy đủ thông số định lượng (GSM, thành phần sợi, form dáng, đường may, hướng dẫn giặt ủi bảo quản), dấu kiểu cũ (`hủy/xóa/khóa/hóa/thủy/lũy`), đúng bảng thuật ngữ chuẩn ngành và 0 từ khoá cấm trong `banned-keywords.json`.
  - Mọi giá là số nguyên VND chia hết cho 1.000, mọi `colors[].image` nằm trong `gallery` và khớp màu biến thể, mọi `getTotalStock(p) > 0`, mọi `bundleIds` đều tồn tại hợp lệ.

### 1.3. Chuyên môn từng cửa hàng & quyết định sản phẩm
- **Xưởng Dệt Bạch Đằng (`shop-bach-dang`)**: mở rộng 21 SP áo thun cotton compact chải kỹ 210–230gsm (cổ tròn, cổ tim, túi ngực, tay dài, sọc ngang, henley, áo ba lỗ, combo 3 áo, áo thun nữ cơ bản) và áo thun oversize cotton dày 260gsm.
- **Kho Basic Sài Gòn (`shop-sai-gon`)**: mở rộng 20 SP đồ chạy bộ & tập luyện (áo dryfit thoáng khí, áo ba lỗ chạy bộ, áo tay dài chống nắng nhẹ, quần short chạy bộ 5–7 inch & short gym, quần short daily kaki/twill, áo khoác gió trượt nước/bomber nhẹ, áo thun oversize streetwear 260gsm).
- **Sợi Tự Nhiên Đà Nẵng (`shop-da-nang`)**: mở rộng 21 SP thời trang công sở & nghỉ dưỡng sợi tự nhiên (áo polo pique cotton & sơ mi linen/bamboo công sở, quần short linen thoáng mát nam/nữ, áo thun sợi tre co giãn mượt nhẹ).
- **Dệt Kim Hà Nội (`shop-ha-noi`)**: mở rộng 20 SP dệt kim thu đông & tất (áo len/dệt kim cổ tròn, cổ tim, cổ lọ, cardigan, polo dệt kim viscose-len; quần jogger nỉ French Terry & jogger nylon tech; combo tất cotton cổ trung, tất len thu đông, tất thể thao đệm gót cổ thấp).
- **Ghi chú về đồ lót (`boxer-modal`, `brief-tre`)**: tìm kiếm trên Pixabay với các từ khoá đồ lót/boxer chủ yếu trả ảnh võ sĩ đấm bốc, chó boxer, dây phơi hoặc đồ lót lộ logo thương hiệu ngoài (`Calvin Klein`). Theo mục 5 hợp đồng ("Không có ảnh tốt cho một SP: đổi SP đó sang món khác cùng ngành có ảnh tốt"), `shop-bach-dang` và `shop-da-nang` giữ nguyên các combo đồ lót cũ (`prod-dolot-boxer`, `prod-dolot-brief`) và dồn phần mở rộng vào thế mạnh cotton compact / oversize (Bạch Đằng) và công sở sợi tự nhiên / linen / sợi tre (Đà Nẵng) có ảnh đạt chuẩn.

---

## 2. Phân bố danh mục theo từng cửa hàng

| Cửa hàng | Danh mục SP cũ (cấp 2, giữ nguyên) | Lá cấp 3 của SP mới (`categorySlug`) | Số SP mới | Tổng SP |
| --- | --- | --- | ---: | ---: |
| `shop-bach-dang` | `ao-thun` (3), `do-lot` (1) | `cotton-compact` (18), `oversize-260gsm` (3) | 21 | **25** |
| `shop-sai-gon` | `ao-thun` (2), `quan-short` (2), `ao-khoac` (1) | `the-thao-dryfit` (7), `ao-khoac-gio` (5), `short-chay-bo` (3), `oversize-260gsm` (3), `short-daily` (2) | 20 | **25** |
| `shop-da-nang` | `ao-polo` (2), `quan-short` (1), `do-lot` (1) | `polo-pique` (13), `short-linen` (4), `cotton-compact` (4) | 21 | **25** |
| `shop-ha-noi` | `ao-polo` (1), `quan-jogger` (2), `tat-phu-kien` (2) | `polo-det-kim` (9), `jogger-terry` (4), `jogger-tech` (3), `tat-co-trung` (3), `tat-the-thao` (1) | 20 | **25** |
| **Tổng** | **18 SP cũ** | **13 lá cấp 3 nhánh `thoi-trang`** | **82** | **100** |

---

## 3. Thống kê ảnh mới & lưu ý công cụ nén WebP

- **Tổng khoá ảnh mới trong `.agents/briefs/seed-data-v2/images/apparel.json`**: **205 khoá** (`53` Bạch Đằng + `47` Sài Gòn + `49` Đà Nẵng + `56` Hà Nội), khớp `^apparel/[a-z0-9-]+$`, định dạng mục giống hệt `tools/seed/data/images.json`.
- **Không trùng lặp toàn repo**:
  - 2–3 ảnh riêng biệt mỗi SP mới; 0 khoá ảnh dùng chung giữa 2 SP; 0 khoá mồ côi trong `apparel.json`.
  - Đã đối chiếu chéo với `tools/seed/data/images.json` và toàn bộ **18 file mảnh** còn lại trong `.agents/briefs/seed-data-v2/images/*.json`: phát hiện 2 Pixabay ID bị trùng với worker khác (`3558931` với `do-da-hang-be.json` và `6989140` với `giay-thu-cong-cho-lon.json`), đã gỡ `apparel/dn-linen-kem-1` (giữ 2 ảnh sạch còn lại của `prod-dn-linen-kem`) và thay `apparel/hn-tt-sport-trang` sang ảnh tất trắng sạch `7068273` → **0 trùng khoá, 0 trùng Pixabay ID toàn repo**.
- **Kiểm tra trực quan ảnh**:
  - Mọi ảnh ứng viên đều được duyệt qua contact sheet 4×3 (240px/ô, ghép từ ảnh preview bằng script ngoài repo tại `/tmp/agy-apparel/`, tránh giới hạn 24 MB inline media). Đã loại toàn bộ ảnh lộ logo/thương hiệu, chữ in lớn, mờ nét hoặc sai màu.
  - Sau khi nén sang WebP vào `tools/seed/.cache/images/apparel/*.webp`, đã mở kiểm tra trực quan 3 contact sheet xác minh (36 ảnh `.webp`, 9 ảnh/shop) cộng thêm ảnh thay thế `hn-tt-sport-trang.webp` (tổng **37 ảnh `.webp`**): đều hiển thị nét, đúng chiều, đúng trang phục & màu sắc, không watermark.
- **Lưu ý môi trường `ffmpeg` trên máy Mac hiện tại**:
  - `/opt/homebrew/bin/ffmpeg` 9.0.1 thiếu encoder `libwebp` (`ffmpeg -encoders | grep -i webp` rỗng — trùng hiện tượng báo cáo `W02.md`).
  - Không sửa `tools/seed/fetch-images.mjs` và không cài/đổi gói hệ thống; đã dùng script tạm ngoài repo (`/tmp/agy-apparel/fetch_webp_pillow.py`) với `Pillow 11.3.0` kiểm đủ `isAiGenerated`/`isLowQuality`/`type === "photo"` qua API Pixabay, tải `largeImageURL`, nén WebP (`<= 1200 px`, `<= 200 KB`, xoá EXIF, ghép nền trắng cho RGBA) vào `tools/seed/.cache/images/apparel/`, sau đó chạy nguyên bản `tools/seed/fetch-images.mjs` để xác thực toàn bộ 205 tệp cache.

---

## 4. Lệnh kiểm tra đã chạy và kết quả

### 4.1. Xác thực cache ảnh bằng `fetch-images.mjs`
```text
$ PIXABAY_API_KEY="$(sed -n 's/^PIXABAY_API_KEY=//p' .env)" \
  SEED_IMAGE_MANIFEST=.agents/briefs/seed-data-v2/images/apparel.json \
  node tools/seed/fetch-images.mjs

DONE 205 ảnh (tải mới: 0, dùng cache: 205), tổng 16498.0 KB (16.11 MB) tại /Users/Apple/Document/nexusmart-seed/tools/seed/.cache/images
```

### 4.2. Tự kiểm dữ liệu `node -e` & kiểm kích thước WebP bằng Pillow
```text
FINAL SELF-AUDIT — products=100 (legacy=18, new=82), manifest=205, sibling_frags=18, ERRORS=0, WARNINGS=0
Images per shop: {
  'shop-bach-dang': 53,
  'shop-sai-gon': 47,
  'shop-da-nang': 49,
  'shop-ha-noi': 56
}
WEBP PILLOW CHECK: count=205, total=16.11 MB, max_dim=1200x1200, max_kb=191.9, bad=0
```
Các kiểm tra đều đạt **0 lỗi, 0 cảnh báo**: đủ 25 SP/shop; 18 SP cũ nguyên vẹn (`git diff` chỉ thêm `ApparelLeafCategorySlug`, mở rộng 2 dòng kiểu và nối thêm 82 SP); không trùng `id`, `slug`, `skuCode`, `salesRank` trong `products.ts` và không đụng 800 slug/key + 2.047 SKU của các shop đa ngành; 100% `categorySlug` SP mới là lá cấp 3 nhánh `thoi-trang`; 205 khoá `img:apparel/*` có đủ trong `apparel.json` và `.webp` hợp lệ trong cache; không từ khoá cấm, không dấu kiểu mới, không từ quảng cáo phóng đại.

### 4.3. TypeScript, ESLint, Prettier và Unit test phía `web/`
```text
$ cd web && npx tsc --noEmit -p . && npm run lint && npm run format:check && npm run test:unit
Command exited with code 0.

ℹ tests 1618
ℹ suites 71
ℹ pass 1618
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
```

### 4.4. `cd web && npm run check:data`
- **11/11 check phía `web/` và apparel ĐẠT (PASS)**, bao gồm:
  - `PASS  Apparel products, categories, 4 shops, exact image contract, integer VND`
  - `PASS  Product metadata, gallery paths (static & img:), and shop profiles`
- **Check 12 (`tools/seed/data` contract) đỏ (exit 1)** — **0 lỗi thuộc `apparel` hoặc `products.ts`**. Toàn bộ lỗi đến từ ngoài phạm vi APPAREL:
  1. Các khoá ảnh của shop đa ngành (`bac/*`, `vuon-uom/*`, `nha-co-be/*`, `nha-sach/*`…) chưa được manager gộp từ `.agents/briefs/seed-data-v2/images/*.json` vào `tools/seed/data/images.json`.
  2. 6 sản phẩm kiểm duyệt trong `tools/seed/data/activity.json` (`activity.moderation_products[0..5]`) vẫn dùng `category_slug` cấp 2 (`gom-su-my-nghe`, `phu-kien-dien-thoai-may-tinh`, `cham-soc-co-the-toc`, `gia-dung-dien-nho`, `tra-ca-phe`, `qua-tang-thu-cong`).

### 4.5. `cd tools/seed && node --test seed.test.mjs`
```text
ℹ tests 43
ℹ suites 0
ℹ pass 42
ℹ fail 1
```
- **42/43 pass** (bao gồm `CAT-D3 + F2: ... resolveLegacyProductCategorySlug maps all 18 legacy products to leaf slugs`).
- **1 fail ở `T33`** (`seed.mjs CLI exits 0 with fallback PNGs in dev (empty cache), exits 1 in prod (empty cache), and uses 0 fallbacks when real cache exists`):
  - **Nguyên nhân**: Ở nhánh `SEED_PROFILE=prod` với `SEED_IMAGE_DIR` rỗng, nay 4 shop thời trang có ảnh `img:apparel/*` nên `seed.mjs` abort cả 4 shop thời trang trước (`[abort] Skipping apparel shop "xuong-det-bach-dang"...`), sau đó dừng ngay ở bước seed voucher shop cũ (`Seed failed: No seller found for legacy shop voucher BACHDANG20 (shop-bach-dang)`) trước khi chạy xuống bước kiểm shop đa ngành, nên stderr chưa khớp regex `/Vertical shops skipped due to missing images/` của test `T33`.
  - APPAREL không sửa `tools/seed/seed.mjs` hay `tools/seed/seed.test.mjs` (thuộc quyền sở hữu worker CODE).

---

## 5. Phần chưa xong / lưu ý cho manager khi tích hợp

Không còn việc tồn đọng trong phạm vi APPAREL. Các điểm cần manager / CODE xử lý ở bước tích hợp:

1. **Gộp manifest ảnh**: gộp `.agents/briefs/seed-data-v2/images/apparel.json` (205 khoá) cùng mảnh của các worker khác vào `tools/seed/data/images.json` (toàn bộ 205 tệp `.webp` của APPAREL đã sẵn sàng trong `tools/seed/.cache/images/apparel/`).
2. **Kiểm tra lại `T33` trong `tools/seed/seed.test.mjs` (hoặc `seed.mjs`)**: khi `SEED_PROFILE=prod` thiếu cache ảnh cho shop thời trang (`img:apparel/*`), luồng seed hiện abort 4 shop thời trang rồi ném lỗi `No seller found for legacy shop voucher BACHDANG20` thay vì báo tổng hợp thiếu ảnh / kiểm soát abort trước bước voucher. Cần CODE hoặc manager điều chỉnh luồng abort / kỳ vọng test `T33`.
3. **Môi trường `ffmpeg` trên máy dev**: `/opt/homebrew/bin/ffmpeg` 9.0.1 thiếu `libwebp`; lưu ý nếu manager chạy lại `fetch-images.mjs` cho các khoá chưa có trong cache.
