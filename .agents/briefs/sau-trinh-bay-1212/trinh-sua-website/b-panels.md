# Swarm B, bảng cài đặt và khung xem trước (đợt 1): B6, B5, B3 (hộp xác nhận), U4, U2 (phía khung), U10 (trang xem trước)

Đọc trước `.agents/briefs/sau-trinh-bay-1212/trinh-sua-website/common.md`.

**Được sửa:**

- trong `web/src/features/seller/site/`: `SiteNavigationEditor.tsx`, `SectionEditorPanel.tsx`, `TemplateGalleryTab.tsx`, `siteError.ts`, `SitePreviewFrame.tsx`, `SiteDraftPreviewClient.tsx`;
- `web/src/app/api/seller/site/pages/**`: chỉ để truyền tham số mới cho `resolveSiteErrorMessage`;
- file **mới** trong `web/src/features/seller/site/`, tên bắt đầu bằng `nav`, `section`, `preview` hoặc `siteError`, kèm file `*.test.mjs`.

**Cấm sửa:**

- các file swarm A sở hữu: `SellerSiteEditorClient.tsx`, `app/(seller)/seller/site/page.tsx`, `previewData.ts`, `siteEditorUtils.ts`;
- `web/src/features/site/**`, kể cả `SiteRenderer.tsx` và `templateValidator.ts`;
- mọi file ngoài phạm vi trên.

## 1. B6: thêm mục menu làm mất menu mặc định (P1)

**Hiện trạng** (manager đã thấy trên trình duyệt):

- Cửa hàng chưa tùy chỉnh menu (`navigation` trống) thì website hiện menu mặc định: Sản phẩm, Flash Sale, Mã giảm giá, Giới thiệu.
- Tab Điều hướng lại hiện danh sách **trống** (`SiteNavigationEditor.tsx:593`).
- Bấm "Thêm mục menu" (`:542`, `:601`) tạo menu chỉ còn mục mới. Sau khi xuất bản, 4 mục mặc định biến mất khỏi website.
- Muốn giữ chúng phải bấm "Khởi tạo từ mặc định" trước (`:610`). Nút này không giải thích gì.
- Lỗi "Vui lòng chọn hoặc nhập đích đến cho liên kết." (`:75`) hiện ngay khi vừa thêm mục, trước khi người bán kịp nhập.

**Cần làm:**

1. Khi menu đầu trang trống:
   - hiện sẵn các mục của `createDefaultHeaderNavigation()` như mục sửa được;
   - kèm một dòng ghi chú: "Website đang dùng menu mặc định. Bạn sửa, thêm hay xóa mục nào thì menu này thành menu riêng của cửa hàng.";
   - thao tác đầu tiên (thêm, sửa, xóa, đổi thứ tự) bắt đầu từ danh sách mặc định đó. Thêm mục thì **nối vào sau**.
2. Bỏ nút "Khởi tạo từ mặc định". Khi menu đã tùy chỉnh, thêm nút **"Dùng lại menu mặc định"** có `AlertDialog` xác nhận; đồng ý thì đặt menu về trống, website quay về menu mặc định.
3. Xem chân trang có cơ chế mặc định tương tự không. Nếu có thì áp cùng cách. Nếu không thì ghi vào báo cáo.
4. Lỗi "chưa có đích đến" chỉ hiện khi người bán đã rời ô đích đến (blur) hoặc đã chọn loại liên kết mà chưa chọn đích. Không hiện ngay khi vừa thêm.
   - Không đổi phần kiểm tra khi lưu ở component cha (swarm A sở hữu).

**Không ghi vào cấu hình khi chỉ hiển thị.** Hiện menu mặc định chỉ là cách vẽ, không được gọi `onChange` hay `updateHeader` lúc mount hay render. Chỉ khi người bán thao tác mới ghi. Nếu không, swarm A sẽ coi việc vừa mở tab Điều hướng là "có thay đổi chưa lưu".

Tách phần tính danh sách sửa được thành hàm thuần, có test. Ví dụ `navEditableHeader(header)` và `navAddHeaderLink(header, link)`.

**Test** (fail trên code cũ):

- menu trống, thêm một mục: danh sách có 5 mục (4 mặc định và mục mới);
- menu đã tùy chỉnh, thêm: nối vào sau;
- vượt `MAX_NAV_HEADER_LINKS`: không thêm.

## 2. B5: thông báo lỗi sai ngữ cảnh và lộ chữ kỹ thuật (P2)

