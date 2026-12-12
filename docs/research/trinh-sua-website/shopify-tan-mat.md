# Shopify: xem tận mắt theme editor (store dùng thử)

Ngày xem: 12/12/2026, khoảng 21:45 đến 22:00.

- **Store và theme:** store dùng thử `05gsx3-au.myshopify.com`, theme **Horizon 4.5.0** (đang hoạt động).
- **Giao diện:** admin hiển thị tiếng Việt. Cửa sổ Chrome rộng 1568 × 737 px.
- **Thao tác đã làm:** không bấm Lưu hay Xuất bản. Có 2 thay đổi thử chưa lưu: ẩn phần Hero, và thêm một mục menu trống. Cả hai đã được bỏ, Hero bằng nút Hoàn tác, mục menu bằng nút "Bỏ".
- **Ảnh:** `.runs/trinh-sua-website/shots/shopify/sh01` đến `sh19`, ở repo chính.

Ký hiệu nguồn:

- **[thấy]**: đã thấy tận mắt.
- **[ước]**: ước lượng từ các bước đã thấy, chưa bấm hết.
- **[mã]**: đọc từ mã nguồn công khai, chỉ để học, không chép:
  - `Shopify/horizon`, `Shopify/dawn`: giấy phép chỉ dùng cho theme Shopify;
  - `Shopify/theme-liquid-docs`: giấy phép MIT.

## 1. Bố cục theme editor

Ảnh `sh01`, `sh02`.

- **[thấy] Thanh trên cùng**, từ trái sang phải:
  - nút thoát;
  - 3 icon chuyển khung trái: **Phần**, **Cài đặt chủ đề**, **Ứng dụng nhúng**;
  - tên theme kèm nhãn "Đang hoạt động";
  - **chọn trang** ("Trang chủ");
  - Sidekick (AI), **Trình kiểm tra** (chọn bằng cách bấm vào xem trước), **chuyển máy tính/điện thoại**;
  - **Hoàn tác, Làm lại**;
  - menu "…";
  - nút **Lưu**, mờ khi chưa có thay đổi.
- **[thấy] Khung trái, chế độ Phần:** cây chia 3 nhóm.
  - **Header**: Announcement bar, Header, "+ Thêm phần".
  - **Mẫu**: các phần của trang đang xem, "+ Thêm phần".
  - **Footer**.
  - Mỗi phần mở ra thành cây khối con ("+ Thêm khối", Heading, Button…).
- **[thấy] Khi chọn một phần**, ở khổ 1568 px (dưới 1600):
  - khung cài đặt nằm **ngay dưới cây, trong cùng cột trái**; cây thu lại phía trên (`sh02`);
  - không có cột thứ ba riêng cho cài đặt, cột phải là Sidekick;
  - ở khổ ≥ 1600 px, cài đặt nằm ở cột phải. Điều này theo tài liệu của agy, **chưa thấy** vì màn hình nhỏ hơn.
- **[thấy] Khung xem trước** ở giữa:
  - phần đang chọn có viền xanh và nhãn tên ("Hero");
  - ngay dưới phần đó có **thanh công cụ nổi**: "Yêu cầu thay đổi" (Sidekick), **Nhân bản**, **Ẩn** (icon mắt), **Xóa** (đỏ).

## 2. Chọn và sửa ngay trên xem trước

- **[thấy]** Bấm vào tiêu đề "Sản phẩm" trong xem trước thì editor chọn đúng **khối sâu nhất** ("Collection title"), cây tự cuộn tới đó và mở cài đặt của khối (`sh03`). Không cần tìm trong cây.
- **[thấy]** Cài đặt của khối chữ:
  - ô **rich text** (H3, đậm, nghiêng, liên kết, danh sách);
  - ô có thể **gắn nguồn dữ liệu động** (icon CSDL, giá trị "Tiêu đề" lấy từ bộ sưu tập);
  - Layout (Fit/Fill, Max width);
  - Typography → **Preset "Heading 4"** kèm liên kết "Edit presets in theme settings";
  - Text color "Default", Background, Padding.
- **[thấy]** Cài đặt Hero (`sh02`):
  - Media 1 và Media 2 (Image/Video, nút "Chọn" và "Khám phá hình ảnh miễn phí");
  - Mobile media: "Stack media", "Show different media on mobile";
  - Section link.
- **[mã]** Phần `hero` của Horizon khai **45 cài đặt**, trong đó **24 cài đặt có `visible_if`**: chỉ hiện khi điều kiện đúng, ví dụ chỉ hiện ô video khi chọn Video. Người bán vì thế không thấy các ô không áp dụng.
  - NexusMart hiện vẫn cho khối hero thấy "Số cột", "Giới hạn mục", "Thành phần con" (xem `hien-trang.md` §4).

