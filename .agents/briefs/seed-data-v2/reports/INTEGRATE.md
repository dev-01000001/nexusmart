# Báo cáo Worker INTEGRATE — `seed-data-v2`

- **Worktree:** `/Users/Apple/Document/nexusmart-seed` (nhánh `feat/seed-data-v2`)
- **Phạm vi tuân thủ:** chỉ sửa các tệp được cấp quyền trong `.agents/briefs/seed-data-v2/integrate.md` (`tools/seed/data/images.json`, `tools/seed/data/activity.json`, `tools/seed/data/shops/*.json`, `web/scripts/check-data.mjs` + test tương ứng `web/scripts/check-data.test.mjs`, và báo cáo này). Không sửa `tools/seed/seed.mjs` / `seed.test.mjs`, không đụng `/Users/Apple/Document/nexusmart`, không commit, không chạy `make up/seed/e2e`.

---

## 1. Tổng hợp toàn bộ bộ dữ liệu v2 (24 cửa hàng)

### 1.1. Bảng 24 cửa hàng trưng bày

| # | Loại | `slug` | Tên cửa hàng | `subdomain` | Số SP | Số SKU | Số ảnh (`images.json`) | Template |
|---:|---|---|---|---|---:|---:|---:|---|
| 1 | Thời trang | `xuong-det-bach-dang` | Xưởng Dệt Bạch Đằng | `bachdang-cotton` | 25 | 245 | 53 (+11 ảnh tĩnh) | `craft-atelier` |
| 2 | Thời trang | `kho-basic-sai-gon` | Kho Basic Sài Gòn | `saigon-basics` | 25 | 260 | 47 (+14 ảnh tĩnh) | `sport-active` |
| 3 | Thời trang | `soi-tu-nhien-da-nang` | Sợi Tự Nhiên Đà Nẵng | `danang-naturals` | 25 | 230 | 49 (+13 ảnh tĩnh) | `minimal-fashion` |
| 4 | Thời trang | `det-kim-ha-noi` | Dệt Kim Hà Nội | `hanoi-knit` | 25 | 204 | 56 (+13 ảnh tĩnh) | `editorial` |
| 5 | Đa ngành | `bac-chau-khe` | Trang Sức Bạc Châu Khê | `chaukhe-silver` | 40 | 115 | 117 | `luxury-maison` |
| 6 | Đa ngành | `bep-nho-tien-ich` | Bếp Nhỏ Tiện Ích | `bepnho-kitchen` | 40 | 101 | 115 | `multi-sku-catalog` |
| 7 | Đa ngành | `chan-ga-van-phuc` | Chăn Ga Lụa Vạn Phúc | `vanphuc-bedding` | 40 | 112 | 110 | `luxury-maison` |
| 8 | Đa ngành | `da-ngoai-fansipan` | Dã Ngoại Fansipan | `fansipan-outdoor` | 40 | 112 | 114 | `sport-active` |
| 9 | Đa ngành | `dac-san-miet-vuon` | Đặc Sản Miệt Vườn | `mietvuon-pantry` | 40 | 94 | 110 | `dense-grid` |
| 10 | Đa ngành | `do-da-hang-be` | Đồ Da Hàng Bè | `hangbe-leather` | 40 | 112 | 119 | `editorial` |
| 11 | Đa ngành | `do-go-moc-dong-ky` | Đồ Gỗ Mộc Đồng Kỵ | `dongky-woodworks` | 40 | 92 | 102 | `luxury-maison` |
| 12 | Đa ngành | `giay-do-so-tay-hue` | Giấy Dó & Sổ Tay Huế | `hue-paperworks` | 40 | 110 | 120 | `editorial` |
| 13 | Đa ngành | `giay-thu-cong-cho-lon` | Giày Thủ Công Chợ Lớn | `cholon-footwear` | 40 | 137 | 114 | `multi-sku-catalog` |
| 14 | Đa ngành | `gom-men-lam-bat-trang` | Gốm Men Lam Bát Tràng | `menlam-ceramics` | 40 | 99 | 106 | `editorial` |
| 15 | Đa ngành | `linh-kien-so-pho-hue` | Linh Kiện Số Phố Huế | `phohue-tech` | 40 | 95 | 114 | `sport-active` |
| 16 | Đa ngành | `may-tre-phu-vinh` | Mây Tre Phú Vinh | `phuvinh-rattan` | 40 | 103 | 114 | `minimal-fashion` |
| 17 | Đa ngành | `moc-lan-thao-moc` | Mộc Lan Thảo Mộc | `moclan-botanics` | 40 | 88 | 119 | `minimal-fashion` |
| 18 | Đa ngành | `my-pham-sen-hong` | Mỹ Phẩm Sen Hồng | `senhong-beauty` | 40 | 90 | 112 | `luxury-maison` |
| 19 | Đa ngành | `nha-co-be` | Nhà Có Bé | `nhacobe-kids` | 40 | 101 | 115 | `one-page-launch` |
| 20 | Đa ngành | `nha-sach-van-mieu` | Nhà Sách Văn Miếu | `vanmieu-books` | 40 | 88 | 104 | `dense-grid` |
| 21 | Đa ngành | `nhac-cu-ben-thanh` | Nhạc Cụ Bến Thành | `benthanh-music` | 40 | 95 | 114 | `dense-grid` |
| 22 | Đa ngành | `pet-shop-meo-mun` | Pet Shop Mèo Mun | `meomun-pets` | 40 | 112 | 121 | `one-page-launch` |
| 23 | Đa ngành | `tra-ca-phe-cao-nguyen` | Trà Cà Phê Cao Nguyên | `caonguyen-coffee` | 40 | 86 | 115 | `one-page-launch` |
| 24 | Đa ngành | `vuon-uom-da-lat` | Vườn Ươm Đà Lạt | `dalat-garden` | 40 | 105 | 122 | `minimal-fashion` |

