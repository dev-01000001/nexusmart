# Báo cáo Worker `moc-lan-thao-moc` — `seed-data-v2`

- **Phạm vi phụ trách**: 1 cửa hàng cũ `moc-lan-thao-moc` (**Mộc Lan Thảo Mộc**) trong worktree `/Users/Apple/Document/nexusmart-seed`.
- **Tệp đã sửa / tạo**:
  - `tools/seed/data/shops/moc-lan-thao-moc.json` (cập nhật)
  - `.agents/briefs/seed-data-v2/images/moc-lan-thao-moc.json` (tạo mới — 93 khoá ảnh Pixabay mới)
  - `tools/seed/.cache/images/thao-moc/*.webp` (tải và nén 93 tệp `.webp` mới)
  - `.agents/briefs/seed-data-v2/reports/moc-lan-thao-moc.md` (báo cáo này)
- **Không đụng**: `tools/seed/data/images.json`, mã nguồn dịch vụ/seed, worktree `/Users/Apple/Document/nexusmart`. Không commit, không chạy `make up`/`make seed`/`make e2e`.

---

## 1. Phần đã làm

- **Đổi tên miền phụ (`subdomain`)**: `moc-lan-thao-moc` → `moclan-botanics` theo bảng mục 1 hợp đồng.
- **Giữ nguyên khoá idempotent & thông tin cửa hàng**:
  - `slug`: `moc-lan-thao-moc`, `seller` (`Đặng Thảo Phương`, `0919745820`, `email_local: "moc-lan-thao-moc"`), `pickup_address` (`Tỉnh Lâm Đồng` mã `68` / `Phường Xuân Hương - Đà Lạt` mã `24781`, đã đối chiếu khớp API `localhost:48080/api/v1/shipping/provinces`), `logo_image` (`thao-moc/logo`), `banner_image` (`thao-moc/banner`).
  - Giữ toàn bộ 10 `key` sản phẩm cũ, 21 `sku_code` cũ, 2 slug bộ sưu tập cũ (`duong-da-diu-nhe-thao-moc`, `tinh-dau-va-cham-soc-co-the`), và 2 mã giảm giá cũ (`MOCLAN10`, `DALAT25`).
- **Nâng chuẩn 10 sản phẩm cũ**:
  - Chuyển toàn bộ `category_slug` từ cấp 2 (`cham-soc-co-the-toc`, `cham-soc-da`) sang lá cấp 3 hợp lệ trong `tools/seed/data/categories.json`.
  - Mở rộng mô tả từ ~387–444 ký tự lên 675–736 ký tự (5 câu mỗi sản phẩm, có thông số cụ thể, cách dùng, bảo quản và lưu ý an toàn; không dùng lời khẳng định chữa bệnh).
  - Loại bỏ 2 ảnh dùng chung giữa các sản phẩm cũ: tách `thao-moc/tinh-dau-la` khỏi `serum-duong-am-thao-moc-lo-nho-giot` (thay bằng `thao-moc/serum-thao-moc-mat-coi`), tách `thao-moc/oai-huong-nen` khỏi `nen-thom-sap-dau-nanh-tinh-dau` (thay bằng `thao-moc/nen-dau-nanh-hoa-hong` và `thao-moc/nen-dau-nanh-hu-nau`, cập nhật ảnh SKU tương ứng).
  - Đồng bộ bộ khoá `attributes` giữa các SKU trong cùng sản phẩm: sửa `MLT-XP03-B3` (`xa-phong-thao-moc-thu-cong`) dùng cùng cặp khoá `Khối lượng` + `Hương thơm` như 2 SKU còn lại; bổ sung `Hương thơm` để phân biệt 2 SKU của `nen-thom-sap-dau-nanh-tinh-dau`; chuẩn hoá ký hiệu `2 × 15 g` cho `MLT-SD08-B2`.
- **Bổ sung 30 sản phẩm mới → đủ 40 sản phẩm, 88 SKU**:
  - Trải đều trên cả 9 lá cấp 3 gợi ý cho ngành thảo mộc (4–5 sản phẩm mỗi lá).
  - Dải giá: **65.000₫ – 720.000₫** (từ túi thơm, tẩy tế bào chết môi, son dưỡng tới bộ quà tặng tinh dầu 4 mùi 4 × 30 ml và bộ khuếch tán que mây), mọi giá đều nguyên và chia hết cho 1.000.
  - Tồn kho: **5 SKU hết hàng (`stock = 0`, 5,7%)**, **9 SKU tồn thấp (`stock = 1..5`, 10,2%)**, còn lại 10–68.
  - Độ dài mô tả toàn bộ 40 sản phẩm: **672–770 ký tự** (5 câu mỗi sản phẩm), tuân thủ bảng thuật ngữ chuẩn (`glossary.md`), chính tả đặt dấu kiểu cũ và 0 từ khoá cấm.
