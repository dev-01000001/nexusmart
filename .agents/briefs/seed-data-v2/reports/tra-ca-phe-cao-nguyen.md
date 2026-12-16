# Báo cáo Worker nội dung `tra-ca-phe-cao-nguyen` — `seed-data-v2`

- **Phạm vi phụ trách**: shop cũ `tra-ca-phe-cao-nguyen` (`subdomain` mới: `caonguyen-coffee`) trong worktree `/Users/Apple/Document/nexusmart-seed`.
- **Tệp đã tạo / cập nhật**:
  - `.agents/briefs/seed-data-v2/images/tra-ca-phe-cao-nguyen.json` (tạo mới — **88 khoá ảnh** Pixabay cho 31 sản phẩm còn thiếu).
  - `tools/seed/.cache/images/tra-ca-phe/*.webp` (tải và nén mới **88 tệp `.webp`**, tổng **8.404,8 KB / 8,21 MB**, mỗi tệp `<= 200 KB`).
  - `tools/seed/data/shops/tra-ca-phe-cao-nguyen.json` (rà soát và chỉnh nhỏ 2 điểm đạt chuẩn hợp đồng, giữ nguyên toàn bộ khoá cũ).
  - `.agents/briefs/seed-data-v2/reports/tra-ca-phe-cao-nguyen.md` (báo cáo này).
- **Không đụng**: `tools/seed/data/images.json`, file shop khác, mã nguồn `tools/seed/*.mjs`; không commit; không chạy `make up`/`make seed`/`make e2e`.

---

## 1. Phần đã làm

1. **Bổ sung đủ 88 ảnh Pixabay còn thiếu cho 31 sản phẩm**:
   - Đọc tên, mô tả và biến thể SKU của toàn bộ 31 sản phẩm có khoá ảnh thiếu trong `tools/seed/data/shops/tra-ca-phe-cao-nguyen.json`:
     - SP #1 (`ca-phe-hat-robusta-buon-ma-thuot`): 1 ảnh mới `tra-ca-phe/robusta-rang-dam` thay cho `tra-ca-phe/logo` trước đây.
     - SP #11–#40 (30 SP mới): 87 ảnh mới trải đủ 6 nhóm hàng (cà phê hạt, cà phê bột & túi lọc, trà lá, trà hoa thảo mộc, bột matcha/chai/cacao, dụng cụ pha chế).
   - Toàn bộ ảnh ứng viên được xem qua **bảng ảnh contact sheet 4×3** (240 px/ô đặt tại `/tmp/agy-tra-ca-phe-cao-nguyen/`, không mở trực tiếp ảnh preview gốc) trước khi chọn; loại bỏ ảnh lộ logo/nhãn thương hiệu (như nhãn hộp trà, chữ trên ly, biểu tượng ấm Moka), ảnh có người làm chủ thể, ảnh PNG cắt nền lỗi.
   - Khớp ảnh theo biến thể màu sắc/chất liệu SKU:
     - `am-pha-ca-phe-moka-pot-nhom-duc`: `moka-pot-1` (ấm đen nhám cho SKU 6 tách Đen nhám), `moka-pot-2` (ấm nhôm bạc cổ điển cho SKU 3 tách Bạc nhôm), `moka-pot-3` (cận cảnh chiết xuất trong ấm bát giác).
     - `coi-xay-ca-phe-cam-tay-luoi-thep`: `coi-xay-tay-1` (gỗ sồi vàng & đồng), `coi-xay-tay-2` (gỗ óc chó nâu & thép), `coi-xay-tay-3` (cối xay gỗ cổ điển kèm túi hạt).
     - `am-rot-co-ngong-pha-pour-over`: `am-co-ngong-1` (ấm cổ ngỗng đen nhám 600 ml), `am-co-ngong-2` (ấm cổ ngỗng inox bạc sóng vân 800 ml), `am-co-ngong-3` (cận cảnh rót dòng mảnh Pour-Over).
   - Ghi ngay vào `.agents/briefs/seed-data-v2/images/tra-ca-phe-cao-nguyen.json` sau từng nhóm sản phẩm, kiểm tra không trùng `id` Pixabay với `tools/seed/data/images.json` và với toàn bộ file mảnh của các worker song song khác (đã đổi kịp 4 ảnh trùng với `bep-nho-tien-ich`, `dac-san-miet-vuon`, `may-tre-phu-vinh`).