### 1.2. Tổng quan số lượng & cache

- **Tổng cửa hàng trưng bày:** **24** (4 thời trang + 20 đa ngành), 24 `subdomain` hợp lệ và duy nhất đúng bảng hợp đồng.
- **Tổng sản phẩm trưng bày:** **900** (100 thời trang + 800 đa ngành; cộng thêm 6 sản phẩm kiểm duyệt trong `tools/seed/data/activity.json`).
- **Tổng SKU trưng bày:** **2.986** (939 thời trang + 2.047 đa ngành; `stock = 0`: 152 SKU [5,09%], `stock 1..5`: 323 SKU [10,82%]; cộng thêm 6 SKU kiểm duyệt trong `activity.json`).
- **Tổng khoá ảnh trong `tools/seed/data/images.json`:** **2.483 khoá** (205 khoá `apparel/*` + 2.277 khoá cho 20 shop đa ngành + 1 khoá dùng riêng cho `activity.json`: `linh-kien/ban-may-tinh-nhom`; cộng 51 ảnh tĩnh `/products/*` và `/models/*` cho 18 SP thời trang cũ).
  - **Số ID Pixabay duy nhất:** **2.483 / 2.483** (**0 ID trùng**, **0 khoá mồ côi**).
- **Dung lượng cache ảnh (`tools/seed/.cache/images/`):** **216.905,5 KB (211,82 MB)** theo `fetch-images.mjs` (đúng **2.483** tệp `.webp`, dung lượng trên đĩa `du -sh`: `217M`, thấp hơn nhiều so với ngưỡng **400 MB**).

---

## 2. Danh sách các phần đã làm & chỗ đã sửa

### Bước 1 — Gộp 19 mảnh ảnh vào `tools/seed/data/images.json`
- Gộp toàn bộ 19 mảnh trong `.agents/briefs/seed-data-v2/images/*.json` (2.233 khoá mới) vào 260 khoá gốc của `tools/seed/data/images.json` → 2.493 khoá ban đầu, **0 xung đột khoá** giữa các mảnh và manifest gốc; sắp xếp khoá theo thứ tự chữ cái.

### Bước 1b & Bước 2 — Khử 23 ID Pixabay trùng và xoá 10 khoá ảnh mồ côi
- Trong 23 cặp ID Pixabay trùng sau gộp:
  - **5 cặp logo/banner trùng** đều có phía không phải logo/banner đã thành khoá mồ côi (tàn dư từ `images.json` cũ sau khi các worker thay ảnh sản phẩm): `bep-nho/am-thuy-tinh-1` (`#357186`), `nha-co-be/xep-hinh-mau` (`#503109`), `giay-do/so-khau-gay-1` (`#2902473`), `giay-do/so-ke-hoach-2` (`#4884740`), `linh-kien/tai-nghe-chup-den` (`#8210087`).
  - **5 khoá mồ côi khác** cũng không còn tham chiếu ở bất kỳ tệp dữ liệu nào: `do-go/khay-go-tay-cam`, `do-go/tu-ke-go-nho`, `linh-kien/bang-ve-ban-lam-viec`, `linh-kien/tai-nghe-chup-bac`, `nha-co-be/ban-do-choi-go`.
  - Đã xoá cả **10 khoá mồ côi** khỏi `tools/seed/data/images.json` và dọn 10 tệp `.webp` dư tương ứng trong `tools/seed/.cache/images/`.
