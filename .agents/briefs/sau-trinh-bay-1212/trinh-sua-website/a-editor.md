# Swarm A, khung trình sửa (đợt 1): B2, B3 (hoàn tác), B4, U1, U8, U10, U12, thuật ngữ Tối ưu tìm kiếm

Đọc trước `.agents/briefs/sau-trinh-bay-1212/trinh-sua-website/common.md`.

**Được sửa:**

- `web/src/features/seller/site/SellerSiteEditorClient.tsx`
- `web/src/app/(seller)/seller/site/page.tsx`
- `web/src/features/seller/site/previewData.ts` và `previewData.test.mjs`
- `web/src/features/seller/site/siteEditorUtils.ts` và `siteEditorUtils.test.mjs`
- `web/src/features/seller/site/SiteSeoEditor.tsx`, `web/src/features/seller/site/pages/SellerSitePageEditorClient.tsx`, `web/src/features/seller/site/pages/pageBlockUtils.ts` (dòng 328, 332) và `tests/ui-flows/journey.mjs` (dòng 3115, 3122): chỉ để đổi chữ ở mục 8
- file **mới** trong `web/src/features/seller/site/`, kèm file `*.test.mjs` cho file mới

**Cấm sửa:**

- các file swarm B sở hữu: `SectionEditorPanel.tsx`, `SiteNavigationEditor.tsx`, `TemplateGalleryTab.tsx`, `siteError.ts`, `SitePreviewFrame.tsx`, `SiteDraftPreviewClient.tsx`, `app/api/seller/site/**`;
- mọi file ngoài phạm vi trên.

**Đợt này chưa làm:** U2 (nối chọn khối từ xem trước), U5, U6, U7. Các mục đó làm ở đợt sau.

## 1. B2: mất bản nháp chưa lưu khi rời trang (P1)

**Hiện trạng** (manager đã thấy 2 lần trên trình duyệt):

- Đổi màu nhấn, huy hiệu hiện "Bản nháp chưa lưu" (`SellerSiteEditorClient.tsx:784`).
- Bấm một mục ở thanh bên hoặc tải lại trang: rời trang ngay, mất thay đổi.
- Không có `beforeunload` hay chặn điều hướng nào.
- `dirty` là một boolean (`:309`) được bật thủ công ở hơn 15 chỗ `setDirty(true)` và tắt ở `:540`, `:591`, `:674`.

**Cần làm** (quyết định của manager):

1. **Suy ra `dirty`** thay vì bật tay:
   - giữ bản chụp của lần lưu gần nhất, gồm `config` và `subdomain` đã chuẩn hóa: lúc nạp trang, sau khi lưu nháp, xuất bản, khôi phục, áp dụng mẫu;
   - `dirty = bản chụp hiện tại khác bản chụp đã lưu`;
   - chưa có website (`!initialSite`) thì coi như chưa lưu;
   - bỏ các `setDirty(true)`.

   Tách phần so sánh thành hàm thuần, ví dụ `isDraftDirty(savedSnapshot, current)`, đặt trong `siteEditorUtils.ts` hoặc file mới, có test. Đợt sau làm hoàn tác (U5); khi hoàn tác hết, cờ phải tự tắt, nên phải làm đúng từ bây giờ.
2. **`beforeunload`** khi `dirty`: trình duyệt tự hỏi khi tải lại hoặc đóng tab.
3. **Chặn liên kết trong trang:**
   - khi `dirty`, gắn listener `click` ở `document`, pha capture, bắt `a[href]`;
   - chỉ chặn liên kết cùng origin, không có `target="_blank"`, không có phím Ctrl/⌘/Shift/Alt, nút chuột trái, và `href` khác trang hiện tại;
   - khi chặn: `preventDefault`, mở `AlertDialog` "Bạn có thay đổi chưa lưu" với mô tả "Rời trang bây giờ thì các thay đổi chưa lưu sẽ mất." và 2 nút "Ở lại" (mặc định) và "Rời trang, bỏ thay đổi" (`router.push(href)`);
   - tách hàm thuần quyết định có chặn hay không (nhận `dirty`, href, origin hiện tại, target, phím, nút chuột), có test.
   - **Không** sửa shell Kênh Người Bán. Nút Back của trình duyệt chưa được che: ghi vào báo cáo là phần còn hở.
