# Báo cáo Worker `bep-nho-tien-ich` — `seed-data-v2`

- **Phạm vi phụ trách**: 1 cửa hàng cũ `bep-nho-tien-ich` trong worktree `/Users/Apple/Document/nexusmart-seed` (không chạm `/Users/Apple/Document/nexusmart`).
- **Tệp đã sửa / tạo**:
  - `tools/seed/data/shops/bep-nho-tien-ich.json` (cập nhật)
  - `.agents/briefs/seed-data-v2/images/bep-nho-tien-ich.json` (tạo mới — **87** khóa ảnh mới)
  - `tools/seed/.cache/images/bep-nho/*.webp` (tải và nén **87** tệp ảnh WebP mới)
  - `.agents/briefs/seed-data-v2/reports/bep-nho-tien-ich.md` (báo cáo này)
- **Không đụng**: `tools/seed/data/images.json`, `tools/seed/fetch-images.mjs`, mọi tệp shop/ảnh của worker khác; không commit; không chạy `make up` / `make seed` / `make e2e`.

---

## 1. Phần đã làm

### 1.1. Thông tin cửa hàng & khóa idempotent
- Đổi `subdomain`: `bep-nho-tien-ich` → `bepnho-kitchen`.
- Giữ nguyên: `slug` (`bep-nho-tien-ich`), `name` (`Bếp Nhỏ Tiện Ích`), `seller` (`Trần Minh Khang`, `0905673419`, `email_local: "bep-nho-tien-ich"`), `pickup_address` (`Thành phố Đà Nẵng` / `Phường Hải Châu`), `logo_image` (`bep-nho/logo`), `banner_image` (`bep-nho/banner`), toàn bộ **10** `key` sản phẩm cũ, **23** `sku_code` cũ, **2** slug bộ sưu tập cũ (`bua-sang-va-pha-che-nhanh`, `nau-nuong-va-lam-banh-tai-nha`), và **2** mã giảm giá cũ (`BEPNHO10`, `GIADUNG40`).

### 1.2. Nâng chuẩn 10 sản phẩm cũ
- Ánh xạ lại `category_slug` từ danh mục cấp 2 (`gia-dung-dien-nho`) sang 7 lá cấp 3 đúng ngành trong `tools/seed/data/categories.json`.
- Mở rộng mô tả toàn bộ 10 sản phẩm cũ lên 696–780 ký tự (5 câu mỗi mô tả), bổ sung đầy đủ thông số kỹ thuật có đơn vị, cách sử dụng, bảo quản và chế độ bảo hành; kiểm chính tả theo bảng thuật ngữ (dấu kiểu cũ: `thủy`, `khóa`, `hủy`, `hóa`, `xóa`).
- Loại bỏ trùng ảnh logo ở sản phẩm cũ: trước đây `bep-nho/am-thuy-tinh-1` dùng cùng Pixabay ID `#357186` với `bep-nho/logo`; đã thay bằng khóa ảnh mới `bep-nho/am-thuy-tinh-led` (Pixabay `#357174`) trên sản phẩm `am-sieu-toc-thuy-tinh-den-led-18l` (cả mảng `images`, SKU `BNT-AS01-15L` lẫn ảnh bìa bộ sưu tập `bua-sang-va-pha-che-nhanh`).