2. **Rà soát và tinh chỉnh nhỏ `tools/seed/data/shops/tra-ca-phe-cao-nguyen.json`** (giữ nguyên mọi `key`, `slug`, `sku_code`, mã voucher, slug bộ sưu tập, `seller`, `pickup_address`, khoá ảnh):
   - SP #12 (`ca-phe-hat-arabica-cau-dat-rang-sang`): bỏ tên nhãn hiệu đăng ký (`V60`, `Chemex`, `AeroPress`) trong câu mô tả sang cách gọi chung (`phễu lọc giấy Pour-Over, bình rót thủy tinh, bình ép thủ công`).
   - SP #15 (`ca-phe-hat-honey-dak-lak-rang-moc`): đặt biến thể phụ thứ 3 (`TCN-HY15-1KG`) có `stock: 0` để tỷ lệ SKU hết hàng đạt **4/86 (4,7%)** sát chuẩn ~5% (cùng **10/86 = 11,6%** SKU tồn thấp 1–5).
   - Xác minh địa chỉ lấy hàng (`Tỉnh Đắk Lắk` mã `66`, `Phường Buôn Ma Thuột` mã `24133`, `cod_supported: true`) qua API audit `http://localhost:48080/api/v1/shipping/provinces`.

---

## 2. Bảng lá danh mục cấp 3 → số sản phẩm

| Lá danh mục cấp 3 (`category_slug`) | Tên danh mục | SP cũ | SP mới | Tổng SP |
|---|---|---:|---:|---:|
| `ca-phe-hat` | Cà phê hạt | 2 | 5 | **7** |
| `ca-phe-bot` | Cà phê bột & Túi lọc | 1 | 6 | **7** |
| `tra-xanh-tra-den` | Trà xanh, Ô Long & Hồng trà | 3 | 4 | **7** |
| `tra-hoa-thao-moc` | Trà hoa & Thảo mộc | 2 | 5 | **7** |
| `bot-tra-matcha-cacao` | Bột trà Matcha & Cacao | 1 | 5 | **6** |
| `dung-cu-pha-che` | Dụng cụ pha chế | 1 | 5 | **6** |
| **Tổng** | **6 lá cấp 3** | **10** | **30** | **40** |

---

## 3. Thống kê ảnh mới & lưu ý công cụ nén WebP

- **Tổng ảnh tham chiếu trong shop**: **115 khoá** (`logo_image`, `banner_image`, 113 khoá ảnh sản phẩm/SKU/bộ sưu tập), gồm **27 khoá cũ** có sẵn trong `tools/seed/data/images.json` và **88 khoá mới** trong `.agents/briefs/seed-data-v2/images/tra-ca-phe-cao-nguyen.json`.
- **Tổng dung lượng 88 tệp `.webp` mới**: **8.404,8 KB (8,21 MB)** tại `tools/seed/.cache/images/tra-ca-phe/`, mọi tệp đều `<= 200 KB` và cạnh dài `<= 1200 px`.
- **Kiểm tra trực quan sau tải**: đã ghép **49 tệp `.webp`** đại diện đủ 31 sản phẩm mới cập nhật vào 5 bảng contact sheet 4×3 (`240 px/ô` tại `/tmp/agy-tra-ca-phe-cao-nguyen/verify-webp-{1..5}.jpg`) và mở kiểm tra trực tiếp từng bảng: đúng sản phẩm/biến thể, rõ nét, không vỡ hình, không chữ hay logo.
- **Lưu ý môi trường `ffmpeg` trên máy Mac hiện tại**:
  - Bản `/opt/homebrew/bin/ffmpeg` 9.0.1 trên máy không bật `--enable-libwebp` nên khi chạy trực tiếp `fetch-images.mjs` cho ảnh chưa có trong cache bị báo `Unknown encoder 'libwebp'`.
  - Không sửa `tools/seed/fetch-images.mjs` và không đổi gói hệ thống; đã chạy script tạm ngoài repo (`/tmp/agy-tra-ca-phe-cao-nguyen/fetch-via-sharp.mjs`) dùng chính `resolveDownloadUrl` + `fetchImageBytesWithRetry` của `fetch-images.mjs` (kiểm `isAiGenerated`, `isLowQuality`, `type === "photo"`, giãn cách `1000 ms`) kết hợp `sharp` (từ `web/node_modules`) để nén WebP cùng profile `1200/960/800 px`, `<= 200 KB`, ghép nền trắng và xoá EXIF, sau đó chạy lại nguyên bản `fetch-images.mjs` để xác thực toàn bộ 88 tệp.