- **18 cặp ID Pixabay trùng đang hoạt động** đã được duyệt trực quan bằng bảng ảnh nhỏ (contact sheet 4×3, 240 px/ô đặt tại `/tmp/agy-integrate/`), giữ khoá ở nơi khớp nhất và thay khoá còn lại bằng ảnh Pixabay mới không trùng toàn repo (nén WebP bằng `/usr/bin/python3` + Pillow 11.3 theo chuẩn cạnh dài `<= 1200 px`, `<= 200 KB`, bỏ EXIF, nền trắng cho ảnh có kênh alpha; đã mở bảng ảnh `.webp` cuối `verify_webp_1.jpg` & `verify_webp_2.jpg` kiểm tra trực quan toàn bộ 18 ảnh):

| # | ID trùng | Khoá giữ lại | Khoá thay mới | ID Pixabay mới | Dung lượng WebP |
|---:|---:|---|---|---:|---:|
| 1 | `952834` | `giay-dep/wingtip-brogue-3` | `do-da/that-lung-nau-cong-so-3` | `3451963` | 35,7 KB |
| 2 | `1854148` | `do-da/tui-messenger-sap-1` | `da-ngoai/tui-deo-vai-da-ngoai` | `8158510` | 189,6 KB |
| 3 | `2245970` | `giay-do/so-day-charm-2` | `do-da/bia-so-tay-da-2` | `3237983` | 26,1 KB |
| 4 | `2577432` | `da-ngoai/balo-canvas-reu` | `do-da/ba-lo-vai-phoi-da-1` | `2569284` | 35,1 KB |
| 5 | `2734490` | `giay-do/so-day-charm-3` | `do-da/bia-so-tay-da-3` | `3088777` | 180,4 KB |
| 6 | `3123468` | `thao-moc/xa-phong-goi` | `thu-cung/xa-phong-thao-moc-cho-1` | `4926844` | 76,4 KB |
| 7 | `3638398` | `da-ngoai/binh-giu-nhiet-do` | `bep-nho/binh-giu-nhiet-do` | `7305310` | 31,6 KB |
| 8 | `4128543` | `giay-do/so-dai-cai-3` | `do-da/bia-so-cong-1` | `1478822` | 53,4 KB |
| 9 | `4634225` | `gom-men-lam/chau-bonsai-men-mau` | `vuon-uom/bonsai-tung-3` | `7087427` | 142,6 KB |
| 10 | `4806076` | `giay-do/so-bia-da-1` | `do-da/bia-so-tay-da-1` | `5782619` | 105,5 KB |
| 11 | `4823769` | `do-go/hop-trang-suc-go-mo-guong` | `bac/hop-go-1` | `619868` | 149,6 KB |
| 12 | `4844847` | `thu-cung/cat-go-thong-nen-1` | `vuon-uom/phan-vien-nen-1` | `3256189` | 145,2 KB |
| 13 | `6611595` | `da-ngoai/day-den-led-dong` | `nha-sach/andersen-2` | `8643905` | 150,5 KB |
| 14 | `7592447` | `da-ngoai/la-ban-dong-thau` | `nha-sach/day-bien-2` | `1052012` | 158,4 KB |
| 15 | `7705565` | `da-ngoai/binh-nuoc-nap-tre` | `bep-nho/binh-giu-nhiet-bac` | `5086504` | 48,4 KB |
| 16 | `8429699` | `thao-moc/xa-phong-moc` | `thu-cung/xa-phong-thao-moc-cho-2` | `4926848` | 194,7 KB |
| 17 | `8534567` | `thu-cung/cat-go-thong-nen-2` | `vuon-uom/phan-vien-nen-2` | `5241253` | 57,8 KB |
| 18 | `10167099` | `gom-men-lam/chau-dat-nung-dia` | `vuon-uom/chau-dat-nung-2` | `955803` | 58,7 KB |

### Bước 3 — Cập nhật 6 mục `moderation_products` trong `tools/seed/data/activity.json`
Chuyển cả 6 `category_slug` từ cấp 2 sang đúng lá cấp 3 tương ứng trong `categories.json`:
- `binh-gom-men-ran-phien-ban-mua-dong`: `gom-su-my-nghe` → `binh-hoa-lo-gom`
- `bo-chia-cong-usb-c-5-trong-1-nhom`: `phu-kien-dien-thoai-may-tinh` → `bo-chuyen-doi-luu-tru`
- `dau-duong-thao-moc-tong-hop-nhap-thu`: `cham-soc-co-the-toc` → `duong-the-muoi-tam`
- `may-danh-bot-cam-tay-ban-nhap`: `gia-dung-dien-nho` → `may-tron-bot-danh-trung`
- `ca-phe-hat-thu-hoach-vu-cu-tam-ngung`: `tra-ca-phe` → `ca-phe-hat`
- `bo-thiep-tet-thu-cong-het-mua`: `qua-tang-thu-cong` → `thiep-giay-thu-cong`