**Hiện trạng:**

- Gỡ xuất bản hoặc mở trang nội dung không tồn tại thì người bán thấy "Không tìm thấy cấu hình website hoặc phiên bản yêu cầu." (`siteError.ts:253`).
- Phiên 5 (câu chữ) báo các chỗ lộ chữ kỹ thuật (JSON, SVG, IP, HTML/CSS) ở `siteError.ts:73`, `:85`, `:111`, `:127`, `:144`.
- Danh sách và đề xuất nháp: `git show feat/r2-cau-chu:docs/research/cau-chu/kiem-ke-chu.md`, mục §C.3, phần `siteError.ts`.

**Cần làm:**

1. `resolveSiteErrorMessage(err, opts?)` thêm tham số **tùy chọn** `{ resource?: "site" | "page" }`.
   - Với `resource: "page"` và lỗi `not_found`: "Không tìm thấy trang nội dung này. Có thể trang đã bị xóa; tải lại danh sách trang để xem bản mới nhất."
   - Các route trong `app/api/seller/site/pages/**` truyền `{ resource: "page" }`.
   - Lời gọi cũ không truyền thì giữ đúng như hiện nay.
2. Viết lại 5 thông báo trên theo `giong-van.md` §4: nói việc gì xảy ra, rồi nói cách sửa.
   - Bỏ chữ kỹ thuật với người bán thường.
   - Riêng thông báo chỉ xuất hiện trong trình sửa mã nâng cao thì được nhắc "mã" nhưng vẫn phải nói cách sửa.
   - Giữ `status` và `code`.

**Test:** `siteError.test.mjs` mới.

- `not_found` với `resource: "page"` trả câu mới;
- không truyền `resource` thì trả câu cũ;
- 5 câu đã viết lại không chứa "JSON", "SVG", "IP", "HTML", "CSS". Trừ câu dành cho trình sửa mã, ghi rõ trong test.

## 3. B3: hộp xác nhận đổi mẫu không cảnh báo (P1, phần chữ)

**Hiện trạng:** `TemplateGalleryTab.tsx:331-335` chỉ nói bản nháp đổi và website đang hiển thị giữ nguyên.

Thực tế áp dụng mẫu sẽ:

- thay **mọi khối** ở cả 5 trang, kèm chữ và ảnh của chúng;
- thay **màu nhấn, font, ảnh dự phòng**;
- thay luôn **các thay đổi chưa lưu**;
- chỉ giữ tên cửa hàng, khẩu hiệu, logo, menu, SEO (`services/user/internal/site/schema_v2.go:1338`).

**Cần làm:** viết lại phần mô tả của hộp xác nhận, ngắn và dễ đọc, gồm:

- "Mẫu mới sẽ thay toàn bộ khối và nội dung trên các trang, cùng màu nhấn, font và ảnh dự phòng trong bản nháp, kể cả các thay đổi chưa lưu.";
- "Giữ nguyên: tên cửa hàng, khẩu hiệu, logo, menu và SEO.";
- "Website đang hiển thị không đổi cho tới khi bạn xuất bản. Ngay sau khi áp dụng, bạn có thể bấm Hoàn tác đổi mẫu để lấy lại bản trước."

Swarm A làm nút "Hoàn tác đổi mẫu". Nút xác nhận đổi chữ thành "Áp dụng mẫu này". Không đổi props hay luồng.

Test: không bắt buộc, vì chỉ đổi chữ. Manager kiểm trên trình duyệt.

## 4. U4: chỉ hiện các ô đúng loại khối (P1)

**Hiện trạng:**

- `SectionEditorPanel.tsx` hiện cùng một bộ ô cho mọi loại khối: "Biến thể & bố cục khối" (`:672`), "Số cột (0–5)" (`:778`), "Giới hạn mục (0–24)" (`:798`), "Thành phần con" (`:1829`)…
- Vì vậy khối Banner đầu trang (hero) có cả "Số cột" và "Giới hạn mục", dù website thật không đọc chúng cho hero.
- ID khối thô (`dn-hero`, `:657`) hiện ngay dưới tiêu đề.
- Shopify ẩn ô theo điều kiện (`visible_if`); 24/45 cài đặt hero của theme Horizon có điều kiện.

**Cần làm:**

