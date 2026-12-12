# G. U9, vùng chọn sau khi xóa khối, id khối trang Thông tin, câu chữ trình kiểm cấu hình

Phiên 1, bước 5, đợt nối tiếp. Phiên điều phối đã duyệt bốn việc dưới đây. Làm tuần tự G1 → G4 trong một lượt. Đọc `AGENTS.md`, `web/CLAUDE.md` và `.agents/briefs/sau-trinh-bay-1212/trinh-sua-website/common.md` trước.

**Hợp đồng UI giữ nguyên:**
- dùng component shadcn có sẵn và biến `--ui-*`;
- không thêm màu hex, không thêm `text-[..]` hay `rounded-[..]`;
- không thêm phụ thuộc.

## File được sửa

- `web/src/features/seller/site/SellerSiteEditorClient.tsx`
- `web/src/features/seller/site/SiteNavigationEditor.tsx`
- `web/src/features/seller/site/navEditorUtils.ts` và `navEditorUtils.test.mjs`
- `web/src/features/seller/site/sectionListOps.ts` và `sectionListOps.test.mjs`
- `web/src/features/seller/site/SitePreviewContent.tsx`
- `web/src/features/seller/site/siteError.ts` và `siteError.test.mjs`
- `web/src/features/seller/site/pages/SellerSitePageEditorClient.tsx`
- `web/src/app/(seller)/seller/site/page.tsx`: chỉ để đọc thêm tham số URL.
- `web/src/features/site/templateValidator.ts` và `templateValidator.test.mjs`: **chỉ đổi chuỗi thông báo**. Không đổi logic, mã lỗi (`code`), đường dẫn (`path`) hay regex.
- Test nào khẳng định đúng câu cũ thì sửa theo câu mới, gồm cả `tests/e2e-web/**` và `tests/ui-flows/**`. Chỉ sửa dòng so chuỗi.

## File cấm

- Mọi file khác. Đặc biệt `web/src/features/site/**`, trừ `templateValidator.ts` và test của nó.
- `web/src/lib/server/**`, `web/src/features/seller/shell/**`, `web/src/components/**`, `services/**`, `proto/**`.

Không commit.

**Máy đang quá tải** (lệnh của phiên điều phối):
- Không chạy `npm run build`, `make` hay `npm run test:unit` toàn bộ.
- Chỉ chạy các lệnh ở mục "Kiểm tra phải chạy".

## G1. Xóa khối thì vùng chọn sang khối kề bên

Hiện tại `handleDeleteSection` trong `SellerSiteEditorClient.tsx` (khoảng dòng 819) chọn `next[0]` khi xóa khối đang chọn, tức nhảy về khối đầu trang. Hệ quả: nút "Thêm khối" chèn sau khối đầu.

- Thêm hàm thuần vào `sectionListOps.ts`: `adjacentSectionIdAfterDelete(sections, id)`.
  - Trả id khối đứng **sau** khối bị xóa.
  - Nếu khối bị xóa là cuối danh sách thì trả khối đứng **trước**.
  - Nếu không còn khối nào thì trả `null`.
  - Nếu `id` không có trong danh sách thì trả `null`.
- Trong `handleDeleteSection`:
  - tính id kề bên từ `activePageSections` **trước** khi cập nhật;
  - gọi `setSelectedSectionId` **bên ngoài** hàm updater, vì không được gọi setState bên trong updater;
  - chỉ đổi vùng chọn khi khối bị xóa đang được chọn, như logic hiện tại.
- Test trong `sectionListOps.test.mjs`: giữa, cuối, đầu, còn một khối, id không tồn tại.

## G2. Bấm chọn khối trên xem trước trang Thông tin

`SitePreviewContent.tsx` khoảng dòng 235–248 dựng `<article key={sec.id}>` cho khối chữ trên trang Thông tin nhưng không có `id`. Bộ chọn khối dò theo `id` của phần tử, xem `previewSectionSelect.ts`.