- **Bộ sưu tập, mã giảm giá và cấu hình website**:
  - Mở rộng thành **5 bộ sưu tập** (8–10 sản phẩm/bộ), giữ nguyên 2 slug cũ và thêm 3 bộ mới (`xa-phong-va-cham-soc-co-the`, `cham-soc-toc-va-duong-tay-moi`, `huong-thom-thao-moc-va-qua-tang`).
  - Mở rộng thành **4 mã giảm giá**: giữ `MOCLAN10`, `DALAT25`, thêm `MOCLAN60` (giảm 60.000₫ đơn từ 450.000₫) và `BOTANIC12` (giảm 12% tối đa 90.000₫ đơn từ 600.000₫).
  - Cập nhật `site.config`: giữ template `minimal-fashion`, gán 6 `product_keys` tiêu biểu (kết hợp sản phẩm cũ và mới) vào khối `ml-featured`, cập nhật chữ hero/câu chuyện/chính sách/danh mục/SEO khớp đầy đủ 40 sản phẩm, giữ đúng nhãn `Cửa hàng mẫu minh hoạ nền tảng NexusMart.` và `Ảnh minh hoạ: Pixabay.`.

---

## 2. Bảng lá danh mục cấp 3 → số sản phẩm

| Lá danh mục cấp 3 (`category_slug`) | Tên danh mục | SP cũ | SP mới | Tổng SP |
| --- | --- | ---: | ---: | ---: |
| `tinh-dau-thien-nhien` | Tinh dầu thiên nhiên | 2 | 3 | **5** |
| `xa-phong-sua-tam` | Xà phòng & Sữa tắm | 1 | 4 | **5** |
| `dau-goi-cham-soc-toc` | Dầu gội & Chăm sóc tóc | 1 | 4 | **5** |
| `duong-the-muoi-tam` | Tẩy tế bào chết, muối tắm & Dưỡng thể | 2 | 3 | **5** |
| `xit-thom-sap-thom-thao-moc` | Xịt thơm & Sáp thơm thảo mộc | 0 | 4 | **4** |
| `nen-thom-khuech-tan-huong` | Nến thơm & Khuếch tán hương | 1 | 3 | **4** |
| `kem-duong-am` | Kem dưỡng ẩm | 1 | 3 | **4** |
| `nuoc-can-bang-tinh-chat` | Nước cân bằng & Tinh chất | 1 | 3 | **4** |
| `duong-moi-duong-mat` | Dưỡng môi & Dưỡng mắt | 1 | 3 | **4** |
| **Tổng** | **9 lá cấp 3** | **10** | **30** | **40** |

---

## 3. Thống kê ảnh mới & quy trình kiểm tra trực quan

- **Số ảnh mới trong `.agents/briefs/seed-data-v2/images/moc-lan-thao-moc.json`**: **93 ảnh** (`thao-moc/*`), tổng dung lượng cache `.webp` **7.381,2 KB (7,21 MB)**, mọi tệp đều `<= 200 KB` và cạnh dài `<= 1200 px`.
- **Tổng ảnh tham chiếu trong shop**: **119 khoá ảnh** (26 ảnh cũ trong `tools/seed/data/images.json` gồm logo, banner, 24 ảnh SP cũ + 93 ảnh mới trong file mảnh). 0 ảnh logo/banner dùng cho sản phẩm; 0 ảnh dùng chung giữa 2 sản phẩm; 0 khoá hoặc Pixabay ID trùng với `images.json` và toàn bộ các file mảnh ảnh của các worker khác (đã thay toàn bộ 17 ID ban đầu bị trùng do chạy song song với `my-pham-sen-hong`).
- **Kiểm tra trực quan đúng giới hạn phiên**:
  - Chỉ mở xem bảng ảnh 4×3 (240 px/ô) đặt ngoài repo tại `/tmp/agy-moc-lan-thao-moc/`, không mở trực tiếp tệp xem trước hoặc `.webp` cỡ lớn.
  - Sau khi nén `.webp`, đã ghép bảng kiểm tra toàn bộ **93/93 tệp `.webp`**; qua đó phát hiện và thay kịp thời 4 ảnh bị lệch ô ở bảng tìm kiếm ban đầu (`nen-dau-nanh-hu-nau`, `bo-tinh-dau-4-mui-1`, `bo-tinh-dau-4-mui-2`, `sua-tam-sa-chanh-1`), sau đó tải lại và xem bảng xác nhận đạt 93/93 ảnh sạch, đúng sản phẩm, không chữ/logo thương hiệu.