## 3. Thêm phần (`sh04`)

- **[thấy]** Bấm "+ Thêm phần" mở một popover:
  - ô **"Tìm kiếm phần"**;
  - 2 tab **Phần** và **Ứng dụng**;
  - mục **"Tạo"** (AI tạo phần);
  - danh sách **chia nhóm** (Banners: Hero, Hero: Bottom aligned, Hero: Marquee, Large logo, Layered slideshow, Slideshow: Full frame, Slideshow: Inset, Split showcase; Collections: Collection links: Spotlight, Collection links: Text…).
- **[thấy]** Rê chuột lên một mục thì hiện **ảnh minh họa** của phần đó bên phải.
- **[mã]** Một loại phần có nhiều **preset**: `hero` có 3 preset (Hero, Hero marquee, Hero bottom aligned). Đó là các mục "Hero: …" trong danh sách.
- **Chưa thấy** phần mới được chèn vào đâu: tôi chỉ mở danh sách rồi đóng (Escape), không thêm phần nào. Vì nút "+ Thêm phần" nằm cuối mỗi nhóm (Header, Mẫu, Footer), có lẽ phần mới vào cuối nhóm đó. Đây là suy đoán. Cũng **chưa thấy** nút chèn giữa hai phần khi rê chuột trên xem trước.

## 4. Ẩn, hoàn tác, trạng thái chưa lưu (`sh12`)

- **[thấy]** Bấm icon mắt trên thanh nổi: Hero biến mất khỏi xem trước ngay. Trong cây, dòng Hero có icon "đã ẩn". Nút Hoàn tác sáng lên, nút **Lưu chuyển sang màu đậm** (có thay đổi).
- **[thấy]** Bấm Hoàn tác: Hero hiện lại, Lưu mờ lại, Làm lại sáng lên. Trạng thái "có thay đổi" được tính đúng theo lịch sử hoàn tác.
- **[thấy] Phím tắt** (`sh11`, mở từ "…" → Phím tắt):

  | Nhóm | Phím tắt |
  |---|---|
  | Chung | Hoàn tác ⌘Z, Làm lại ⌘Y, **Lưu ⌘S**, Xem tất cả phím tắt ⌘/ |
  | Công cụ | Trình kiểm tra ⌘⇧I, Chế độ xem trước ⌘⌃I, Sidekick ⌘. |
  | Chuyển khung | Phần ⌘⌃1, Cài đặt chủ đề ⌘⌃2, Ứng dụng nhúng ⌘⌃3 |
  | Phần và khối | Ẩn/hiện ⌘⇧H, Xóa ⇧⌫, Chọn trước ⇧↑, Chọn sau ⇧↓, Mở phần ⇧↵, Mở rộng tất cả ⌘⇧O, Thu gọn tất cả ⌘⇧P |
- **Chưa thử:** kéo thả để đổi thứ tự phần, Xóa có hỏi xác nhận hay không, cảnh báo khi rời editor lúc còn thay đổi chưa lưu.

## 5. Cài đặt chủ đề (`sh05` đến `sh08`)

- **[thấy]** "Cài đặt chủ đề" là một cột accordion gồm:
  - Logo and favicon, **Color palette**, **Typography**, Page, Animations, Badges, Buttons;
  - Cart, Drawers, Icons, Input fields, Popovers and modals, Prices, Product cards, Search, Swatches, Variant pickers.
- **[mã]** Tổng cộng 17 nhóm, khoảng 160 cài đặt (`config/settings_schema.json` của Horizon). Dawn có 23 nhóm, 152 cài đặt.
- **[thấy] Color palette của Horizon:**
  - một hàng ô màu (trắng, đen, xám đậm, xám nhạt) và nút "+";
  - bấm một ô mở bộ chọn màu: vùng màu, ô mã hex, công cụ hút màu, lưới bảng màu, nút "Xóa" (`sh07`).
  - **[mã]** Horizon dùng kiểu cài đặt `color_palette`. Dawn dùng `color_scheme_group`: mỗi bảng phối gồm 7 màu (nền, nền chuyển, chữ, nút, chữ trên nút, chữ nút phụ, bóng), và mỗi phần chọn một bảng phối.
- **[thấy] Typography:**
  - Colors → Text ("Màu của bản…", "Default for theme sections");
  - ghi chú: "Sections with a custom background color will use this text color only when there is sufficient color contrast";
  - **4 vai trò font**: Body, Subheading, Heading, Accent (cả 4 đang là Inter);
  - Text presets, Paragraph size, line height…
