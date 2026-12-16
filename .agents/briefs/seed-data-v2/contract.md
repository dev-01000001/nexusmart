# Seed data v2: hợp đồng chung

Nhánh `feat/seed-data-v2`, worktree `/Users/Apple/Document/nexusmart-seed`. Mọi worker agy chạy trong worktree này. Worker
không commit (Claude Code commit). Đọc `AGENTS.md`, `tools/seed/README.md` và brief riêng của mình trước khi làm.

## Vì sao

Chủ dự án thấy dữ liệu mẫu nghèo và tên miền shop xấu (`tra-ca-phe-cao-nguyen`, `linh-kien-so-pho-hue`…). Hiện có 14 shop,
122 sản phẩm (4 shop thời trang 4–5 SP, 10 shop đa ngành 10 SP), 13 chỗ dùng logo/banner làm ảnh sản phẩm, danh mục ngoài
thời trang chỉ 2 cấp. Chủ dự án chọn: tên miền kiểu "tên Việt + từ tiếng Anh", đổi cả 14 shop, quy mô lớn (~800 SP:
40 SP/shop đa ngành, thêm 10 shop ngành mới), ảnh thật từ Pixabay.

## 1. Bảng tên miền (chốt, không đổi)

Chỉ đổi trường `subdomain`. **Giữ nguyên** `slug` shop, `seller.email_local`, `id` tĩnh (`shop-bach-dang`…), mọi `key`/`slug`
sản phẩm, `sku_code`, mã voucher, `slug` bộ sưu tập: đó là khoá idempotent, đổi là seed tạo bản trùng trên prod.

| Shop | subdomain cũ | subdomain mới |
|---|---|---|
| Xưởng Dệt Bạch Đằng (`seed.mjs`) | `bach-dang` | `bachdang-cotton` |
| Kho Basic Sài Gòn (`seed.mjs`) | `sai-gon` | `saigon-basics` |
| Sợi Tự Nhiên Đà Nẵng (`seed.mjs`) | `da-nang` | `danang-naturals` |
| Dệt Kim Hà Nội (`seed.mjs`) | `ha-noi` | `hanoi-knit` |
| `tra-ca-phe-cao-nguyen.json` | `tra-ca-phe-cao-nguyen` | `caonguyen-coffee` |
| `gom-men-lam-bat-trang.json` | `gom-men-lam` | `menlam-ceramics` |
| `do-go-moc-dong-ky.json` | `do-go-dong-ky` | `dongky-woodworks` |
| `bep-nho-tien-ich.json` | `bep-nho-tien-ich` | `bepnho-kitchen` |
| `linh-kien-so-pho-hue.json` | `linh-kien-so-pho-hue` | `phohue-tech` |
| `nha-co-be.json` | `nha-co-be` | `nhacobe-kids` |
| `may-tre-phu-vinh.json` | `may-tre-phu-vinh` | `phuvinh-rattan` |
| `moc-lan-thao-moc.json` | `moc-lan-thao-moc` | `moclan-botanics` |
| `dac-san-miet-vuon.json` | `dac-san-miet-vuon` | `mietvuon-pantry` |
| `giay-do-so-tay-hue.json` | `giay-do-so-tay-hue` | `hue-paperworks` |

Tên miền riêng dev (`hanoi-knit.verified.test`, `danang.pending.test`) giữ nguyên.

## 2. Mười shop mới (tạo file `tools/seed/data/shops/<slug>.json`)

| slug (= tên file, = `email_local`) | Tên shop | subdomain | Ngành | Tỉnh gợi ý | Tiền tố ảnh | Tiền tố SKU |
|---|---|---|---|---|---|---|
| `chan-ga-van-phuc` | Chăn Ga Lụa Vạn Phúc | `vanphuc-bedding` | chăn ga gối, lụa tơ tằm | Hà Nội (Hà Đông) | `chan-ga` | `CGV` |
| `vuon-uom-da-lat` | Vườn Ươm Đà Lạt | `dalat-garden` | cây cảnh, chậu, hạt giống, dụng cụ làm vườn | Lâm Đồng | `vuon-uom` | `VUD` |
| `nhac-cu-ben-thanh` | Nhạc Cụ Bến Thành | `benthanh-music` | guitar, ukulele, kalimba, sáo trúc, phụ kiện | TP.HCM | `nhac-cu` | `NBT` |
| `my-pham-sen-hong` | Mỹ Phẩm Sen Hồng | `senhong-beauty` | trang điểm, chống nắng, dưỡng da (khác `moc-lan`: thảo mộc) | TP.HCM | `my-pham` | `MSH` |
| `pet-shop-meo-mun` | Pet Shop Mèo Mun | `meomun-pets` | thức ăn, cát, đồ chơi, ổ nệm, dây dắt chó mèo | Hà Nội | `thu-cung` | `PMM` |
| `nha-sach-van-mieu` | Nhà Sách Văn Miếu | `vanmieu-books` | sách văn học kinh điển đã hết bảo hộ, sách thiếu nhi, kỹ năng | Hà Nội | `nha-sach` | `NVM` |
| `da-ngoai-fansipan` | Dã Ngoại Fansipan | `fansipan-outdoor` | lều, túi ngủ, ba lô, đèn, đồ leo núi, yoga | Lào Cai (Sa Pa) | `da-ngoai` | `DNF` |
| `giay-thu-cong-cho-lon` | Giày Thủ Công Chợ Lớn | `cholon-footwear` | giày da, sneaker vải, sandal, dép | TP.HCM | `giay-dep` | `GCL` |
| `do-da-hang-be` | Đồ Da Hàng Bè | `hangbe-leather` | túi xách, ví, thắt lưng, phụ kiện da | Hà Nội | `do-da` | `DHB` |
| `bac-chau-khe` | Trang Sức Bạc Châu Khê | `chaukhe-silver` | nhẫn, dây chuyền, lắc, khuyên tai bạc 925 | Hải Phòng (Hải Dương cũ) | `bac` | `BCK` |