### Bước 4 — Gỡ nhánh đọc mảnh tạm trong `web/scripts/check-data.mjs` và `web/scripts/check-data.test.mjs`
- Bỏ hằng `APPAREL_IMAGES_FRAGMENT_PATH` và nhánh đọc `.agents/briefs/seed-data-v2/images/apparel.json` trong `loadApparelAllowedImageKeys` (`web/scripts/check-data.mjs`); cập nhật thông báo lỗi chỉ nhắc `tools/seed/data/images.json`.
- Cập nhật test tương ứng trong `web/scripts/check-data.test.mjs` để kiểm tra chỉ đọc từ `images.json`.

### Bước 6 — Sửa tối thiểu 14 file `tools/seed/data/shops/*.json` phát hiện qua `npm run check:data`
1. **Đổi `product_keys` → `product_ids` trong section `featured_products.props` ở 13 shop** (do `templateValidator.ts` chỉ chấp nhận `product_ids`, trong khi `tools/seed/lib/verticals.mjs:209-213` vẫn tự ánh xạ key sản phẩm sang backend ID từ `product_ids`):
   - `bac-chau-khe.json`, `bep-nho-tien-ich.json`, `chan-ga-van-phuc.json`, `do-da-hang-be.json`, `do-go-moc-dong-ky.json`, `giay-thu-cong-cho-lon.json`, `gom-men-lam-bat-trang.json`, `linh-kien-so-pho-hue.json`, `may-tre-phu-vinh.json`, `moc-lan-thao-moc.json`, `my-pham-sen-hong.json`, `nha-co-be.json`, `tra-ca-phe-cao-nguyen.json`.
2. **Rút gọn `seo.meta_description` vượt 160 ký tự ở 2 shop:**
   - `bep-nho-tien-ich.json`: 162 → 155 ký tự.
   - `linh-kien-so-pho-hue.json`: 161 → 157 ký tự.
3. **Chuyển 3 shop mới khỏi mẫu `craft-atelier`** (bị `check-data.mjs` cấm cho shop mới vì `SiteRenderer.tsx` gắn cứng ảnh xưởng vải cotton trên `craft-atelier`):
   - `do-da-hang-be.json`: `craft-atelier` → `editorial`
   - `giay-thu-cong-cho-lon.json`: `craft-atelier` → `multi-sku-catalog`
   - `nhac-cu-ben-thanh.json`: `craft-atelier` → `dense-grid`

---

## 3. Đầu ra các lệnh kiểm tra & bộ test

### 3.1. Bước 5 — Kiểm tra cache ảnh (`fetch-images.mjs`)
```text
$ PIXABAY_API_KEY="$(sed -n 's/^PIXABAY_API_KEY=//p' .env)" node tools/seed/fetch-images.mjs

DONE 2483 ảnh (tải mới: 0, dùng cache: 2483), tổng 216905.5 KB (211.82 MB) tại /Users/Apple/Document/nexusmart-seed/tools/seed/.cache/images
```