4. **Thanh trạng thái:** huy hiệu hiện tại có thêm nút "Bỏ thay đổi" (đưa `config` và `subdomain` về bản đã lưu, có xác nhận) cạnh "Lưu nháp" khi `dirty`.

**Test:**

- `isDraftDirty`: giống nhau thì false, khác một trường thì true, đổi rồi đổi lại thì false;
- `isDraftDirty` coi trường vắng, `undefined`, mảng rỗng và object rỗng là như nhau khi so (ví dụ `navigation` vắng và `navigation.header = []`): mở tab, bấm "Dùng lại menu mặc định" trên menu vốn trống thì không được báo có thay đổi. Có test cho trường hợp này;
- chỉ mở các tab (Điều hướng, Tùy chỉnh, Tối ưu tìm kiếm…) mà không sửa gì thì `dirty` vẫn false. Kiểm bằng test hoặc ghi rõ cách đã kiểm;
- hàm quyết định chặn: các trường hợp chặn và không chặn ở trên.

## 2. B3, phần hoàn tác: đổi mẫu làm mất nội dung (P1, bản tối thiểu)

**Hiện trạng:**

- `handleApplyTemplate` (`:502-557`) gọi `POST /api/seller/site/apply-template`.
- Server ghi luôn bản nháp mới, thay mọi khối, màu nhấn, font, ảnh bìa; chỉ giữ tên, khẩu hiệu, logo, menu, SEO (`services/user/internal/site/schema_v2.go:1338`).
- Thay đổi chưa lưu trong editor cũng mất.
- Không có cách lấy lại, trừ khôi phục một phiên bản đã xuất bản.

**Cần làm** (manager chọn bản tối thiểu; không sửa `services/user`):

1. Trước khi gọi API, chụp `{ config, subdomain }` hiện tại của editor, kể cả phần chưa lưu.
2. Áp dụng thành công thì hiện toast `sonner` (`import { toast } from "sonner"`), thời gian khoảng 20 giây:
   - nội dung "Đã áp dụng mẫu "<tên>" vào bản nháp.";
   - nút **"Hoàn tác đổi mẫu"**: gọi `PUT /api/seller/site/draft` với bản chụp (đúng body như khi lưu nháp), thành công thì đưa editor về bản chụp và cập nhật bản đã lưu (mục 1), lỗi thì báo lỗi.
3. Swarm B đổi chữ trong hộp xác nhận của `TemplateGalleryTab`, nói rõ phần nào bị thay và có nút hoàn tác. Swarm A không sửa file đó.

Tách phần dựng body PUT từ bản chụp thành hàm thuần nếu có logic, có test. Manager sẽ thử trên trình duyệt.

## 3. B4: xem trước trong editor dùng dữ liệu mẫu (P1)

**Hiện trạng:**

- `buildPreviewStorefrontDataset` (`previewData.ts:161-214`, gọi ở `SellerSiteEditorClient.tsx:332-342`) luôn trả mã giảm giá **mẫu** (`VOUCHERS`, đổi tên `SHOP30K`/`SHOP10`, `:199`).
- Shop chưa có sản phẩm thì trả 8 sản phẩm mẫu (`:193`).
- Trang `/seller/site/preview` (`app/(seller)/seller/site/preview/page.tsx:114`) đã làm đúng: gọi `loadShopSiteRenderData(publicShop, { uncached: true })` (`web/src/lib/server/sites.ts:344`), **cùng bộ nạp với website thật**.

**Cần làm:**

