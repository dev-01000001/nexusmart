# Wnn: nội dung shop đa ngành (2 shop mỗi worker)

Đọc trước `.agents/briefs/seed-data-v2/contract.md` (bắt buộc) và `.agents/briefs/seed-data-v2/leaves.md` (danh sách lá cấp 3).
Prompt khởi chạy cho biết shop bạn phụ trách (từ lượt 2: **một shop mỗi phiên**) và tên file mảnh ảnh của bạn. Chỉ sửa file
shop đó cùng file mảnh ảnh được giao (`<Wnn>` trong brief này là tên file mảnh). Nhiều worker khác đang chạy song song trên
các shop khác.

## Mẫu dữ liệu

- Đọc kỹ một file shop hiện có, ví dụ `tools/seed/data/shops/tra-ca-phe-cao-nguyen.json`, và theo đúng cấu trúc của nó
  (khoá cấp cao, `products[].skus[]`, `collections`, `vouchers`, `site.template_key`, `site.config`).
- Đọc `tools/seed/lib/verticals.mjs` để biết seed đọc trường nào và kiểm gì. Ví dụ: `img:` trong `site.config`, khoá ảnh
  phải có trong manifest, `price_vnd`/`stock`/`weight_grams` nguyên, section trỏ SP bằng `key`.

## Shop cũ (đã có file)

- Đổi `subdomain` theo bảng mục 1 hợp đồng.
- Giữ mọi `key`, `slug`, `sku_code`, mã voucher, slug bộ sưu tập, `seller`, `pickup_address` đang có.
- SP cũ:
  - chuyển `category_slug` sang lá cấp 3 phù hợp;
  - thay mọi ảnh logo hoặc banner đang dùng làm ảnh SP hay ảnh SKU bằng ảnh thật của SP;
  - sửa chữ cho đạt chuẩn mục 4 nếu cần. Giá và thuộc tính sửa được, `sku_code` thì không.
- Thêm SP mới cho đủ **40 SP**, trải đều 4–10 lá của ngành, đủ tầm giá (rẻ, vừa, cao cấp) và đủ kiểu biến thể.
- Bộ sưu tập: 4–6 bộ, mỗi bộ 6–12 SP. Bộ cũ giữ slug, có thể thêm SP.
- Site: cập nhật section có danh sách SP nếu có, để trưng SP mới tiêu biểu; chữ hero, giới thiệu và chính sách phải khớp
  danh mục mới.

## Shop mới (tạo file)

- Theo dòng của shop trong mục 2 hợp đồng: slug, tên, subdomain, ngành, tiền tố ảnh, tiền tố SKU.
- Viết đủ các phần:
  - `description` và `tagline` (theo mẫu nhãn cửa hàng mẫu);
  - `seller` (`email_local` = slug);
  - `pickup_address` đúng đơn vị hành chính 2025, tra qua API trong hợp đồng;
  - `logo_image`, `banner_image`: ảnh Pixabay hợp ngành; logo là ảnh vuông gọn, không chữ;
  - 40 SP;
  - 4–6 bộ sưu tập;
  - 2–4 voucher;
  - `site`: chọn template **khác** template của shop còn lại của bạn nếu được, chép cấu trúc `site.config` từ một shop cũ
    cùng template rồi viết lại toàn bộ chữ.
- Màu `theme` hợp ngành, tương phản chữ/nền đạt AA (chữ thường ≥ 4.5:1).

## Giới hạn ảnh trong phiên (bắt buộc)

Lượt chạy đầu tiên, 9/11 worker chết vì lỗi `request inline media budget exceeded`: mỗi phiên agy chỉ được tổng **24 MB**
ảnh đã xem, mà mỗi tệp `tools/seed/.cache/pixabay-preview/<id>.jpg` nặng tới 750 KB.

- **Cấm** mở trực tiếp tệp trong `pixabay-preview/` và tệp `.webp` cỡ lớn.
- Chỉ xem **bảng ảnh**:
  - tạo bằng `.agents/briefs/seed-data-v2/sheet.sh <scratch>/<tên>.jpg <id1> … <id12>`, khoảng 80 KB một bảng;
  - lưới 4×3 đọc theo hàng, script in thứ tự vị trí → id;
  - đặt tệp bảng ngoài repo, ví dụ `/tmp/agy-<slug>/`;
  - tối đa khoảng 150 bảng mỗi phiên.
- Kiểm ảnh cuối sau `fetch-images`: ghép tệp `.webp` đã tải thành bảng theo cùng cách (dùng ffmpeg, scale 240 px), không mở
  từng tệp.
- **Ghi ngay, không giữ trong đầu:** chọn xong ảnh của mỗi SP thì ghi luôn vào file mảnh ảnh và file shop. Phiên chết giữa
  chừng thì phần đã làm vẫn còn trên đĩa. Khi bắt đầu, nếu file shop hay file mảnh đã có phần làm dở thì làm tiếp từ đó.

## Ảnh

Theo mục 5 hợp đồng.
- Mỗi SP 2–3 ảnh, tự mở xem từng ảnh trước khi chọn.
- Khoá ảnh mới đặt dưới tiền tố ảnh của shop, ví dụ `tra-ca-phe/ca-phe-hat-culi-1`.
- Ghi mọi khoá mới vào `.agents/briefs/seed-data-v2/images/<Wnn>.json`, không sửa `tools/seed/data/images.json`.
- Khi xong, tải về cache:
  `SEED_IMAGE_MANIFEST=.agents/briefs/seed-data-v2/images/<Wnn>.json node tools/seed/fetch-images.mjs`.
  Lệnh phải ra `DONE` với 0 lỗi. Mở ngẫu nhiên ít nhất 10 tệp `.webp` vừa tải để chắc đúng ảnh.

## Tự kiểm trước khi báo xong

Viết một đoạn `node -e` (không lưu vào repo) kiểm 2 file của bạn:
- JSON hợp lệ; đúng 40 SP;
- `key`, `slug`, `sku_code`, mã voucher không trùng với **mọi** file shop khác và với `web/src/data/products.ts`;
- `category_slug` là lá cấp 3 có trong `tools/seed/data/categories.json`;
- mọi khoá ảnh (SP, SKU, logo, banner, bộ sưu tập, `img:` trong `site.config`) có trong `images.json` hoặc file mảnh của
  bạn, và có tệp `.webp` trong cache;
- không SP nào dùng ảnh logo hay banner; không 2 SP chung ảnh;
- giá chia hết 1.000; stock và weight là số nguyên; mọi SKU của một SP có cùng bộ khoá `attributes`;
- không chứa từ trong `tools/seed/data/banned-keywords.json`.

Chạy thêm `cd tools/seed && node --test lib/verticals.test.mjs`. Nếu đỏ do code của worker CODE đang sửa dở, ghi lại, đừng
sửa code.

## Báo xong

Ghi `.agents/briefs/seed-data-v2/reports/<Wnn>.md` theo mục 7 hợp đồng. Có:
- bảng lá danh mục → số SP;
- số ảnh mới;
- đầu ra của đoạn tự kiểm và của `fetch-images`.
