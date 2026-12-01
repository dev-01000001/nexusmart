# Thiết kế: bộ dữ liệu chuẩn, đa dạng cho NexusMart (dev + prod)

Ngày 2026-12-01 · Trạng thái: **đã duyệt 01/12** · Người làm: agy (coder) · Review + gate: Claude Code

## 1. Mục đích

Chủ dự án muốn rà lại toàn bộ dữ liệu và thay bằng một bộ dữ liệu chuẩn, đa dạng, dùng chung cho stack dev (audit trên Mac)
và prod (`nexusmartai.store`). Khi mở hệ thống, người xem phải thấy một nền tảng nhiều ngành hàng có gian hàng, sản phẩm
và website trông như thật. Dev còn cần đủ dữ liệu hoạt động để demo và test mọi màn (đơn ở mọi trạng thái, đánh giá, chat,
khuyến mãi, tải lớn).

## 2. Hiện trạng (khảo sát 01/12, stack audit + prod, chỉ đọc)

| Vấn đề | Bằng chứng |
|---|---|
| 20.000 SP sinh tự động lệch danh mục | `tools/catalog-gen` chỉ có mẫu may mặc nhưng rải đều vào mọi danh mục: "Áo thun Cotton Compact… (NM05804)" nằm trong "Thiết bị âm thanh", "Áo thun thể thao…" trong "Đặc sản khô" (~16k SP sai). Tên lộ mã `(NMxxxxx)`, ảnh dùng lại 18 ảnh quần áo. |
| Cây danh mục không đều | 6 nhóm may mặc (`ao-thun`, `ao-polo`, `quan-short`, `quan-jogger`, `do-lot`, `tat-phu-kien`) là gốc, ngang hàng với ngành lớn (Mẹ & Bé, Nhà cửa…). "Áo khoác gió gấp gọn" nằm dưới "Tất & phụ kiện". |
| Ít và đơn điệu | 4 shop trưng bày đều là dệt may; 18 SP trưng bày; 1 người mua; 6 đơn; 8 đánh giá; ảnh chỉ có quần áo (`web/public/products` 18, `models` 18). |
| Địa chỉ seed sai | `ShippingDirectory.resolveLocation` (`tools/seed/seed.mjs`) không khớp phường thì lấy `wards[0]`: kho Sài Gòn ghi "Thảo Điền" nhưng mã phường là "Thủ Dầu Một". |
| Rác E2E lẫn vào DB dev | 93/98 shop và ~25 danh mục là dữ liệu E2E (`NexusShop-ordw2-…`, `W2B Fee Cat…`), do e2e chạy chung stack với seed. |
| Prod gần trống, có dư QA | 7 user (3 buyer ACTIVE + 1 PENDING có thể là người thật), shop `QA Shop agrcb`, `QA test upload anh fe28f8bd`, `Shop quần áo` (PENDING, có thể là người thật), 1 SP, 1 danh mục `QA tạm agrcb`. |

## 3. Mục tiêu, không làm, phản mục tiêu

**Mục tiêu**
- Một nguồn dữ liệu trong repo, chia 3 lớp, nạp qua `tools/seed` bằng API thật (không ghi thẳng DB), chạy lặp lại an toàn.
- Cây danh mục chuẩn 2–3 cấp, nhiều ngành; mọi SP nằm đúng danh mục.
- 14 gian hàng trưng bày ở nhiều ngành, mỗi shop có SP thật có ảnh, bộ sưu tập, website đã xuất bản.
- Dev có dữ liệu hoạt động phủ mọi trạng thái; 20k SP tải lớn đúng ngành.
- Prod có lớp Nền + Trưng bày, shop mẫu ghi rõ "Cửa hàng mẫu".

**Không làm**
- Không thêm tính năng sản phẩm mới chỉ để phục vụ dữ liệu (trừ chỗ web không hiển thị nổi SP ngoài may mặc, xem §6.4).
- Không đổi slug, email, mật khẩu dev của 4 shop may mặc và các danh mục hiện có (E2E web, journey, `legacyPaths`, bộ eval dùng).
- Không dựng stack thứ hai cho E2E.