Shop thời trang thêm SP mới: ảnh dùng tiền tố `apparel`.

## 3. Danh mục

`tools/seed/data/categories.json` do worker P1 dựng lại thành cây 3 cấp cho mọi ngành ở mục 2 (giữ mọi slug cũ). Danh sách lá
chốt ở `.agents/briefs/seed-data-v2/leaves.md` (P1 viết). Sản phẩm **mới và cũ** của 20 shop đa ngành phải trỏ `category_slug`
vào một **lá cấp 3** trong file đó. Thiếu lá phù hợp: báo manager, không tự thêm vào `categories.json`.

## 4. Chuẩn dữ liệu sản phẩm

Áp cho mọi SP mới, và cho SP cũ khi worker sửa.

- **Số lượng:** 40 SP mỗi shop đa ngành (shop cũ: giữ SP cũ, thêm cho đủ 40). Mỗi shop thời trang: tổng 25 SP.
- **`key`/`slug`:** ascii kebab-case, duy nhất **toàn repo** (mọi file shop + `web/src/data/products.ts`).
- **Tên:** tiếng Việt có dấu, tối đa 120 ký tự, mẫu "<loại hàng> <đặc điểm nổi bật> <quy cách>".
  - Không VIẾT HOA cả câu, không emoji.
  - Không chữ quảng cáo ("rẻ nhất", "hot", "sale", "chính hãng 100%").
- **Không thương hiệu thật hay nhãn hiệu đăng ký:** chỉ hàng của chính shop. Tên công nghệ hay vật liệu chung (GaN, Bluetooth 5.3,
  Cotton, Modal) thì được.
- **Mô tả:** 600–1.200 ký tự, 4–7 câu: sản phẩm là gì; thông số có số và đơn vị (chất liệu, thành phần, kích thước, công suất,
  dung tích…); cách dùng; bảo quản; bảo hành hoặc lưu ý khi cần.
  - Không bịa số giấy phép, số công bố, chứng nhận cụ thể.
  - Mỹ phẩm, thực phẩm, đồ thú cưng: không nói chữa bệnh.
  - Thêm chữ "không phải là thuốc" nếu là thực phẩm bổ sung.
- **SKU:** 1–6 mỗi SP.
  - Mọi SKU của một SP có **cùng bộ khoá** `attributes`. Khoá tiếng Việt chuẩn ("Màu sắc", "Kích thước", "Khối lượng",
    "Dung tích", "Chất liệu", "Phiên bản"…).
  - Giá trị có đơn vị viết như "250 g", "500 ml", "30 × 40 cm", "Size 39".
  - `sku_code` dạng `<TIỀN TỐ>-<mã SP>-<biến thể>`, chữ hoa ascii, duy nhất toàn repo.
  - `price_vnd`: số nguyên, chia hết cho 1.000, sát giá bán lẻ thật ở Việt Nam. Biến thể lớn hơn thì giá hợp lý theo.
  - `stock`: nguyên 0–300. Khoảng 5% SKU để `0` (hết hàng), khoảng 10% để 1–5.
  - `weight_grams`: nguyên, tính cả bao bì, sát thực tế.
- **Ảnh:**
  - 2–3 ảnh mỗi SP, đúng loại hàng.
  - **Cấm** logo/banner làm ảnh SP. Hai SP khác nhau không dùng chung ảnh.
  - `image` của mỗi SKU là một trong các ảnh của SP, ưu tiên ảnh khớp màu hoặc biến thể.
