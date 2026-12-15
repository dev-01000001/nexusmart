# Báo cáo Worker nội dung `nha-co-be` — `seed-data-v2`

- **Phạm vi phụ trách**: 1 cửa hàng cũ `nha-co-be` (`Nhà Có Bé`) trong worktree `/Users/Apple/Document/nexusmart-seed`
- **Tệp đã sửa / tạo**:
  - `tools/seed/data/shops/nha-co-be.json` (cập nhật)
  - `.agents/briefs/seed-data-v2/images/nha-co-be.json` (tạo mới — 95 khoá ảnh)
  - `tools/seed/.cache/images/nha-co-be/*.webp` (tải và nén 95 tệp WebP mới, tổng 7.824,4 KB)
  - `.agents/briefs/seed-data-v2/reports/nha-co-be.md` (báo cáo này)
- **Không đụng**: `tools/seed/data/images.json`, mã nguồn công cụ, không commit, không chạy `make up`/`make seed`/`make e2e`.

---

## 1. Phần đã làm

- **Đổi `subdomain`**: `nha-co-be` → `nhacobe-kids` theo mục 1 hợp đồng.
- **Giữ nguyên khoá idempotent**: giữ `slug` (`nha-co-be`), `seller` (`Nguyễn Thảo Vy`, `0934812605`, `email_local: "nha-co-be"`), `pickup_address` (`Thành phố Hồ Chí Minh`, `Phường Phú Nhuận`), `logo_image`, `banner_image`, toàn bộ 10 `key` sản phẩm cũ, 21 `sku_code` cũ, 2 slug bộ sưu tập cũ (`do-choi-go-va-sang-tao`, `do-dung-cham-soc-me-va-be`) và 2 mã giảm giá cũ (`NHACOBE10`, `MEVABE25`).
- **Chuẩn hoá 10 sản phẩm cũ**:
  - Chuyển toàn bộ `category_slug` từ cấp 2 (`do-choi-giao-duc`, `do-dung-cho-be`, `cham-soc-me-bau-sau-sinh`) sang đúng lá cấp 3 trong `leaves.md`.
  - Mở rộng mô tả lên 615–704 ký tự (5 câu mỗi sản phẩm), đầy đủ thông số có đơn vị, cách dùng, bảo quản và lưu ý; thống nhất chính tả kiểu cũ (`hủy, xóa, khóa, hóa, thủy, lũy`).
  - Loại bỏ ảnh banner/logo và ảnh dùng chung giữa các sản phẩm:
    - `bo-xep-hinh-go-tu-nhien-36-chi-tiet`: thay `nha-co-be/xep-hinh-mau` (trùng Pixabay ID `#503109` với `nha-co-be/logo`), bỏ `nha-co-be/xep-hinh-chu` (dùng riêng cho SP 2) và `nha-co-be/ban-do-choi-go` (ảnh khung bàn rỗng) bằng 3 ảnh khối gỗ thật (`khoi-go-hinh-hoc-mau`, `khoi-go-trong-hop`, `khoi-go-xep-thanh-pho`).
    - `tau-hoa-go-son-an-toan-cho-be`: giữ `tau-go-xanh`, thay `ban-do-choi-go` bằng `tau-go-nhieu-toa-mau` và `tau-go-moc-tu-nhien`.
    - `bo-khan-tam-va-chan-xo-cotton-4-lop`: giữ `khan-xo-cotton`, bổ sung 2 ảnh (`khan-cotton-pastel-xep-chong`, `khan-cotton-mem-ghi-kem`) để đủ 3 ảnh.
    - `cui-go-son-goc-nuoc-da-nang-cho-be`: giữ `cui-go-trang`, thay `nha-co-be/banner` (cả ở mảng `images` và SKU `NCB-CG09-FULL`) bằng `cui-go-trang-kem-dem` và `cui-go-trang-phong-be`.
    - `giay-tap-di-de-mem-thoang-khi`: giữ nguyên `sku_code` `NCB-GD07-LEN`, sửa nhãn màu từ "Xanh pastel" → "Hồng pastel" khớp đúng ảnh `giay-len-so-sinh`.
- **Bổ sung 30 sản phẩm mới → đủ 40 sản phẩm, 101 SKU**:
  - Phân bổ đều cả 10 lá danh mục gợi ý (3–5 SP/lá), dải giá 65.000₫ – 2.980.000₫ (chia hết cho 1.000).
  - Tồn kho: **5 SKU hết hàng** (`stock = 0`, 5,0%) và **10 SKU sắp hết** (`stock = 1..5`, 9,9%).
  - Trà thảo mộc cho mẹ sau sinh (`tra-hoa-cuc-thao-moc-khong-caffeine-cho-me-sau-sinh`) không khẳng định chữa bệnh và ghi rõ "không phải là thuốc".