**Phản mục tiêu (làm xong mà dính một điều dưới đây là hỏng)**
- Đánh giá, đơn hàng, người mua bịa xuất hiện trên prod.
- Tên thương hiệu thật, tên người thật, ảnh không rõ giấy phép, lời quảng cáo sức khoẻ/chữa bệnh.
- Mật khẩu seller mẫu trên prod nằm trong repo, README hay prompt agy.
- Đụng vào user/shop thật trên prod.
- Gate đang xanh chuyển đỏ (e2e, e2e-web, journey, eval assistant).

## 4. Ràng buộc

- Ảnh SP chỉ nhận `/media/shops/<shop_id>/…` hoặc tên phẳng `/products|/models|/atmosphere/<tên>.(jpg|jpeg|png|webp)`
  (`services/product/internal/server/server.go:2655`), tên theo `^[a-zA-Z0-9][a-zA-Z0-9._-]*\.(jpg|jpeg|png|webp)$`.
- Đĩa máy này: trống ~8,5G (98%); SeaweedFS (cả prod) ngừng nhận upload khi trống < ~3,4G; image web prod build tại máy này.
- `web/src/data/*` được web dùng lúc chạy để làm giàu dữ liệu backend (`lib/server/sites.ts`, `lib/catalog-map.ts` gộp
  theo SKU code/slug); kiểu dữ liệu ở đó chỉ dành cho may mặc (`CategorySlug`, `SizeCode`, `MaterialCode`…).
- `mergeProducts` (`web/src/lib/catalog-map.ts:456`) bỏ SP có danh mục không có trong chỉ mục. Site, bộ sưu tập và
  `siteContext.server.ts` đã gọi `extendCategoryIndexForShopProducts`; chỗ còn thiếu là `web/src/lib/catalog.ts:101`
  (`loadCatalogLookups`, dùng ở `app/api/orders/*` và `features/account/orders.server.ts`). `fromContent`
  (`catalog-map.ts:470`) giữ `categorySlug` tĩnh (`ao-khoac-gio` vẫn ra `tat-phu-kien`).
- Đơn `STOREFRONT` cấm xu và voucher sàn/freeship (`services/order/internal/service/checkout.go:111`): đơn mẫu chỉ dùng
  voucher shop. COD vào thẳng `CONFIRMED`; VietQR/ZaloPay ở `PENDING` và tự huỷ sau 15 phút.
- Đơn `CONFIRMED` mà shop không xác nhận tự huỷ sau `ORDER_SELLER_CONFIRM_HOURS` (mặc định 48 giờ).
- `notification` bỏ gửi email tới tên miền dành riêng (`local`, `test`, `invalid`, `example`…) khi dùng SMTP thật
  (`services/notification/internal/mailer/mailer.go:245,398`).
- Tạo danh mục tự ghi lịch phí hiệu lực ngay; `seedFeeSchedules` hiện thêm lịch tương lai +365 ngày cho danh mục và phí
  thanh toán (`tools/seed/seed.mjs:311,1204`).
- `catalog-gen` nạp song song 24 luồng; slug trùng thì `CreateProduct` nối `id[:8]` nhưng có race, loader không thử lại
  `AlreadyExists` (`tools/catalog-gen/internal/loader/grpc.go:282`). Site chỉ tải tối đa 500 SP (`web/src/lib/server/sites.ts:343`).
- `web/src/data/orders.ts` và `vouchers.ts` import `../lib/format`: seed chạy trong container chỉ mount `tools/seed` +
  `web/src/data` phải nạp lười các file của lớp Hoạt động (hoặc mount thêm `web/src/lib/format.ts`).
- Khoá user và tạm ngưng site chỉ cần 1 admin; tạm ngưng shop cần 2 nhân viên (maker-checker).
- Trang `/` không được hiện giá (`tests/e2e-web/01_root_platform.test.mjs:120`): mô tả/tagline shop không chứa giá.
- `make eval-assistant` chạy offline với catalog cứng (`evals/assistant/runner.go:226`), không phụ thuộc seed.
- **Phiên song song** `_ledgers/2026-12-01-kien-truc-3-4-6` đang sửa (chưa commit) `tools/catalog-gen/{cmd,internal/loader}`,
  `pkg/common/auth`, `services/search`, `services/gateway`, `web/src/features/seller/*`, `tests/e2e/*`, `docker-compose.yml`:
  không giao swarm đụng các file này cho tới khi phiên kia commit.