- **Bộ sưu tập:** 4–6 mỗi shop, mỗi bộ 6–12 SP, `cover_image` là ảnh của shop.
- **Voucher:** 2–4 mỗi shop.
  - Mã cũ giữ nguyên. Mã mới viết hoa ascii, duy nhất toàn repo.
  - Theo đúng mẫu trường của file hiện có.
- **Site:**
  - `template_key` là một trong `minimal-fashion, editorial, dense-grid, craft-atelier, sport-active, luxury-maison, one-page-launch, multi-sku-catalog`.
  - Shop mới: chép cấu trúc `site.config` từ một file shop cũ cùng template rồi viết lại nội dung. Cấm `<`, `>`, `javascript:`,
    `data:`, `url(`, mã màu phải `#RRGGBB`.
  - Giữ đúng mẫu nhãn "Cửa hàng mẫu minh hoạ nền tảng NexusMart." như các shop cũ (mô tả, announcement, hero).
- **Người bán:**
  - `full_name` tiếng Việt thật.
  - `phone` 10 số `0[35789]xxxxxxxx`, duy nhất toàn repo.
  - `pickup_address.province`/`ward` phải khớp đơn vị hành chính 2025. Tra bằng
    `curl -s http://localhost:48080/api/v1/shipping/provinces` và `…/provinces/<code>/wards` (stack audit đang chạy, chỉ đọc).
- **Chữ:** theo `.agents/briefs/thuat-ngu-chuan/glossary.md`. Không chứa từ trong `tools/seed/data/banned-keywords.json`.

## 5. Ảnh Pixabay

- Khoá ảnh có dạng `<tiền tố>/<tên>`, khớp `^[a-z0-9-]+(?:\/[a-z0-9-]+)+$`. Khoá đã có trong `tools/seed/data/images.json`
  giữ nguyên, dùng lại được.
- Ảnh mới: tìm bằng `node tools/seed/pixabay-search.mjs` (P1 viết; `--help` xem cách dùng). `PIXABAY_API_KEY` đọc từ `.env`;
  không in, không ghi key ra đâu.
- Phải **tự mở xem** ảnh xem trước trước khi chọn. Ảnh phải:
  - đúng loại hàng;
  - không lộ logo hay thương hiệu, không chữ hay watermark;
  - không lấy người làm chủ thể, trừ ảnh mặc thời trang hay phụ kiện;
  - đủ sáng, nét.

  Không có ảnh tốt cho một SP: đổi SP đó sang món khác cùng ngành có ảnh tốt.
- Worker **không sửa** `tools/seed/data/images.json`. Ghi khoá mới vào file mảnh riêng
  `.agents/briefs/seed-data-v2/images/<tên worker>.json`, cùng dạng mục của `images.json`:
  `{ "<khoá>": { "source": "pixabay", "id": <số>, "page_url": "...", "author": "<user>", "license": "Pixabay Content License" } }`.
- Tải về cache để kiểm:
  `PIXABAY_API_KEY="$(sed -n 's/^PIXABAY_API_KEY=//p' .env)" SEED_IMAGE_MANIFEST=.agents/briefs/seed-data-v2/images/<worker>.json node tools/seed/fetch-images.mjs`.
  `fetch-images.mjs` chỉ đọc key từ biến môi trường, không đọc `.env`. Đừng in key ra.
  Sau đó mở vài tệp `.webp` trong `tools/seed/.cache/images/` để chắc đúng ảnh.

## 6. Ownership (thư mục được sửa)

| Worker | Được sửa | Cấm |
|---|---|---|
| P1 | `tools/seed/data/categories.json`, `tools/seed/pixabay-search.mjs` (+ test), `.agents/briefs/seed-data-v2/leaves.md` | mọi thứ khác |
| CODE | `tools/seed/*.mjs`, `tools/seed/lib/**`, `tools/seed/README.md`, `tests/e2e-web/**`, `tests/ui-flows/**`, `tests/playwright/**`, `web/scripts/**` | `tools/seed/data/**`, `web/src/data/**`, `tools/seed/pixabay-search.mjs` |
| Wnn | đúng các file `tools/seed/data/shops/<slug>.json` được giao + `.agents/briefs/seed-data-v2/images/<Wnn>.json` | mọi file khác |
| APPAREL | `web/src/data/products.ts` + `.agents/briefs/seed-data-v2/images/apparel.json` | mọi file khác |

Stack compose (`make up|seed|e2e|e2e-web`) chỉ manager chạy. Worker chỉ đọc API stack audit (`localhost:48080`), không ghi.

## 7. Báo xong

Ghi `.agents/briefs/seed-data-v2/reports/<worker>.md`: đã làm gì, số SP/SKU/ảnh, lệnh kiểm đã chạy và kết quả, phần chưa xong.