---

## 4. Đầu ra các bước kiểm tra

### 4.1. Đầu ra `fetch-images.mjs`
```text
$ PIXABAY_API_KEY="$(sed -n 's/^PIXABAY_API_KEY=//p' .env)" SEED_IMAGE_MANIFEST=.agents/briefs/seed-data-v2/images/tra-ca-phe-cao-nguyen.json node tools/seed/fetch-images.mjs

DONE 88 ảnh (tải mới: 0, dùng cache: 88), tổng 8404.8 KB (8.21 MB) tại /Users/Apple/Document/nexusmart-seed/tools/seed/.cache/images
```

### 4.2. Đầu ra đoạn tự kiểm `node -e`
```json
{
  "ok": true,
  "errors": [],
  "summary": {
    "slug": "tra-ca-phe-cao-nguyen",
    "subdomain": "caonguyen-coffee",
    "products": 40,
    "skus": 86,
    "zeroStock": "4 (4.7%)",
    "lowStock": "10 (11.6%)",
    "priceRangeVnd": "65,000..595,000",
    "descChars": "641..743",
    "collections": 5,
    "vouchers": 3,
    "totalReferencedImages": 115,
    "existingImagesReused": 27,
    "newImagesInShard": 88,
    "leafCountTotal": 170,
    "leafCounts": {
      "ca-phe-hat": 7,
      "ca-phe-bot": 7,
      "dung-cu-pha-che": 6,
      "tra-xanh-tra-den": 7,
      "tra-hoa-thao-moc": 7,
      "bot-tra-matcha-cacao": 6
    }
  }
}
```
Kiểm tra đạt toàn bộ tiêu chí:
- JSON hợp lệ; đúng 40 SP, 86 SKU, 5 bộ sưu tập (6–12 SP/bộ), 3 voucher.
- Không trùng `key`, `slug`, `sku_code`, mã voucher, `phone` với toàn bộ shop khác trong `tools/seed/data/shops/` và `web/src/data/products.ts`.
- Không trùng khoá ảnh và không trùng Pixabay `id` với `tools/seed/data/images.json` và toàn bộ file mảnh trong `.agents/briefs/seed-data-v2/images/`.
- 100% `category_slug` là lá cấp 3 trong `tools/seed/data/categories.json`.
- 115/115 khoá ảnh tham chiếu có mặt trong manifest và có tệp `.webp` (`<= 200 KB`) trong cache; không SP nào dùng ảnh logo/banner; không 2 SP dùng chung ảnh; mọi SKU dùng ảnh thuộc mảng `images` của SP.
- Giá nguyên chia hết 1.000; `stock` và `weight_grams` nguyên hợp lệ; mọi SKU trong cùng SP có cùng bộ khoá `attributes`; 0 từ khoá cấm trong `tools/seed/data/banned-keywords.json`; `site.config` sạch ký tự/token cấm và mã màu `#RRGGBB`.

### 4.3. Đầu ra `node --test lib/verticals.test.mjs`
```text
$ cd tools/seed && node --test lib/verticals.test.mjs
ℹ tests 13
ℹ suites 0
ℹ pass 12
ℹ fail 1
```
- 12/13 test xanh.
- Duy nhất `T33` đỏ do bài kiểm này đọc toàn bộ shop trong `tools/seed/data/shops/` (khởi phát lỗi từ `bac-chau-khe`) và đối chiếu trực tiếp với `tools/seed/data/images.json` gốc chưa gộp các file mảnh `.agents/briefs/seed-data-v2/images/*.json` (theo quy định ownership worker không sửa `images.json`). Không sửa mã nguồn test.

---

## 5. Phần chưa xong / chờ manager

- Không còn hạng mục tồn đọng trong phạm vi worker `tra-ca-phe-cao-nguyen`.
- Chờ manager gộp `.agents/briefs/seed-data-v2/images/tra-ca-phe-cao-nguyen.json` (88 khoá) cùng các file mảnh khác vào `tools/seed/data/images.json`, chạy lại `verticals.test.mjs`, `make seed` và commit.