- Giới hạn gateway 180 req/phút/user: seed phải chờ và thử lại khi gặp 429 (như `eacd5a55`).
- Prod: compose bỏ mọi cổng host; `api.nexusmartai.store` chỉ mở chat WS → seed không gọi được prod từ host.
  Gateway prod nằm trên mạng `nexusmart-prod_default` (+ `bff`, `edge`). Prod có container `mailpit` nhưng
  `notification` gửi qua `smtp.resend.com` → OTP đăng ký đi email thật, Mailpit không thấy.
- Không có cờ tạm ngưng/không nhận đơn cho shop. Không có thanh thông báo trong site config.
- Slug SP là UNIQUE trong số SP đang hoạt động (`services/product/migrations/000005_add_product_slug.sql`).

## 5. Cách làm (đã chọn)

| Cách | Đánh đổi | Kết quả |
|---|---|---|
| **1. Một bộ dữ liệu chia 3 lớp, nạp qua seed hiện có bằng API thật** | Search/outbox/event chạy đúng; idempotent; prod cần đường tạo tài khoản và chạy trong mạng prod | **Chủ dự án chọn 01/12** |
| 2. Làm đẹp DB dev rồi `pg_dump`/restore sang prod | Nhanh nhưng mang mật khẩu dev, đơn giả, UUID trùng sang prod; phá ranh giới service; Meili phải reindex; đổi schema là làm lại | Loại |

Chủ dự án chốt thêm (01/12): dùng cho cả dev lẫn prod; lớp Hoạt động **chỉ ở dev**.

## 6. Thiết kế

### 6.1 Ba lớp và nơi chạy

| Lớp | Nội dung | Dev | Prod |
|---|---|---|---|
| **Nền** | cây danh mục + `commission_rate_bps`, lịch phí theo danh mục (UC-A09), từ khoá cấm (UC-A15) | ✔ | ✔ |
| **Trưng bày** | 14 shop + seller, hồ sơ shop, địa chỉ kho thật theo đơn vị hành chính mới, SP + SKU + ảnh, bộ sưu tập, website đã xuất bản, voucher SHOP (chuyển từ Hoạt động sau thí điểm 01/12: là cấu hình shop, tránh khối mã giảm giá trống trên site prod) | ✔ | ✔ (nhãn "Cửa hàng mẫu") |
| **Hoạt động** | ~20 người mua (địa chỉ ở nhiều tỉnh, SĐT đã xác minh, xu), đơn ở mọi trạng thái trên nhiều shop, đánh giá, chat, voucher sàn/freeship, flash sale, chương trình giảm giá shop, đổi trả, tên miền riêng, vài SP `PENDING`/`REJECTED`/`HIDDEN` cho hàng đợi kiểm duyệt, 20k SP tải lớn | ✔ | ✘ |

Seed nhận `SEED_LAYERS=nen,trung-bay,hoat-dong` (mặc định cả 3; prod truyền `nen,trung-bay`). Mặc định giữ nguyên hành vi
`make seed` trên dev. Lớp Hoạt động kiểm tra có chạy cùng lớp Trưng bày.

### 6.2 Nguồn dữ liệu

- Giữ `web/src/data/*` cho 4 shop may mặc (web đang làm giàu từ đó). Chỉ sửa chỗ sai (địa chỉ), không đổi slug/SKU code.
- Thêm dữ liệu mới ở `tools/seed/data/` (JSON, một file cho danh mục, một file cho mỗi shop mới, một file cho lớp Hoạt động).
  Web không đọc các file này; SP mới hiển thị từ dữ liệu backend.