### 1.3. Mở rộng danh mục, bộ sưu tập, mã giảm giá & website cửa hàng
- **Sản phẩm & SKU**: thêm **30** sản phẩm mới → đủ **40** sản phẩm, **101** SKU (`stock = 0`: **5** SKU = **5,0%**; `stock = 1..5`: **10** SKU = **9,9%**), dải giá **115.000₫ – 3.690.000₫** (chia hết cho 1.000₫), độ dài mô tả **696–819 ký tự** (**5–6 câu**), mọi SKU trong cùng sản phẩm có cùng bộ khóa `attributes`.
- **Bộ sưu tập**: mở rộng từ 2 lên **5** bộ sưu tập (`bua-sang-va-pha-che-nhanh`, `nau-nuong-va-lam-banh-tai-nha`, `goc-pha-ca-phe-tai-nha`, `bep-dien-lau-nuong-can-ho`, `noi-chao-va-so-che-bep-gia-dinh`), mỗi bộ **8–9 sản phẩm**, phủ đủ toàn bộ 40 sản phẩm.
- **Mã giảm giá**: giữ `BEPNHO10`, `GIADUNG40`; thêm 2 mã mới duy nhất toàn repo là `BEPNHO100` (giảm cố định 100.000₫ đơn từ 1.200.000₫) và `LAMBANH12` (giảm 12% tối đa 150.000₫ đơn từ 800.000₫).
- **`site.config`**: giữ nguyên template `multi-sku-catalog` và nhãn `Cửa hàng mẫu minh hoạ nền tảng NexusMart.` cùng `Ảnh minh hoạ: Pixabay.`; gán `product_keys` (8 sản phẩm tiêu biểu cũ + mới) cho section `bnt-featured`; cập nhật nội dung `announcement_text`, hero, story, catalog intro và metadata tìm kiếm khớp danh mục 40 sản phẩm thuộc 8 nhóm thiết bị.

---

## 2. Bảng lá danh mục cấp 3 → số sản phẩm

| Lá danh mục cấp 3 (`category_slug`) | Tên danh mục | SP cũ | SP mới | Tổng SP |
| --- | --- | ---: | ---: | ---: |
| `am-sieu-toc-binh-thuy-dien` | Ấm siêu tốc & Bình thủy điện | 1 | 4 | **5** |
| `may-xay-may-ep-trai-cay` | Máy xay & Máy ép trái cây | 1 | 4 | **5** |
| `may-pha-ca-phe-do-uong` | Máy pha cà phê & Đồ uống | 2 | 3 | **5** |
| `may-nuong-lo-nuong-noi-chien` | Máy nướng, lò nướng & Nồi chiên | 2 | 3 | **5** |
| `may-tron-bot-danh-trung` | Máy trộn bột & Đánh trứng | 1 | 4 | **5** |
| `noi-dien-bep-dien-mini` | Nồi điện & Bếp điện mini | 0 | 5 | **5** |
| `noi-chao-dung-cu-nau-an` | Nồi chảo & Dụng cụ nấu ăn | 1 | 4 | **5** |
| `dung-cu-so-che-lam-banh` | Dụng cụ sơ chế & Làm bánh | 2 | 3 | **5** |
| **Tổng** | **8 lá cấp 3** | **10** | **30** | **40** |

---

## 3. Thống kê ảnh mới & kiểm tra trực quan

- **Số ảnh mới trong `.agents/briefs/seed-data-v2/images/bep-nho-tien-ich.json`**: **87** ảnh (`bep-nho/*`), tổng dung lượng cache WebP **6.757,4 KB (6,60 MB)**, tệp lớn nhất **190,4 KB** (`<= 200 KB`), cạnh dài `<= 1200 px`.
- **Tổng ảnh được shop tham chiếu**: **115** ảnh (28 ảnh giữ từ `tools/seed/data/images.json` + 87 ảnh mới), 0 ảnh logo/banner dùng cho sản phẩm (kể cả so theo Pixabay ID), 0 ảnh dùng chung giữa 2 sản phẩm.
- **Tuân thủ giới hạn ảnh trong phiên**:
  - Toàn bộ quá trình chọn ảnh chỉ xem qua bảng ảnh 4×3 (ô 240 px, ~80–120 KB/bảng) đặt ngoài repo trong `/tmp/agy-bep-nho-tien-ich/` — không mở trực tiếp ảnh xem trước hay tệp `.webp` cỡ lớn.
  - Ghi từng đợt sản phẩm và khóa ảnh ra đĩa ngay sau khi chọn.
  - Đã loại bỏ các ảnh có thương hiệu/logo lộ diện (Brewista, Dualit, Cosori, Samsung, Bosch, KitchenAid, Le Creuset), ảnh minh họa/vector và ảnh lấy người làm chủ thể.
  - Sau khi tải `.webp`, đã ghép **24 tệp `.webp` mới** trải đều toàn bộ 8 nhóm sản phẩm vào 2 bảng kiểm tra (`verify_webp_1.jpg`, `verify_webp_2.jpg`, ô 240 px bằng `ffmpeg`) và xem kiểm tra trực quan — cả 24 ảnh đều sắc nét, đúng sản phẩm, không lỗi nén hay sai chủ thể.