- Đối chiếu với NexusMart:
  - hợp đồng UI hiện chỉ cho đổi **màu nhấn, font, sáng/tối**; NexusMart tự chỉnh độ tương phản (`ensureAccentContrast`);
  - Shopify cho đổi nhiều hơn hẳn, và cũng tự đảm bảo độ tương phản cho chữ.

## 6. Xem trên điện thoại (`sh09`)

- **[thấy]** 1 lần bấm icon điện thoại trên thanh trên cùng: khung xem trước thu về khổ điện thoại, header đổi sang menu hamburger, lưới sản phẩm 2 cột. URL thêm `previewMode=mobile`.
- **[thấy]** Ở chế độ điện thoại vẫn bấm chọn phần được, thanh nổi vẫn hiện.

## 7. Mã nguồn và JSON (`sh10`, `sh14`)

- **[thấy]** Không có tab "Mã" trong editor. "**Chỉnh sửa mã**" nằm trong menu "…" của editor, cùng với "Chỉnh sửa nội dung chủ đề mặc định", Xem, Xem tài liệu, Phím tắt, Nhận hỗ trợ.
- **[thấy]** Ở thư viện theme, menu "…" của theme có:
  - Nhân bản trong Canvas, Xem trước, Đổi tên, Xem hoạt động;
  - Nhân bản, Chỉnh sửa mã, Chỉnh sửa nội dung chủ đề mặc định, Tải tệp chủ đề xuống.
- **Kết luận cho câu hỏi "ẩn tab Mã JSON":** Shopify **giấu sửa mã vào menu phụ**, không xóa hẳn.

## 8. Xuất bản và quay lại bản cũ (`sh13`, `sh15`)

- **[thấy]** Thư viện theme ("Cửa hàng trực tuyến"):
  - theme hiện tại có nút "Chỉnh sửa chủ đề" và menu "…";
  - mục "Khám phá chủ đề" bên dưới;
  - trạng thái cửa hàng "Riêng tư", nút "Xem trước cửa hàng".
- **[thấy]** "Xem hoạt động" mở "**Nhật ký hoạt động của cửa hàng**", lọc theo tài nguyên Chủ đề. Nhật ký đang **trống** vì chưa lưu lần nào, nên **chưa thấy** nhật ký có nút khôi phục hay không.
- **[thấy] Nút "Lưu" có mũi tên mở menu** (`sh20`). Mũi tên mờ khi chưa có thay đổi; tôi ẩn thử Hero để nút sáng, mở menu xem, rồi hoàn tác. Menu có một mục **"Lưu vào đợt triển khai"**, kèm lời giải thích: "Chuẩn bị các thay đổi này cho những đợt ra mắt sắp tới, sự kiện có thời hạn hoặc thử nghiệm A/B. Ra mắt đồng thời với các chương trình giảm giá, danh mục và bản cập nhật trang thanh toán." Cùng chỗ có liên kết "Tìm hiểu thêm".
  - Như vậy, Shopify **có** cách gom thay đổi lại để ra mắt sau, gần với nháp → xuất bản của NexusMart và có thêm hẹn giờ, thử A/B. Tôi không bấm vào nên **chưa thấy** giao diện của "đợt triển khai".
  - Nút "Lưu" thường trên theme đang hoạt động: theo tài liệu của agy là lên website ngay. Chưa kiểm vì không được bấm Lưu.
- **Chưa thấy** danh sách phiên bản để khôi phục bằng một thao tác:
  - nhật ký hoạt động đang trống nên không biết dòng nhật ký có nút khôi phục không;
  - chưa mở giao diện "đợt triển khai".
- **So với NexusMart:**
  - NexusMart có **nháp → xuất bản → danh sách phiên bản → khôi phục**. Nên giữ.
  - **Không khẳng định** NexusMart hơn Shopify ở điểm này, vì chưa xem hết đợt triển khai và nhật ký.
- **[thấy] Chọn trang** ở thanh trên cùng (`sh21`):
  - một danh sách có ô "Tìm kiếm cửa hàng trực tuyến";
  - các mục: Trang chủ, Sản phẩm ›, Bộ sưu tập ›, Danh sách bộ sưu tập, Thẻ quà tặng, Giỏ hàng, Thanh toán và tài khoản khách hàng, Trang ›, Blog ›, Bài đăng trên blog ›, Tìm kiếm, Mật khẩu.
  - Ở NexusMart, phần tương ứng nằm sâu trong accordion "Khối & thành phần (5 trang)".

## 9. Menu (`sh16` đến `sh19`)