- Ảnh mới **không vào git, không vào image web**: seed tải lên SeaweedFS tự host qua `POST /api/v1/seller/media` bằng token
  seller của shop đó (đúng đường seller thật dùng: làm sạch metadata, đặt tên theo sha256, URL `/media/shops/<shop_id>/<sha256>.<ext>`).
  Repo chỉ giữ `tools/seed/data/images.json`: mỗi ảnh có khoá dùng trong dữ liệu (vd. `gom-men-lam/binh-hoa-1`), id + URL trang
  ảnh nguồn (Pixabay/Openverse), tác giả, giấy phép. Script `tools/seed/fetch-images.mjs` tải theo manifest vào thư mục cache
  ngoài repo (mặc định `~/.cache/nexusmart/seed-images/`, đổi bằng `SEED_IMAGE_DIR`), chuyển WebP. URL ảnh Pixabay chỉ dùng
  tạm, nên script gọi `?id=<id>` lấy `largeImageURL` mới rồi tải (cần key, chạy trên host có key), ảnh đã có trong cache thì
  bỏ qua. Pixabay qua Cloudflare hay trả `429` trang HTML (~1/2 số lần từ máy này, 01/12): thử lại có chờ (≥ 5 s), tối đa
  vài lần, coi phản hồi không phải JSON là lỗi tạm. Seed tải lên lại là idempotent (cùng sha256 → cùng URL, object S3 dùng lại), nên mất volume SeaweedFS thì chạy
  lại seed là khôi phục ảnh.
- 4 shop may mặc cũ giữ ảnh tĩnh `/products/`, `/models/` hiện có (UI + E2E dựa vào).
- `web/scripts/check-data.mjs` (`npm run check:data`) mở rộng để kiểm `tools/seed/data/*`: mọi ảnh tồn tại, mọi danh mục
  tham chiếu có thật, tiền là số nguyên, `price_vnd > 0`, tồn ≥ 0, không trùng SKU code, không chữ trong danh sách từ khoá cấm.

### 6.3 Lớp Nền: cây danh mục (bản nháp, người làm được tinh chỉnh tên nhánh lá)

Giữ mọi slug đang có, chỉ đổi cha. Thêm gốc `thoi-trang` và nhánh `ao-khoac`.

```
Thời trang (thoi-trang) [mới]
├─ Áo thun (ao-thun) › Cotton Compact 220gsm · Oversize 260gsm · Thể thao Dry-Fit
├─ Áo polo (ao-polo) › Polo Pique mắt chim · Polo dệt kim mịn
├─ Áo khoác (ao-khoac) [mới] › Áo khoác gió gấp gọn (ao-khoac-gio, chuyển từ Tất & phụ kiện)
├─ Quần short › Daily 7 inch · Chạy bộ 5 inch · Linen pha Cotton
├─ Quần jogger › Nỉ chân cua · Vải kỹ thuật
├─ Đồ lót › Boxer sợi Modal · Brief sợi tre
└─ Tất & phụ kiện › Tất cổ trung công sở · Tất thể thao cổ thấp
Nhà cửa & Đời sống › Gốm sứ & Đồ bếp · Trang trí nhà cửa · Đồ gỗ & Nội thất nhỏ
Thủ công mỹ nghệ › Gốm sứ mỹ nghệ · Mây tre đan · Quà tặng thủ công
Thực phẩm & Đồ uống › Đặc sản khô · Trà & Cà phê · Bánh kẹo & Đồ ăn vặt
Sức khỏe & Làm đẹp › Chăm sóc da · Chăm sóc cơ thể & Tóc · Thực phẩm bổ sung
Điện tử & Phụ kiện › Phụ kiện điện thoại & Máy tính · Thiết bị âm thanh · Gia dụng điện nhỏ
Mẹ & Bé › Đồ dùng cho bé · Đồ chơi giáo dục · Chăm sóc mẹ bầu & Sau sinh
Văn phòng phẩm & Sách › Sổ tay & Bút viết · Dụng cụ học tập & Văn phòng · Sách & Ấn phẩm
```

- Phí: theo ngành (ví dụ thời trang 5,5%, thực phẩm 4%, điện tử 3%…), số nguyên `bps`, đặt bằng `commission_rate_bps` lúc
  tạo/sửa danh mục (hiệu lực ngay). Lịch phí tương lai +365 ngày (danh mục + phí thanh toán) chuyển sang lớp Hoạt động —
  prod không có lịch tăng phí giả.