- **Lưu ý môi trường `ffmpeg` trên máy Mac**:
  - Bản `/opt/homebrew/bin/ffmpeg` hiện tại trên máy không biên dịch bộ mã `libwebp`. Không sửa `tools/seed/fetch-images.mjs` và không cài/đổi gói hệ thống; đã dùng script tạm ngoài repo (`/tmp/agy-moc-lan-thao-moc/fetch_pillow.mjs`) nhập trực tiếp `resolveDownloadUrl`/`fetchImageBytesWithRetry`/`runFetchQueue` từ `tools/seed/fetch-images.mjs` (giữ nguyên kiểm tra `isAiGenerated`/`isLowQuality`/`type === "photo"` và nhịp gọi Pixabay) kết hợp `Pillow 11.3.0` (`webp: True`) để nén WebP đúng hồ sơ `<= 1200 px`, `<= 200 KB`, xoá EXIF vào `tools/seed/.cache/images/`, sau đó chạy nguyên bản `tools/seed/fetch-images.mjs` để xác thực toàn bộ 93 tệp.

---

## 4. Đầu ra các bước kiểm tra

### 4.1. Đầu ra `fetch-images.mjs`
```text
$ PIXABAY_API_KEY="$(sed -n 's/^PIXABAY_API_KEY=//p' .env)" SEED_IMAGE_MANIFEST=.agents/briefs/seed-data-v2/images/moc-lan-thao-moc.json node tools/seed/fetch-images.mjs

DONE 93 ảnh (tải mới: 0, dùng cache: 93), tổng 7381.2 KB (7.21 MB) tại /Users/Apple/Document/nexusmart-seed/tools/seed/.cache/images
```

### 4.2. Đầu ra đoạn tự kiểm `node -e`
```json
{
  "slug": "moc-lan-thao-moc",
  "subdomain": "moclan-botanics",
  "products": 40,
  "skus": 88,
  "zeroStock": "5 (5.7%)",
  "lowStock": "9 (10.2%)",
  "priceRangeVnd": "65,000..720,000",
  "descChars": "672..770",
  "sentences": "5..5",
  "collections": 5,
  "vouchers": 4,
  "totalReferencedImages": 119,
  "newShardImages": 93,
  "totalLevel3LeavesInCatalog": 170,
  "leafCounts": {
    "tinh-dau-thien-nhien": 5,
    "xa-phong-sua-tam": 5,
    "dau-goi-cham-soc-toc": 5,
    "duong-the-muoi-tam": 5,
    "kem-duong-am": 4,
    "nuoc-can-bang-tinh-chat": 4,
    "duong-moi-duong-mat": 4,
    "nen-thom-khuech-tan-huong": 4,
    "xit-thom-sap-thom-thao-moc": 4
  },
  "errors": []
}
```

### 4.3. Đầu ra `cd tools/seed && node --test lib/verticals.test.mjs`
```text
ℹ tests 13
ℹ suites 0
ℹ pass 12
ℹ fail 1
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
```
- **12/13 test xanh**.
- **1 test đỏ (`T33`)**: `AssertionError [ERR_ASSERTION]: dev check failed for bac-chau-khe` — nguyên nhân là test T33 đối chiếu toàn bộ cửa hàng trong `tools/seed/data/shops/*.json` với `tools/seed/data/images.json` chính, trong khi các file mảnh ảnh của worker (`.agents/briefs/seed-data-v2/images/*.json`, trong đó có `bac-chau-khe.json` và `moc-lan-thao-moc.json`) chưa được manager gộp vào `tools/seed/data/images.json`. Đúng theo hướng dẫn, không sửa `images.json` hay mã test.

---

## 5. Phần chưa xong / cần manager xử lý tiếp

- Không còn mục tồn đọng trong phạm vi của worker `moc-lan-thao-moc`.
- Chờ manager gộp `.agents/briefs/seed-data-v2/images/moc-lan-thao-moc.json` cùng các file mảnh khác vào `tools/seed/data/images.json`, chạy lại `lib/verticals.test.mjs` (T33 sẽ xanh sau khi gộp manifest), và chạy `make seed` / nghiệm thu E2E.