1. Đọc `web/src/features/site/SiteRenderer.tsx` (chỉ đọc, **không sửa**). Với từng loại trong `ALLOWED_SITE_SECTION_TYPES` (`web/src/lib/site/types.ts:23`: hero, featured_products, collection, text, banner, voucher_strip, policies), liệt kê `variant`, `settings.*`, `props.*`, `blocks` mà renderer thật sự đọc cho loại đó, kèm số dòng.
2. Tạo file mới `sectionEditorFields.ts`, xuất bảng ánh xạ "loại khối → các nhóm ô hiện". Trong bảng ghi chú dòng renderer làm căn cứ.
3. `SectionEditorPanel` chỉ hiện nhóm ô có trong bảng cho loại đang chọn.
   - **Không xóa dữ liệu**: ô bị ẩn giữ nguyên giá trị trong cấu hình.
   - Nếu không chắc renderer có đọc một ô hay không thì **giữ hiện**, ghi vào báo cáo.
4. ID khối chuyển vào một mục thu gọn "Nâng cao" (`Collapsible`), mặc định đóng.

**Test** `sectionEditorFields.test.mjs`:

- hero không có số cột và giới hạn mục;
- featured_products có giới hạn mục (nếu renderer đọc);
- mỗi loại trong `ALLOWED_SITE_SECTION_TYPES` đều có mục trong bảng.

## 5. U2 phía khung: bấm vào xem trước để chọn khối (P1)

**Hiện trạng:**

- `SitePreviewFrame.tsx` dựng iframe cùng origin và render nội dung bằng `createPortal`.
- Đã có listener click pha capture trên `document` của iframe để chặn liên kết (`:227-255`).
- `SiteRenderer.tsx` đặt `id={section.id}` trên phần tử gốc của khối (các dòng 248, 349, 453, 540, 675, 760, 869, 946, 1056, 1216).
- Chưa chọn được khối bằng cách bấm.

**Cần làm**, đúng hợp đồng 3 prop trong `common.md`:

1. Trong listener click sẵn có, sau phần chặn liên kết: nếu có `onSelectSection`, đi từ `target` lên các tổ tiên, tìm phần tử đầu tiên có `id` thuộc `selectableSectionIds`.
   - Tìm thấy thì `preventDefault`, `stopPropagation` và gọi `onSelectSection(id)`.
   - Dùng ref để luôn đọc prop mới nhất; effect chỉ gắn một lần như hiện nay.
2. Viền khối:
   - giữ một thẻ `<style data-nm-section-select>` trong `head` của iframe;
   - khối đang chọn có viền 2 px màu token (ví dụ `var(--ui-ring)`, không hex);
   - các khối chọn được có `cursor: pointer` và viền mảnh khi rê chuột;
   - escape `id` bằng `CSS.escape` của cửa sổ iframe.
3. Không truyền 3 prop thì không thêm style hay hành vi nào.
4. Kiểm cả 7 loại khối: phần tử gốc có `id={section.id}` không. Loại nào thiếu thì **ghi vào báo cáo** (file:dòng), không sửa `SiteRenderer.tsx`.

Tách 2 hàm thuần, có test:

- `previewFindSelectableId(ancestorIds, selectableIds)`;
- `previewSelectionCss(selectedId, selectableIds, escape)`.

## 6. U10 phía trang xem trước: mặc định khổ điện thoại trên màn nhỏ

**Hiện trạng:** `SiteDraftPreviewClient.tsx:43` mặc định "1440". Trên điện thoại, xem trước co nhỏ tới mức không đọc được (ảnh `sweep/seller_site_preview-390`).

**Cần làm:** sau khi mount (`useEffect`), nếu `window.innerWidth < 768` thì đặt "390". Người bán đổi tay thì giữ lựa chọn của họ.

## Nghiệm thu của manager (trình duyệt thật, 390 và 1440 px)

| Mã | Kiểm tra |
|---|---|
| B6 | Đà Nẵng: tab Điều hướng hiện 4 mục mặc định; thêm mục thì có 5 mục; xuất bản thì website có 5 mục. |
| B5 | Gỡ xuất bản một trang đã xóa thì thấy câu mới. |
| B3 | Hộp xác nhận liệt kê đúng phần bị thay và phần được giữ. |
| U4 | Hero không còn "Số cột", "Giới hạn mục"; ID nằm trong "Nâng cao". |
| U2 | Swarm A nối ở đợt sau. Manager thử bằng trang tạm hoặc chờ đợt sau. |
| U10 | Mở `/seller/site/preview` ở 390 px thì thấy khổ 390. |