- Từ khoá cấm: ~20–30 cụm thật của TMĐT VN (hàng giả/nhái, thuốc kê đơn, vũ khí, "chữa khỏi"…), mức `chặn` hoặc `chờ duyệt`.
  Nạp **sau** SP và kiểm không cụm nào khớp văn bản SP trưng bày (tránh lần quét lại ẩn SP của chính mình).
- Danh mục rác E2E: không xoá bằng seed (dev xử lý bằng reset §6.7).

### 6.4 Lớp Trưng bày

**14 shop** = 4 shop may mặc hiện có (giữ nguyên) + 10 shop mới, tên hư cấu, địa danh thật, mỗi shop một ngành và một tỉnh khác:

| Shop mới (nháp) | Ngành chính | Tỉnh |
|---|---|---|
| Gốm Men Lam Bát Tràng | Gốm sứ mỹ nghệ, Gốm sứ & Đồ bếp | Hà Nội |
| Mây Tre Phú Vinh | Mây tre đan, Trang trí nhà cửa | Hà Nội |
| Đồ Gỗ Mộc Đồng Kỵ | Đồ gỗ & Nội thất nhỏ | Bắc Ninh |
| Trà Cà Phê Cao Nguyên | Trà & Cà phê | Đắk Lắk |
| Đặc Sản Miệt Vườn | Đặc sản khô, Bánh kẹo | Cần Thơ |
| Mộc Lan Thảo Mộc | Chăm sóc da, cơ thể & tóc | Lâm Đồng |
| Nhà Có Bé | Đồ dùng cho bé, Đồ chơi giáo dục | TP.HCM |
| Linh Kiện Số Phố Huế | Phụ kiện điện thoại, âm thanh | Hà Nội |
| Bếp Nhỏ Tiện Ích | Gia dụng điện nhỏ | Đà Nẵng |
| Giấy Dó & Sổ Tay Huế | Sổ tay & Bút viết, Quà tặng thủ công | Huế |

- **SP**: 12–16 SP/shop mới (~140 SP mới, tổng ~160 SP trưng bày). Mỗi SP: tên tự nhiên (không mã), mô tả 80–200 chữ
  (chất liệu, quy cách, công dụng, xuất xứ, bảo quản/HDSD), 2–4 ảnh, 1–6 SKU với thuộc tính đúng ngành (gốm: dung tích/màu men;
  trà: khối lượng; mẹ bé: độ tuổi; điện tử: màu/chuẩn cổng), giá VND thực tế, `weight_grams`, tồn kho trải đều (có SKU sắp hết,
  có SKU hết hàng). Không thương hiệu thật (ghi "USB-C", "Bluetooth 5.3", không "cho iPhone"); thực phẩm/mỹ phẩm/TPBS không hứa
  chữa bệnh. Không làm SP sách (tựa sách thật dính bản quyền); danh mục Sách & Ấn phẩm để trống.
- **Ảnh**: ảnh chụp thật lấy qua **Pixabay API** (Pexels ngừng cấp key mới 01/12; Unsplash bắt buộc hotlink, trái với tự
  host). Giấy phép Pixabay cho dùng thương mại; điều khoản API yêu cầu tải ảnh về server của mình (không hotlink lâu dài),
  ghi nguồn, không tải hàng loạt tự động. Vì vậy: chọn ảnh theo từng SP (một truy vấn cho một SP, không quét cả kho), giữ
  trong giới hạn tần suất của API, và lưu kết quả vào manifest để không phải gọi lại. Bổ sung khi Pixabay thiếu ảnh hợp:
  Openverse (không cần key), chỉ lấy giấy phép CC0/PDM. Key Pixabay ở `~/.config/nexusmart/pixabay.key` (ngoài repo,
  chmod 600), đọc vào biến môi trường lúc chạy; không in, không commit, không ghi vào brief. Không có logo/thương hiệu/người
  nhận diện được. Không dùng ảnh AI: chỉ nhận ảnh Pixabay có `isAiGenerated=false`, `isLowQuality=false`, `type=photo`. Chọn SP theo ảnh tìm được (món đặc thù VN không có ảnh hợp
  thì đổi sang món cùng ngành có ảnh), tối thiểu 8 SP/shop; ảnh phụ được dùng chung giữa các SP cùng shop, ảnh chính mỗi SP
  riêng. Key chỉ dùng lúc chọn ảnh (agy tìm qua API rồi ghi `images.json`). Chuyển WebP bằng `ffmpeg` sẵn có (không cài thêm),
  cạnh dài ≤ 1200px, ≤ 200 KB/ảnh (dưới trần 5 MiB của API media), **tổng ảnh mới ≤ 80 MB**. Logo/banner/ảnh bộ sưu tập của
  shop mới cũng tải lên SeaweedFS như trên. Trang Giới thiệu của mỗi site shop mẫu thêm dòng "Ảnh minh hoạ: Pixabay" (thêm
  Openverse nếu có dùng; văn bản trong site config, không sửa code).