1. Thêm `id={sec.id}`.
2. Kiểm tiếp `selectablePreviewSectionIds` trong `SellerSiteEditorClient.tsx`, khoảng dòng 2687:
   - nếu khi xem trang Thông tin danh sách này đã có id các khối chữ, thì chỉ cần bước 1;
   - nếu chưa có, chỉ thêm khi sửa được trong vài dòng. Nếu phải sửa nhiều hơn, **dừng và báo lại**, không làm (phiên điều phối: nếu cần hơn một `id` thì để P2).
3. Kiểm không trùng `id` trong cùng trang xem trước.

## G3. U9: thêm trang nội dung vào menu nhanh hơn

Mục tiêu đo được: thêm mục menu tới một trang nội dung có sẵn **≤ 6 lần bấm**, tính cả "Xuất bản" và bước xác nhận. Đường đo:
1. tab Điều hướng;
2. mở ô chọn trang;
3. chọn trang;
4. Xuất bản;
5. xác nhận.

Menu mặc định phải được giữ. Hàm `navAddHeaderLink` đã lo việc này: menu đang dùng mặc định thì thêm mục mới vào sau các mục mặc định.

### G3a. Ô "Thêm trang nội dung vào menu" trong `SiteNavigationEditor.tsx`

- Đặt cạnh nút "Thêm mục menu" của thẻ "Menu đầu trang". Đây là một `Select` có sẵn trong file, placeholder "Thêm trang nội dung vào menu".
- Danh sách chọn gồm các trang trong `sitePages`:
  - lọc như `validPages` hiện có;
  - bỏ các trang đã có mục `kind: "page"` cùng `target` trong menu đầu trang.
  - Hết trang để chọn, hoặc menu đã đủ `MAX_NAV_HEADER_LINKS`, thì ẩn ô này.
- Chọn một trang thì gọi `updateHeader(navAddHeaderLink(header, link))`. `link` là một mục `kind: "page"`, `target` là slug, `label` là tiêu đề trang cắt theo `MAX_NAV_LABEL_RUNES`. Tạo `id` bằng cùng cách `createDefaultNavigationLink` đang dùng, không tự đặt cách mới.
- Sau khi thêm, ô quay về placeholder.
- Nếu cần hàm dựng mục `page`, đặt nó trong `navEditorUtils.ts` và có test:
  - giữ menu mặc định khi menu rỗng;
  - không thêm trùng;
  - cắt nhãn dài.

### G3b. Lỗi "Tên hiển thị" chỉ hiện khi rời ô

- `labelError` trong `NavigationLinkRow` hiện ngay khi vừa thêm một mục có nhãn rỗng. Thêm cờ `labelTouched`, đặt khi `onBlur` của ô nhãn.
- Chỉ hiện lỗi nhãn khi đã chạm ô. Riêng nhãn quá dài thì báo ngay như cũ.
- Ô đích đã làm kiểu này: `targetTouched` và `navVisibleTargetError`. Làm theo cùng mẫu.
- Lưu hay xuất bản với nhãn rỗng vẫn phải bị chặn như hiện tại. Không nới kiểm tra lúc lưu.

### G3c. Lối tắt sau khi xuất bản trang nội dung

Quy tắc chống ghi nhầm vào bản nháp đang dở:
- **không** ghi thẳng vào bản nháp website từ trình sửa trang;
- thay vào đó mở trình sửa website với mục menu đã thêm sẵn, ở trạng thái **chưa lưu**. Người bán thấy, có thể hoàn tác, và tự bấm Xuất bản.