1. Trong `app/(seller)/seller/site/page.tsx`, sau khi có thông tin shop, gọi `loadShopSiteRenderData(publicShop, { uncached: true })` y như trang preview, rồi truyền `products`, `categories`, `vouchers` sang editor.
   - Chỉ **gọi** hàm sẵn có, không sửa `lib/server/sites.ts`.
   - Gọi lỗi thì truyền danh sách rỗng, không làm hỏng trang.
   - Shop chưa có website (chưa có cấu hình, U1 đưa vào tab Mẫu) hoặc bộ nạp không trả gì: trang vẫn mở bình thường, không lỗi, không 404.
2. Editor dựng dữ liệu xem trước từ dữ liệu đó:
   - **không** dùng `VOUCHERS` hay `PRODUCTS` mẫu;
   - `skuAttributesById` nếu xem trước trang chi tiết còn cần thì giữ cách tính cũ từ sản phẩm của người bán;
   - nếu shop chưa có sản phẩm, xem trước hiện giống website thật (trạng thái trống), và trên khung xem trước có một dòng ghi chú "Cửa hàng chưa có sản phẩm đang bán nên một số khối sẽ trống trên website."
3. Bỏ phần dữ liệu mẫu trong `previewData.ts` không còn ai dùng. Giữ phần ánh xạ còn cần.

**Test** (`previewData.test.mjs`, fail trên code cũ):

- truyền 0 mã giảm giá thì dữ liệu xem trước không có mã nào;
- truyền 2 mã thì có đúng 2 mã đó;
- 0 sản phẩm thì không có sản phẩm mẫu.

## 4. U1: lần mở đầu

**Hiện trạng:** `resolveTabQuery` (`app/(seller)/seller/site/page.tsx:29`) mặc định "templates", kể cả khi đã có website.

**Cần làm:**

- Không có `?tab=` thì: đã có website (`siteRes.site` khác null) mở "customize"; chưa có thì "templates".
- Mọi giá trị `?tab=` hiện có giữ nguyên nghĩa, kể cả `code` và `json` (xem U12).
- Chuyển `resolveTabQuery` sang file `.ts` thuần để test được bằng `node --test`.

**Test:** có website và không tab thì customize; chưa có website thì templates; `?tab=versions` thì versions; `?tab=json` thì code.

## 5. U8: một chỗ đổi banner

**Hiện trạng:**

- Ô "Ảnh bìa mặc định" (`SellerSiteEditorClient.tsx:1208`) là theme `banner_url`.
- Website thật chỉ dùng ảnh này làm **ảnh dự phòng** cho khối bộ sưu tập, khối banner chưa có ảnh riêng (`web/src/features/site/SiteRenderer.tsx:332-336`, `:527-530`) và trang Giới thiệu (`SiteInfoView.tsx:99-101`).
- Hero trang chủ dùng ảnh riêng. Người bán sửa ô này mà trang chủ không đổi.

**Cần làm:**

- Đổi nhãn thành "Ảnh dự phòng cho các khối".
- Thêm dòng mô tả: "Dùng khi khối bộ sưu tập hoặc khối banner chưa có ảnh riêng, và cho trang Giới thiệu. Ảnh đầu trang chủ đổi trong khối Banner đầu trang ở mục Khối."
- Giữ nguyên trường dữ liệu.

## 6. U10: xem trước trong editor mặc định khổ điện thoại trên màn nhỏ

**Hiện trạng:** `previewDevice` mặc định "1440" (`:307`). Trên điện thoại, xem trước co nhỏ tới mức không đọc được.

**Cần làm:** sau khi mount (`useEffect`, tránh lệch hydration), nếu `window.innerWidth < 768` thì đặt "390". Người bán đổi tay thì giữ lựa chọn của họ.

Trang `/seller/site/preview` do swarm B làm.

## 7. U12: giấu tab "Mã JSON"