- API media giới hạn đồng thời (`MEDIA_UPLOAD_MAX_CONCURRENCY`, mặc định 4 → `429` + `Retry-After: 5`): seed tải lên tuần tự
  hoặc ≤ 2 luồng, tôn trọng `Retry-After`.
- **Bộ sưu tập**: 2 bộ/shop. **Website**: mỗi shop mới xuất bản một site trên một trong 8 mẫu Template JSON v2, bảng màu và
  font hợp ngành, subdomain theo slug. Logo/banner dùng ảnh SP hoặc ảnh banner mới cùng quy tắc ảnh.
- **Nhãn "Cửa hàng mẫu"** (không đổi schema): mô tả shop mở đầu "Cửa hàng mẫu minh hoạ nền tảng NexusMart."; site đặt một câu
  tương tự ở khối chữ đầu trang (hero/giới thiệu) và trang Giới thiệu. Áp cho cả 14 shop. Dev và prod giống nhau.
- **Web**: bước đầu tiên là spike (§7 bước 1) dựng 1 shop ngoài may mặc trên dev rồi xem đủ các trang site. Sửa web chỉ ở chỗ
  spike thấy hỏng. Đã biết trước: `loadCatalogLookups` (`web/src/lib/catalog.ts:101`) chưa mở rộng danh mục backend (đơn hàng
  của shop ngoài may mặc), `fromContent` giữ `categorySlug` tĩnh. Cần soi thêm: bộ lọc/bảng size may mặc hiện cho SP không
  phải quần áo, ô danh mục trống ảnh, cắt ảnh `object-[center_16%]` hợp ảnh người mẫu nhưng lệch với ảnh vật.
  Không tổng quát hoá kiểu `Product` trong `web/src/data`.

### 6.5 Lớp Hoạt động (chỉ dev)

- ~20 người mua (tên VN phổ biến hư cấu, email `@nexusmart.local`), địa chỉ mặc định ở ≥ 10 tỉnh/thành, khớp đúng phường.
- Đơn: ~60–80 đơn `STOREFRONT` trên ≥ 10 shop, đủ các trạng thái bền của máy trạng thái (`CONFIRMED`, `PREPARING`,
  `SHIPPING` (có ca giao thất bại → giao lại), `DELIVERED`, `COMPLETED`, `CANCELLED`, `RETURN_REQUESTED`, `RETURNED`),
  COD/VietQR/ZaloPay (webhook ký thật), voucher shop. Không seed đơn `PENDING` (tự huỷ sau 15 phút, phá tính idempotent).
  Không có `created_at` trong API → thời điểm thật.
- Đánh giá: chỉ cho đơn `COMPLETED` (đúng luật nghiệp vụ), sao trải 1–5 nghiêng về 4–5, có cả đánh giá chê (không kèm ảnh: API đánh giá không nhận ảnh `/media`).
- Chat: 1–3 hội thoại/shop với nội dung hỏi đáp tự nhiên. Voucher sàn + shop, 3 khung flash sale, chương trình giảm giá shop
  (giữ dữ liệu hiện có, thêm cho shop mới).
- Giữ nguyên 6 đơn của `buyer@nexusmart.local` và mọi thứ E2E web/journey đang dựa vào.
- **catalog-gen**: mẫu SP cho **mọi danh mục lá** có trong §6.3 (không sinh vào danh mục không có mẫu); ảnh lấy từ ảnh của ngành
  đó; bỏ mã `(NMxxxxx)` khỏi tên, thay bằng tổ hợp thuộc tính tự nhiên đủ để tên/slug không trùng (race slug ở §4).
  Vẫn nạp vào shop thứ 5 `Kho Đại Lý NexusMart` (không site). Seed cố định để kết quả lặp lại được.
  **Chờ phiên kien-truc-3-4-6 commit** phần `tools/catalog-gen` của họ rồi mới giao.