### 3.2. Bước 6 — Script kiểm chéo toàn bộ (`/tmp/agy-integrate/cross_check.mjs`)
```text
Legacy apparel vs main: 18 products, 159 SKUs — missing: 0
git diff main on shops.ts & vouchers.ts: UNCHANGED (0 lines)
=== CROSS-CHECK SUMMARY ===
Shops: 24 (4 apparel + 20 vertical)
Subdomains: 24 unique
Products: 900 (apparel=100, vertical=800)
SKUs: 2986 (stock=0: 152 [5.09%], stock 1..5: 323 [10.82%])
Manifest images.json keys: 2483 (unique Pixabay IDs: 2483, non-Pixabay: 0, orphans: 0)
Cache total size (manifest WebPs): 211.82 MB
Legacy preserved: 104 vertical prods, 18 apparel prods, 159 apparel SKUs
ERRORS: 0
WARNINGS: 0
```
Các hạng mục kiểm chéo đạt **0 lỗi / 0 cảnh báo**:
- 24 `subdomain` đúng bảng hợp đồng mục 1 & 2, không trùng, khớp `^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$`.
- Đúng 20 shop đa ngành × 40 SP = 800 SP; 4 shop thời trang × 25 SP = 100 SP.
- 0 ID Pixabay trùng trên toàn `images.json`; 0 khoá mồ côi; 2.483/2.483 tệp WebP có sẵn trong cache (`<= 200 KB`).
- 0 trùng toàn repo đối với `key`/`slug` SP, `sku_code`, mã voucher, `phone` người bán, `email_local`.
- 100% `category_slug` (800 SP đa ngành + 82 SP thời trang mới + 6 SP kiểm duyệt `activity.json`) là lá cấp 3 hợp lệ trong `categories.json`.
- 0 SP dùng ảnh logo/banner (kiểm theo cả khoá ảnh lẫn ID Pixabay); 0 cặp SP dùng chung ảnh; mọi `sku.image` nằm trong `images[]` của SP.
- Mọi giá chia hết cho 1.000; `stock` và `weight_grams` là số nguyên hợp lệ; mọi SKU cùng SP có chung bộ khoá `attributes`.
- 0 khớp `banned-keywords.json`; 0 thương hiệu thật hay nhãn hiệu lớn; 0 chuỗi cấm (`<`, `>`, `javascript:`, `data:`, `url(`) trong `site.config`.
- Bảo toàn 100% khoá cũ so với `main`: 104 SP đa ngành cũ + toàn bộ `sku_code`, voucher, `collections[].slug`, `email_local` của 10 shop đa ngành cũ; 18 SP và 159 SKU thời trang cũ.

### 3.3. Bước 7 — Kết quả test `web/` và `tools/seed/`

| Lệnh | Kết quả | Chi tiết |
|---|---|---|
| `cd web && npm run lint` | **XANH** | 0 lỗi, 0 cảnh báo |
| `cd web && npm run format:check && npx prettier --check scripts/check-data.mjs scripts/check-data.test.mjs` | **XANH** | Toàn bộ tệp đúng chuẩn Prettier |
| `cd web && npm run test:unit` | **XANH** | **1.624 / 1.624** pass, 0 fail (71 suites, gồm `scripts/check-data.test.mjs`) |
| `cd web && npm run check:data` | **XANH** | **12 / 12** mục PASS (`ALL 12 DATA INTEGRITY CHECKS PASSED.`) |
| `cd tools/seed && node --test fetch-images.test.mjs pixabay-search.test.mjs lib/*.test.mjs` | **XANH** | **49 / 49** pass (`fetch-images`: 5/5, `pixabay-search`: 9/9, `lib/activity`: 7/7, `lib/common`: 5/5, `lib/media`: 6/6, `lib/verticals`: 13/13, `lib/webhook`: 4/4) |
| `cd tools/seed && node --test seed.test.mjs` | **42 / 43** | **1 fail ở `T33`** (lỗi mã nguồn `tools/seed/seed.mjs`, ngoài phạm vi sửa của INTEGRATE — xem mục 4) |

---

## 4. Lưu ý bàn giao cho manager (ngoài phạm vi sửa của INTEGRATE)

- **Test `T33` trong `tools/seed/seed.test.mjs:3446` fail (trùng ghi nhận của worker APPAREL):**
  - Ở Case B (`SEED_PROFILE=prod` với `SEED_IMAGE_DIR` rỗng), cả 4 cửa hàng thời trang nay có ảnh `img:apparel/*` nên đều bị pre-flight abort ở `tools/seed/seed.mjs:4128-4142`, khiến `sellerByStaticShopId` rỗng.
  - Bước `3c` (`seedShowcaseCollections`, dòng 4249) và `3d` (`seedShowcaseSites`, dòng 4269) đã nhận `skipMissingShops: skipAbortedApparel`, nhưng bước `3c-bis` (`seedLegacyShopVouchers`, dòng 4256–4259) chưa có tuỳ chọn `skipMissingShops`, nên ném lỗi `Seed failed: No seller found for legacy shop voucher BACHDANG20 (shop-bach-dang)` trước khi chạy tới bước shop đa ngành (`Vertical shops skipped due to missing images`).
  - `tools/seed/seed.mjs` nằm ngoài danh sách tệp INTEGRATE được phép sửa nên giữ nguyên và báo manager/CODE bổ sung `skipMissingShops` cho `seedLegacyShopVouchers` (dòng `3542–3560` và `4256–4259`).
- **Tệp mảnh ảnh tạm `.agents/briefs/seed-data-v2/images/*.json`:** giữ nguyên để manager quyết định giữ làm hồ sơ đợt seed hay dọn sau khi nghiệm thu.