- **[thấy]** Menu nằm **ngoài theme editor**, ở **Nội dung → Menu** ("Trình đơn"). Có 3 menu: Menu chính của tài khoản khách hàng, Menu chính (Trang chủ, Danh mục, Liên hệ), Menu chân trang (Tìm kiếm).
- **[thấy]** Mở "Menu chính":
  - ô Tên và "Tên định danh: main-menu";
  - danh sách mục có **tay nắm kéo thả** và nút "+ Thêm mục menu".
- **[thấy]** Bấm "+ Thêm mục menu":
  - hiện một dòng ngay trong danh sách với ô **Nhãn** (gợi ý "vd: Về chúng tôi") và ô **Liên kết** ("Tìm kiếm hoặc dán liên kết"), nút ✓ và nút xóa;
  - đồng thời đầu trang hiện thanh **"Thay đổi chưa lưu · Bỏ · Lưu"** (`sh18`).
- **[thấy]** Bấm ô Liên kết mở danh sách chọn có tìm kiếm (`sh19`):
  - nhóm Cửa hàng trực tuyến: Trang chủ, Tìm kiếm, Bộ sưu tập ›, Sản phẩm ›, **Trang ›**, Blog ›, Bài đăng trên blog ›, Chính sách ›;
  - nhóm Tài khoản khách hàng.
- **Chưa thấy:** lồng mục con (theo tài liệu là kéo thả, tối đa 3 cấp).
- Thêm mục menu mới **không làm mất các mục có sẵn**. NexusMart thì có (xem `hien-trang.md` §2.3).

## 10. Số lần bấm cho 6 việc trên Shopify

Đếm từ lúc editor đã mở, gồm cả bấm "Lưu".

| # | Việc | Số lần bấm | Nguồn |
|---|---|---|---|
| 1 | Đổi logo | khoảng 5: Cài đặt chủ đề → Logo and favicon → Chọn → chọn ảnh → Lưu | [ước]: đã thấy nhóm "Logo and favicon" nhưng chưa mở |
| 2 | Đổi banner trang chủ | khoảng 4: bấm hero trên xem trước → Chọn → chọn ảnh → Lưu | [thấy] tới nút Chọn |
| 3 | Đổi màu và font | khoảng 7–8: Cài đặt chủ đề → Color palette → ô màu → chọn màu → Typography → ô font → chọn font → Lưu | [thấy] tới bộ chọn màu và các ô font |
| 4 | Thêm 1 phần, ẩn 1 phần, đưa phần mới lên đầu | khoảng 5–6: Thêm phần → chọn → bấm mắt → kéo thả → Lưu | Danh sách Thêm phần [thấy] nhưng chưa chèn thật; ẩn [thấy]; kéo thả **chưa thử** |
| 5 | Thêm mục menu tới một trang | khoảng 9: Nội dung → Menu → Menu chính → Thêm mục menu → Liên kết → Trang › → chọn trang → ✓ → Lưu, cộng gõ nhãn | [thấy] tới danh sách chọn liên kết |
| 6 | Xem trên điện thoại, xuất bản, khôi phục | Điện thoại 1, Lưu 1, **khôi phục: chưa thấy cách làm bằng một thao tác** | Điện thoại [thấy]; Lưu [ước]; đợt triển khai và nhật ký chưa xem hết |

## 11. Điều rút ra cho NexusMart

Chi tiết đề xuất ở `de-xuat.md`.

1. **Bấm vào xem trước để chọn khối** là thay đổi đem lại nhiều nhất: bỏ hẳn việc mở accordion và cuộn tìm khối.
2. **Chỉ hiện các ô đúng loại khối** (kiểu `visible_if`): bỏ "Số cột", "Giới hạn mục" khỏi hero.
3. **Thanh công cụ nổi** cạnh khối đang chọn (nhân bản, ẩn, xóa) và **hoàn tác/làm lại** có phím tắt.
4. **Thư viện thêm khối** có tìm kiếm, chia nhóm, ảnh minh họa, và chèn đúng chỗ.
5. **Sửa mã đưa vào menu phụ** thay vì để cùng hàng với các tab chính.
6. **Thanh "Thay đổi chưa lưu · Bỏ · Lưu"** để người bán luôn biết mình còn thay đổi chưa lưu. Đây cũng là cách chặn lỗi mất bản nháp B2.
7. **Giữ** nháp → xuất bản → phiên bản → khôi phục của NexusMart. Shopify có "Lưu vào đợt triển khai" (hẹn giờ, thử A/B) nhưng chưa thấy danh sách phiên bản để khôi phục bằng một thao tác.