### 6.6 Chạy trên prod

Một lần, sau khi prod đã chạy commit có đủ API seed dùng (prod đang chạy `2a234ddf`, trước bộ sưu tập/trang site của wave 2,
nên phải deploy trước). Ảnh không nằm trong image web nên không làm image to thêm. Mỗi bước dưới đây Claude hỏi chủ dự án trước.
Trước khi tải ảnh lên, kiểm đĩa: ổ `/` phải còn ≥ 4,5 GiB trống (SeaweedFS ngừng nhận upload khi < ~3,4 GiB, cả ảnh seller thật).

1. Backup: `tools/backup/backup.sh --container nexusmart-prod-postgres-1` + search-postgres vào `~/nexusmart-prod-backups/<ngày>-pre-seed`.
2. Tài khoản seller mẫu: email `<slug>@shop-mau.nexusmart.invalid` (tên miền dành riêng: khi chạy Resend, `notification` tự bỏ,
   không gửi ra ngoài, không bị trả về), mật khẩu ngẫu nhiên sinh lúc chạy, ghi vào `~/nexusmart-prod/demo-accounts.txt`
   (chmod 600), không vào repo/prompt. Dev giữ email `@nexusmart.local` của 4 shop cũ; shop mới trên dev dùng cùng dạng `.invalid`.
3. OTP: trong cửa sổ seed, tạo lại `notification` prod với `SMTP_HOST=mailpit SMTP_PORT=1025` (bỏ user/pass), seed đọc OTP
   qua `http://mailpit:8025`; xong trả lại cấu hình Resend và kiểm một email thật đi được. Cửa sổ ước tính < 15 phút; email
   người dùng thật trong cửa sổ đó rơi vào Mailpit (ghi lại để gửi lại nếu có). Diễn tập toàn bộ bước này trên dev trước.
4. Chạy seed trong container một lần trên mạng `nexusmart-prod_default`: `node:24` mount `tools/seed` + `web/src/data` + thư mục
   cache ảnh chỉ đọc (chạy `fetch-images.mjs` trên host trước),
   `SEED_GATEWAY_URL=http://gateway:8080`, `SEED_LAYERS=nen,trung-bay`, thông tin admin lấy từ env của `src/.env` (không in ra).
5. Dọn dư QA (chỉ các mục đã ghi trong `_ledgers/2026-11-25-gop-main/HANDOFF.md` + shop `qa-upload-fe28f8bd`): khoá tài khoản
   `qa-*-agrcb`, tài khoản upload thử; tạm ngưng site của 2 shop QA (1 admin là đủ); đổi danh mục `QA tạm agrcb` thành một
   danh mục lá thật (không xoá được vì SP xoá mềm còn tham chiếu). Không tạm ngưng shop QA (cần 2 nhân viên; tài khoản khoá
   + site tạm ngưng là đủ ẩn). Không đụng `Shop quần áo` và 4 buyer.
6. Kiểm sau chạy (§8).

### 6.7 Dev: sạch rác E2E

Không sửa e2e. Thêm `make demo-reset` = `down -v` + `up` + `seed` (chạy qua `nm-mac demo-reset` trên Mac), ghi vào
`tools/seed/README.md`: "stack demo sạch = demo-reset; chạy e2e xong thì DB có rác test, muốn sạch thì reset lại".

## 7. Thứ tự làm (gợi ý cho người lập kế hoạch)

1. Spike web: 1 shop ngoài may mặc (3–4 SP, ảnh tạm) trên dev → danh sách chỗ web hỏng → chốt phạm vi sửa web.
2. Song song theo thư mục không giao nhau: (a) dữ liệu + ảnh `tools/seed/data`, `web/public/products`; (b) seed.mjs (lớp,
   429, địa chỉ, prod mode) + `check:data`; (c) `tools/catalog-gen`; (d) sửa web theo spike.