**Hiện trạng:** tab "Mã JSON" (`:895-897`) đứng ngang hàng các tab chính.

**Cần làm:**

- Bỏ nút tab "Mã JSON" khỏi hàng tab. Giữ nguyên `TabsContent value="code"` và `?tab=code` / `?tab=json`.
- Thêm vào hàng nút đầu editor (cạnh Xem trước / Lưu nháp / Xuất bản) một nút icon "…" (`DropdownMenu`, `aria-label="Thêm thao tác"`) với mục **"Chỉnh sửa mã (nâng cao)"**, mô tả ngắn "Dành cho người rành kỹ thuật". Bấm thì chuyển sang tab code.
- Không bỏ tính năng.
- Ở 390 px nút "…" vẫn bấm được, vùng chạm ≥ 40×40 px.

## 8. Thuật ngữ "Tối ưu tìm kiếm" (phiên 5 đã chốt)

Glossary (`git show origin/feat/r2-cau-chu:.agents/briefs/thuat-ngu-chuan/glossary.md`): menu, tiêu đề và nhãn dùng họ chữ **"tìm kiếm"**; chữ "(SEO)" chỉ được ghi trong câu mô tả, không đưa vào menu, tiêu đề hay nhãn.

| Chỗ | Cũ | Mới |
|---|---|---|
| `SellerSiteEditorClient.tsx:893` (tab) | SEO | Tối ưu tìm kiếm |
| `SiteSeoEditor.tsx:64` | Tối ưu tìm kiếm (SEO) trang chủ | Tối ưu tìm kiếm trang chủ |
| `SiteSeoEditor.tsx:75` | Tiêu đề SEO (Meta title) | Tiêu đề tìm kiếm |
| `SiteSeoEditor.tsx:102` | Mô tả SEO (Meta description) | Mô tả tìm kiếm |
| `pages/SellerSitePageEditorClient.tsx:598` | Tối ưu tìm kiếm (SEO) | Tối ưu tìm kiếm |
| `pages/SellerSitePageEditorClient.tsx:607`, `:631` | Tiêu đề SEO, Mô tả SEO | Tiêu đề tìm kiếm, Mô tả tìm kiếm |
| `pages/pageBlockUtils.ts:328`, `:332` (tên ô trong câu báo lỗi) | Tiêu đề SEO, Mô tả SEO | Tiêu đề tìm kiếm, Mô tả tìm kiếm |
| `tests/ui-flows/journey.mjs:3115`, `:3122` (tên ô mà bộ test tìm) | Tiêu đề SEO (Meta title), Mô tả SEO (Meta description) | Tiêu đề tìm kiếm, Mô tả tìm kiếm |

Sau khi đổi, `rg -n "SEO" web/src/features/seller/site` chỉ còn tên biến/hằng, chú thích và câu mô tả. Kiểm thanh tab ở 390 px: không tràn ngang, vẫn cuộn hoặc xuống dòng như các tab khác. Nếu có test nào khác so chữ cũ thì sửa theo và ghi vào báo cáo.

## Nghiệm thu của manager (trình duyệt thật, 390 và 1440 px)

| Mã | Kiểm tra |
|---|---|
| B2 | Đổi màu rồi bấm thanh bên: hộp thoại hiện, "Ở lại" giữ thay đổi. Lưu rồi bấm thanh bên: không hỏi. |
| B3 | Đổi mẫu rồi bấm "Hoàn tác đổi mẫu": nội dung và màu về như trước, kể cả phần chưa lưu trước khi đổi. |
| B4 | Shop không có mã giảm giá thì xem trước không có mã. |
| U1 | Mở `/seller/site` khi đã có website: vào Tùy chỉnh. |
| U8 | Nhãn và mô tả ảnh dự phòng đúng như trên. |
| U10 | Ở 390 px, xem trước khổ 390. |
| U12 | Không còn tab Mã JSON; mở được qua "…" sau 2 lần bấm. |