Các bước:
- `SellerSitePageEditorClient.tsx`: sau khi xuất bản trang thành công, ở khu vực trạng thái xuất bản, hiện liên kết dạng nút "Thêm vào menu đầu trang". Liên kết tới `/seller/site?tab=navigation&add_page=<slug đã encode>`. Trang chưa xuất bản thì không hiện.
- `app/(seller)/seller/site/page.tsx`: đọc thêm `add_page` từ `searchParams`, theo cách đang đọc `tab`. Lấy chuỗi đầu nếu là mảng. Chuyển xuống `SellerSiteEditorClient` qua prop mới `initialAddPageSlug?: string`.
- `SellerSiteEditorClient.tsx`: chỉ một lần khi đã có cấu hình và danh sách trang (dùng ref để không chạy lại).
  - Tìm trang theo slug trong danh sách trang mà trình sửa menu đang dùng.
  - Không tìm thấy: toast lỗi "Không tìm thấy trang nội dung này. Kiểm tra lại trong mục Trang nội dung." Không đổi cấu hình.
  - Đã có trong menu: toast "Trang này đã có trong menu đầu trang."
  - Menu đã đủ số mục: toast nói rõ menu đã đủ tối đa N mục và cách sửa (xóa bớt một mục).
  - Còn lại: thêm mục qua `pushConfig` để hoàn tác được. Toast: "Đã thêm “<tiêu đề>” vào menu đầu trang. Bấm Xuất bản để cập nhật website."
  - Xong thì bỏ `add_page` khỏi URL bằng `router.replace`, giữ `tab=navigation`, để tải lại không thêm lần nữa.
- Chặn rời trang (B2) tự áp dụng, vì trạng thái lúc này là chưa lưu.

## G4. Câu chữ trong trình kiểm cấu hình

Danh sách cần sửa:
- `docs/research/cau-chu/kiem-ke-chu.md` mục C.3, các dòng `templateValidator.ts`: 287, 288, 289, 290 (khoảng 42 chỗ);
- `web/src/features/seller/site/siteError.ts`: dòng 73, 85, 111, 127, 144.

Đọc từ nhánh của phiên 5:
- danh sách: `git show origin/feat/r2-cau-chu:docs/research/cau-chu/kiem-ke-chu.md`;
- giọng văn: `git show origin/feat/r2-cau-chu:docs/research/cau-chu/giong-van.md`, mục 4 "Câu báo lỗi";
- thuật ngữ: `git show origin/feat/r2-cau-chu:.agents/briefs/thuat-ngu-chuan/glossary.md`.

Cách viết:
- Câu báo lỗi nói việc gì xảy ra, rồi nói cách sửa. Câu ngắn, xưng hô theo giọng văn với người bán.
- Không dùng chữ kỹ thuật nội bộ trong câu: `schema`, `schema v2`, `pdp`, `props`, `settings`, `layout.slots`, `CTA`, `theme`, `HTML`, `CSS`, `IP`, `on*=`, `data:`. Thay bằng tên người bán thấy trên giao diện, ví dụ:
  - "trang sản phẩm" thay `pdp`;
  - "khối" hoặc "thành phần" theo glossary;
  - "nút hành động" thay "nút CTA";
  - "màu" thay `theme.*`.
- Riêng trình sửa mã (`TemplateCodeEditorTab`): người bán đang sửa mã cấu hình, nên được gọi đó là "mã cấu hình". Giữ nguyên tên khóa ở dạng code nếu câu cần chỉ đúng khóa, vì glossary mục cuối cho giữ identifier và key JSON. Nhưng câu chính phải đọc được với người không biết lập trình.
- Không đổi `code` của issue. Test so `code` thì giữ nguyên.
- Câu nào phân vân: giữ câu cũ và liệt kê ở cuối báo cáo, để manager hỏi phiên 5.

## Kiểm tra phải chạy

Chạy trong `web/`:

```bash
npx eslint <các file đã sửa>
npx prettier --check <các file đã sửa>
npx tsc --noEmit -p tsconfig.json
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/site/*.test.mjs src/features/seller/site/pages/*.test.mjs src/features/site/templateValidator.test.mjs
rg -n "<vài câu cũ tiêu biểu>" ../tests ../web/src
```

Lệnh `rg` cuối dùng để chắc không còn test nào so câu cũ. Nếu `tsc` ghi đè `tsconfig.json`, hoàn nguyên nó.

## Báo lại

- Diff tóm tắt theo G1–G4.
- Bảng câu cũ → câu mới của G4.
- Danh sách câu còn phân vân.
- Kết quả từng lệnh kiểm tra, ghi rõ số test pass/fail.
- Phần chưa làm, kèm lý do.