3. Gate dev đầy đủ trên Mac (`demo-reset` → e2e → e2e-web → journey → eval).
4. Diễn tập quy trình prod §6.6 trên dev (Mailpit hoán đổi, container một lần, `SEED_LAYERS=nen,trung-bay`).
5. Commit → hỏi push → hỏi deploy → hỏi chạy seed prod.

## 8. Kiểm chứng (thế nào là xong)

Dev (stack audit sau `demo-reset`):
- SQL `product_db`: 0 SP có tên may mặc (áo/quần/tất/polo/jogger/boxer/brief) nằm trong danh mục ngoài cây Thời trang, và ngược lại.
- 0 SP tên chứa `(NM`. Mọi SP thuộc danh mục lá. ≥ 8 danh mục gốc có SP trưng bày.
- 14 site trả 200 ở `/`, `/products`, 1 PDP, 1 bộ sưu tập; mọi đường dẫn ảnh trong `products.images` + `skus.image_url` trả 200.
- SP của 10 shop mới chỉ dùng ảnh `/media/shops/<shop_id_của_chính_shop>/…`; `git ls-files` không có ảnh mới nào.
- Mỗi trạng thái bền ở §6.5 có ≥ 1 đơn (không tính `PENDING`); ≥ 10 shop có đơn; mỗi shop mới có ≥ 1 đánh giá; địa chỉ kho và địa chỉ
  người mua khớp đúng phường (chuỗi phường = tên phường theo mã).
- Seed chạy lần 2 liền sau: 0 bản ghi mới, thoát 0.
- Gate xanh: `make lint`, `make test`, web lint/format/unit/`check:data`/build, `nm-mac test-db`, `nm-mac e2e`, `nm-mac e2e-web`,
  journey 22/22, `make eval-assistant` không thấp hơn trước thay đổi.
- Trình duyệt thật (Playwright) 390 + 1440: trang `/shops` và ≥ 3 site ngành khác nhau, PDP, bộ sưu tập, giỏ → checkout COD.

Prod (sau §6.6):
- Đúng 14 shop mẫu ACTIVE có site; 0 đơn, 0 đánh giá, 0 voucher, 0 flash sale do seed tạo; user/shop thật không đổi
  (so số liệu trước/sau); Resend gửi lại được email thật.

## 9. Để lại cho người làm

Tên cụ thể của shop/SP/bộ sưu tập, chọn mẫu site + màu cho từng shop, mức phí từng ngành, danh sách từ khoá cấm, cách chia
file JSON, số đơn mỗi trạng thái, cách hiện thực `SEED_LAYERS`, cách viết `make demo-reset`.

## 10. Quyết định của chủ dự án (01/12)

1. Nguồn ảnh: Pixabay API + Openverse CC0 bổ sung (Pexels ngừng cấp key mới). Key đã lưu `~/.config/nexusmart/pixabay.key`,
   kiểm chạy được 01/12.
4. Bản thiết kế này được duyệt 01/12 ("oke").
2. Đơn thật ở shop mẫu trên prod: không chặn, chỉ gắn nhãn — "prod chủ yếu để demo". Đơn COD không ai xác nhận tự huỷ sau 48 giờ.
3. Ảnh shop mẫu lưu trên hệ lưu trữ tự host (SeaweedFS sẵn có) qua API media của seller, không bundle vào `web/public`/git.

## 11. Những điều Claude tự quyết (chủ dự án soát khi đọc)

- Email seller mẫu dạng `<slug>@shop-mau.nexusmart.invalid` để `notification` tự bỏ khi chạy Resend.
- Cửa sổ OTP prod: tạm chuyển `notification` sang Mailpit < 15 phút rồi trả lại Resend.
- Không seed đơn `PENDING`; lịch phí tương lai chỉ ở dev.
- Dọn QA prod: khoá tài khoản + tạm ngưng site, không tạm ngưng shop (cần 2 nhân viên).
- Danh sách 10 shop mới, cây danh mục thêm gốc "Thời trang", nhãn "Cửa hàng mẫu" cho cả 14 shop (cả dev).
- `make demo-reset` thay cho tách stack E2E.
- catalog-gen chờ phiên kien-truc-3-4-6 commit.