- **Bộ sưu tập (5 bộ, 8–10 SP/bộ)**:
  - Giữ 2 bộ cũ (`do-choi-go-va-sang-tao`: 9 SP, đổi `cover_image` sang `nha-co-be/khoi-go-hinh-hoc-mau`; `do-dung-cham-soc-me-va-be`: 10 SP) và thêm 3 bộ mới (`an-dam-va-giac-ngu-em-ai`: 8 SP, `thu-bong-va-van-dong-dau-doi`: 9 SP, `me-bau-va-sau-sinh-an-tam`: 10 SP).
- **Mã giảm giá (4 mã)**: giữ `NHACOBE10`, `MEVABE25` và thêm 2 mã mới duy nhất toàn repo (`NHACOBE60`, `DOCHOIGO12`).
- **Cập nhật `site.config`**: giữ nguyên template `one-page-launch`, nhãn `Cửa hàng mẫu minh hoạ nền tảng NexusMart.` và `Ảnh minh hoạ: Pixabay.`; gán 6 `product_keys` tiêu biểu (kết hợp SP cũ và mới) vào khối `ncb-featured`; cập nhật nội dung announcement, hero, giới thiệu, chính sách và SEO khớp danh mục 40 sản phẩm.

---

## 2. Bảng lá danh mục cấp 3 → số sản phẩm

| Lá danh mục cấp 3 (`category_slug`) | Tên danh mục | SP cũ | SP mới | Tổng SP |
| --- | --- | ---: | ---: | ---: |
| `do-choi-go-montessori` | Đồ chơi gỗ & Montessori | 3 | 2 | **5** |
| `do-choi-nghe-thuat-thu-cong-be` | Đồ chơi vẽ & Thủ công cho bé | 1 | 3 | **4** |
| `thu-bong-do-choi-van-dong-be` | Thú bông & Đồ chơi vận động | 1 | 4 | **5** |
| `do-an-dam-binh-uong` | Đồ ăn dặm & Bình uống cho bé | 1 | 3 | **4** |
| `khan-tam-chan-xo-be` | Khăn tắm & Chăn xô cho bé | 1 | 3 | **4** |
| `cui-noi-giac-ngu-be` | Cũi, nôi & Giấc ngủ cho bé | 1 | 3 | **4** |
| `giay-tap-di-cham-soc-be` | Giày tập đi & Chăm sóc bé | 1 | 3 | **4** |
| `goi-bau-ho-tro-giac-ngu-me` | Gối bầu & Hỗ trợ giấc ngủ | 1 | 2 | **3** |
| `do-dung-cho-con-bu-sau-sinh` | Đồ dùng cho con bú & Sau sinh | 0 | 4 | **4** |
| `tui-bim-sua-diu-em-be` | Túi bỉm sữa & Địu em bé | 0 | 3 | **3** |
| **Tổng** | | **10** | **30** | **40** |

---

## 3. Thống kê ảnh mới & lưu ý kỹ thuật

- **Tổng ảnh tham chiếu trong `nha-co-be.json`**: **115 khoá ảnh** (20 khoá giữ lại từ `tools/seed/data/images.json` gồm `logo`, `banner` và 18 ảnh SP cũ sạch; **95 khoá ảnh mới** ghi trong `.agents/briefs/seed-data-v2/images/nha-co-be.json`).
- **Dung lượng 95 ảnh mới trong cache WebP**: **7.824,4 KB (7,64 MB)**, mọi tệp đều `<= 1200 px` và `<= 200 KB`; 0 khoá trùng và 0 Pixabay ID trùng với `images.json` lẫn toàn bộ file mảnh ảnh của các worker khác.
- **Kiểm duyệt trực quan qua bảng ảnh (tuân thủ giới hạn ảnh trong phiên)**:
  - Đã duyệt 2 bảng ảnh kiểm toàn bộ 22 ảnh cũ trong cache và toàn bộ bảng ảnh tìm kiếm Pixabay (~40 bảng 4×3 cỡ 240 px, ~80–130 KB/bảng đặt trong `/tmp/agy-nha-co-be/`) trước khi chọn từng ảnh, ghi ngay vào file shop và file mảnh ảnh theo từng đợt; loại bỏ mọi ảnh có chữ/thương hiệu (Crayola, Play-Doh, Avent, nhãn dán…) hoặc chủ thể không phù hợp.
  - Sau khi tải WebP, đã ghép 2 bảng ảnh mẫu gồm **24 tệp `.webp`** trải đều cả 10 lá danh mục (`webp-verify-1.jpg`, `webp-verify-2.jpg`) và kiểm tra trực quan xác nhận đúng sản phẩm, sắc nét, không lỗi nén.