- **Lưu ý môi trường `ffmpeg` trên máy Mac**:
  - Bản `ffmpeg` trên máy không bật encoder `libwebp`, nên đã tải từ API Pixabay (giữ nguyên kiểm tra `isAiGenerated !== true`, `isLowQuality !== true`, `type === "photo"` và giãn nhịp 429) và nén WebP bằng `Pillow 11.3.0` qua script tạm ngoài repo (`/tmp/agy-bep-nho-tien-ich/fetch_webp_pillow.py`), sau đó chạy lại nguyên bản `tools/seed/fetch-images.mjs` để xác thực toàn bộ 87 tệp cache.

---

## 4. Đầu ra các bước kiểm tra

### 4.1. Đầu ra `fetch-images.mjs`
```text
$ PIXABAY_API_KEY="$(sed -n 's/^PIXABAY_API_KEY=//p' .env)" SEED_IMAGE_MANIFEST=.agents/briefs/seed-data-v2/images/bep-nho-tien-ich.json node tools/seed/fetch-images.mjs

DONE 87 ảnh (tải mới: 0, dùng cache: 87), tổng 6757.4 KB (6.60 MB) tại /Users/Apple/Document/nexusmart-seed/tools/seed/.cache/images
```

### 4.2. Đầu ra đoạn tự kiểm `node -e` (cấu trúc, danh mục, nội dung, ảnh, từ khóa cấm)
```json
{
  "slug": "bep-nho-tien-ich",
  "subdomain": "bepnho-kitchen",
  "products": 40,
  "skus": 101,
  "zeroStock": "5 (5.0%)",
  "lowStock": "10 (9.9%)",
  "priceRangeVnd": "115,000..3,690,000",
  "descChars": "696..819",
  "sentences": "5..6",
  "collections": 5,
  "vouchers": [
    "BEPNHO10",
    "GIADUNG40",
    "BEPNHO100",
    "LAMBANH12"
  ],
  "referencedImages": 115,
  "fragNewImages": 87,
  "webpMissing": 0,
  "webpOversize": 0,
  "maxWebpKB": "190.4",
  "leafCounts": {
    "am-sieu-toc-binh-thuy-dien": 5,
    "may-xay-may-ep-trai-cay": 5,
    "may-pha-ca-phe-do-uong": 5,
    "may-nuong-lo-nuong-noi-chien": 5,
    "may-tron-bot-danh-trung": 5,
    "dung-cu-so-che-lam-banh": 5,
    "noi-chao-dung-cu-nau-an": 5,
    "noi-dien-bep-dien-mini": 5
  },
  "errors": []
}
```

### 4.3. Kiểm tra không trùng toàn repo (đối chiếu 19 tệp shop khác + `web/src/data/products.ts`, `vouchers.ts` + toàn bộ mảnh ảnh khác)
```text
{
  otherShopFilesChecked: 19,
  otherKeys: 841,
  otherSkus: 1946,
  otherVouchers: 73,
  otherFragKeys: 2041,
  collisions: []
}
```

### 4.4. Kiểm tra bằng `tools/seed/lib/verticals.mjs` (chế độ prod nghiêm ngặt với manifest gộp trong bộ nhớ)
```text
verticals collectShopImageKeys: 115 strict check (prod mode): {
  missingInManifest: [],
  missingFiles: [],
  fallbackKeys: [],
  missing: []
}
```

### 4.5. Kết quả `cd tools/seed && node --test lib/verticals.test.mjs`
- **12/13 test pass**; **1 test fail (`T33`)**: `AssertionError: dev check failed for bac-chau-khe` vì test `T33` nạp trực tiếp `tools/seed/data/images.json` (chưa được manager gộp các mảnh `.agents/briefs/seed-data-v2/images/*.json` của các worker song song). Không sửa code test/seed theo đúng ownership.

---

## 5. Phần chưa xong

- Không có phần việc còn thiếu trong phạm vi worker `bep-nho-tien-ich`. Chờ manager gộp `.agents/briefs/seed-data-v2/images/bep-nho-tien-ich.json` vào `tools/seed/data/images.json`, chạy lại `verticals.test.mjs` và nạp `make seed`.