- **Lưu ý công cụ môi trường Mac**:
  - `ffmpeg` cài qua Homebrew trên máy không bật encoder `libwebp` (`Unknown encoder 'libwebp'`), nên đã dùng script tạm ngoài repo (`/tmp/agy-nha-co-be/fetch_webp.py` dùng `Pillow 11.3.0`) gọi API Pixabay kiểm đầy đủ `isAiGenerated`/`isLowQuality`/`type === "photo"`, tải `largeImageURL` và nén sang WebP (`<= 1200 px`, `<= 200 KB`, xoá EXIF, nền trắng cho RGBA) vào `tools/seed/.cache/images/`, sau đó chạy nguyên bản `tools/seed/fetch-images.mjs` để xác thực toàn bộ 95 tệp.
  - Ghi chú nhỏ về `.agents/briefs/seed-data-v2/sheet.sh`: khi một danh sách 12 ID chứa xen kẽ tệp PNG RGBA (ví dụ `#960646` ở đợt 1) với JPEG RGB, `ffmpeg -vf tile=4x3` bị reset khung và đẩy lệch chỉ số ô. Đã phát hiện ngay bằng đối chiếu metadata và dùng script Pillow tạm ngoài repo (`/tmp/agy-nha-co-be/mk_sheet.py`) chuyển toàn bộ sang RGB + in trực tiếp `vị-trí:id` lên từng ô để bảo đảm chính xác tuyệt đối 100%.

---

## 4. Đầu ra các bước kiểm tra

### 4.1. Đầu ra `fetch-images.mjs`
```text
$ PIXABAY_API_KEY="$(sed -n 's/^PIXABAY_API_KEY=//p' .env)" SEED_IMAGE_MANIFEST=.agents/briefs/seed-data-v2/images/nha-co-be.json node tools/seed/fetch-images.mjs

DONE 95 ảnh (tải mới: 0, dùng cache: 95), tổng 7824.4 KB (7.64 MB) tại /Users/Apple/Document/nexusmart-seed/tools/seed/.cache/images
```

### 4.2. Đầu ra đoạn tự kiểm `node -e`
```json
{
  "slug": "nha-co-be",
  "subdomain": "nhacobe-kids",
  "level3LeavesTotal": 170,
  "products": 40,
  "skus": 101,
  "zeroStock": "5 (5.0%)",
  "lowStock": "10 (9.9%)",
  "priceRangeVnd": "65,000..2,980,000",
  "descChars": "615..762",
  "sentences": "5..5",
  "collections": 5,
  "vouchers": 4,
  "referencedImages": 115,
  "newImagesInFragment": 95,
  "newImagesCacheKB": 7824.4,
  "leafCounts": {
    "do-choi-go-montessori": 5,
    "do-choi-nghe-thuat-thu-cong-be": 4,
    "thu-bong-do-choi-van-dong-be": 5,
    "khan-tam-chan-xo-be": 4,
    "giay-tap-di-cham-soc-be": 4,
    "do-an-dam-binh-uong": 4,
    "cui-noi-giac-ngu-be": 4,
    "goi-bau-ho-tro-giac-ngu-me": 3,
    "do-dung-cho-con-bu-sau-sinh": 4,
    "tui-bim-sua-diu-em-be": 3
  },
  "errorsCount": 0,
  "errors": []
}
```

### 4.3. Kiểm tra pre-flight media riêng cho `nha-co-be` (qua `lib/verticals.mjs` & `lib/media.mjs`)
```text
collectShopImageKeys: 115
prod check: {"missingInManifest":[],"missingFiles":[],"fallbackKeys":[],"missing":[]}
dev check: {"missingInManifest":[],"missingFiles":[],"fallbackKeys":[],"missing":[]}
```

### 4.4. Đầu ra `cd tools/seed && node --test lib/verticals.test.mjs`
```text
ℹ tests 13
ℹ suites 0
ℹ pass 12
ℹ fail 1
```
- 12/13 test xanh (bao gồm toàn bộ test hội tụ sản phẩm, voucher, xuất bản site, thay `img:`).
- 1 test đỏ là `T33` (`AssertionError: dev check failed for bac-chau-khe`) do T33 đọc trực tiếp `tools/seed/data/images.json` trong khi các file mảnh ảnh của worker (bao gồm `nha-co-be.json` và các shop khác) chưa được manager gộp vào `images.json`. Không sửa code test hay `images.json` theo đúng hợp đồng.

---

## 5. Phần chưa xong / bàn giao cho manager

- Không còn phần dở dang trong phạm vi `nha-co-be`.
- Chờ manager gộp `.agents/briefs/seed-data-v2/images/nha-co-be.json` vào `tools/seed/data/images.json`, chạy lại `lib/verticals.test.mjs`, commit và kiểm thử stack (`make seed`/`make e2e`).
