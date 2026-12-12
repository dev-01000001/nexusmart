# Brief I, tàu 3, phiên 1: ghi nghiệm thu tàu 2 và G2 (chọn khối trên xem trước trang Thông tin)

- **Nhánh:** `feat/r2-trinh-sua-website-t3`, tách từ `3ec51fce`.
- **Thư mục làm việc:** `/Users/Apple/Document/nexusmart-trinh-sua-website`.
- **Không commit:** Claude Code sẽ commit.
- **Không chạy:** `npm run build`, `make *`, docker. Máy đang tải nặng.

## File được sửa (chỉ những file này)

- `docs/research/trinh-sua-website/nghiem-thu.md`
- `web/src/features/seller/site/previewSectionSelect.ts`
- `web/src/features/seller/site/previewSectionSelect.test.mjs`
- `web/src/features/seller/site/SitePreviewContent.tsx`
- `web/src/features/seller/site/SellerSiteEditorClient.tsx`

Phiên khác đang sửa các file ngoài danh sách. Nếu thấy cần sửa file nào khác, kể cả `SitePreviewFrame.tsx`, `web/src/components/ui/**`, `web/src/lib/site/host.ts` hay `siteEditorUtils.ts`, thì **dừng lại và báo**, không sửa.

## A. Ghi kết quả đi trình duyệt tàu 2 vào `nghiem-thu.md`

Làm phần này trước và giữ riêng, để có thể commit tách khỏi G2.

1. Thêm mục `## 9. Đi trình duyệt trên bản tàu r2-t2` ngay sau mục 8. Mục "Dữ liệu đã đổi trên stack audit" hiện là mục 9 thì đổi thành mục 10. Cập nhật mọi chỗ trong file có nhắc tới số mục này.
2. Viết mục mới theo cùng dạng mục 8: một câu mở đầu, rồi bảng "Bước | Kết quả", rồi các gạch đầu dòng cho ảnh và ghi chú. Dữ liệu:
   - **Ngày và môi trường:** 13/12, stack audit `:43000` chạy `3ec51fce`, shop `da-nang`. Kết quả: **đạt**.
   - **Trước khi thử:** menu điện thoại 390 px có Sản phẩm, Mã giảm giá, Giới thiệu, Chính sách, Đăng nhập, Tạo tài khoản, Tra cứu đơn hàng.
   - **Tab Điều hướng, 1440 px:**
     - Câu ghi chú menu mặc định là câu mới, không còn "bạn".
     - Hộp "Dùng lại menu mặc định?" dùng câu mới; đã chọn Hủy.
     - Thêm mục "Thử menu tàu 2" (`/products`) thì không hiện lỗi.
   - **Xuất bản (v5):** trả 200. Khoảng 12 giây sau:
     - 1440 px: đầu trang có Sản phẩm, Mã giảm giá, Giới thiệu, Thử menu tàu 2. Flash Sale vẫn ẩn.
     - 390 px: menu điện thoại có các mục đó cộng **Chính sách**, rồi các mục tài khoản. Không tràn ngang (`scrollWidth` 390).
     - Chọn "Chính sách" thì mở `/policies`. **H2 đạt.**
   - **Câu chữ, 1440 px:**
     - Không còn chữ "bạn" ở cả 6 tab của trình sửa.
     - Hộp đổi mẫu: "Áp dụng mẫu Thời trang tối giản?", hai nút Hủy và "Áp dụng mẫu này"; đã chọn Hủy.
     - Hộp khôi phục: "Khôi phục về phiên bản v1?", hai nút Hủy và "Khôi phục".
   - **Khôi phục v1:** trả 200. Website trở về như lúc trước khi thử, ở 1440 px (3 mục) và 390 px (có Chính sách, không tràn ngang).
     - DB: bản đang chạy là v1, bản nháp không còn mục thử, chỉ v5 (lưu trữ) còn mục đó.
   - **Console và mạng:** 0 lỗi của sản phẩm, 0 response 5xx. Hai lần 404 là do gõ nhầm host `da-nang.shop.localhost`.
   - **Ảnh:** `.runs/trinh-sua-website/shots/t2-*.png` ở cây chính.
     - `t2-rollback-dialog-1440.png` chụp lúc hộp còn đang hiện dần nên chữ mờ.
     - Tiêu đề và nút của hộp đó đã đọc lại từ DOM.
3. Ở mục dữ liệu (mục 10 mới), thêm một dòng: `da-nang` có thêm v5 (lưu trữ), bản đang chạy là v1.
4. Ở mục 1, dòng gate, thêm kết quả tàu r2-t2: gate xanh trên `3ec51fce`, và đã lên prod (push `main` lúc 04:09 ngày 13/12).
5. Văn phong giống phần còn lại của file.

## B. G2: chọn khối chữ khi bấm vào xem trước trang Thông tin

### Hiện trạng (đã đọc code)

- `SitePreviewContent.tsx`, hàm `renderInfoPreview` (khoảng dòng 176–330):
  - dựng các khối chữ **của trang chủ** (`config.sections`, lọc `s.visible && s.type === "text"`) thành `<article key={sec.id}>`, **không có `id`**;
  - sau đó dựng khối riêng của trang Thông tin (`config.pages.info.sections`) qua `SiteRenderer`, khối này đã có `id={section.id}`.
- Trang `/about` thật cũng hiện khối chữ của trang chủ (`features/site/SiteInfoView.tsx`), nên bản xem trước làm vậy là đúng. **Không đổi phần hiển thị.**
- `SellerSiteEditorClient.tsx`:
  - `selectablePreviewSectionIds` (khoảng dòng 669) chỉ lấy id khối của trang đang xem (`getPageSections(config, previewPage)`).
  - Đang xem trang Thông tin thì khối chữ trang chủ không chọn được.
  - `handleSelectSectionFromPreview` (khoảng dòng 702) đặt `sectionPageKey = previewPage`, nên khối của trang chủ sẽ bị tìm trong danh sách trang Thông tin.
  - Prop `selectedSectionId` của `SitePreviewFrame` (khoảng dòng 2725) chỉ truyền khi `previewPage === sectionPageKey`.
- `SitePreviewFrame.tsx` dò `id` của phần tử được bấm qua `previewFindSelectableId`. **Không sửa file này.**
- Id khối được sinh dạng `${type}-${4 ký tự theo thời gian}-${n}`. Mẫu có sẵn id như `text-1`, nên id trùng giữa trang chủ và trang Thông tin hiếm nhưng vẫn có thể xảy ra.

### Hành vi cần có

1. Đang xem trang Thông tin, bấm vào một khối chữ của trang chủ:
   - danh sách khối bên trái chuyển sang **Trang chủ** và chọn đúng khối đó, panel cuộn tới khối như hiện nay;
   - bản xem trước **vẫn ở trang Thông tin**, khối được bấm có viền chọn.
2. Bấm vào khối riêng của trang Thông tin: giữ nguyên hành vi hiện nay (danh sách chuyển sang trang Thông tin).
3. Ở trang chủ, danh mục, chi tiết sản phẩm và giỏ hàng, hành vi giữ nguyên.
4. **Trùng id:** id có cả trong khối chữ trang chủ lẫn khối trang Thông tin thì:
   - khối trang Thông tin được ưu tiên;
   - `<article>` của khối chữ trang chủ đó **không mang `id`**;
   - id đó chỉ xuất hiện một lần trong danh sách chọn được, gắn với trang Thông tin.
   - Không có hai phần tử cùng `id` trong bản xem trước.

### Cách làm

1. Trong `previewSectionSelect.ts`, thêm **một** hàm thuần dùng chung. Tên tùy chọn, gợi ý `previewSelectableSections(previewPage, homeSections, pageSections)`.
   - Trả về danh sách `{ id, page }` theo thứ tự xuất hiện trên bản xem trước.
   - Từ danh sách này phải suy ra được tập id khối chữ trang chủ được gắn `id` trên trang Thông tin (thêm hàm phụ nhỏ nếu cần).
   - Bộ lọc khối chữ trang chủ phải **giống hệt** bản xem trước: `s.visible && s.type === "text"`.
   - Bỏ qua id rỗng.
   - Module vẫn không phụ thuộc React hay DOM. Chỉ dùng `import type` nếu cần kiểu dữ liệu, để `node --test` chạy được.
2. Trong `SitePreviewContent.tsx`, `<article>` của khối chữ trang chủ nhận `id={sec.id}` chỉ khi id đó nằm trong tập do hàm trên trả về. Không đổi gì khác.
3. Trong `SellerSiteEditorClient.tsx`:
   - `selectablePreviewSectionIds` lấy từ hàm trên.
   - `handleSelectSectionFromPreview` tra trang sở hữu id trong danh sách đó, đặt `setSectionPageKey(trang sở hữu)` rồi `setSelectedSectionId(id)`.
     - Giữ phần mở accordion và tăng `scrollEditorNonce`.
     - **Không đổi `previewPage`.**
   - Prop `selectedSectionId` của `SitePreviewFrame`: truyền `selectedSection.id` khi danh sách có mục cùng id **và** `page === sectionPageKey`, ngược lại truyền `null`.
     - Ở trang chủ và các trang khác, điều kiện này cho cùng kết quả với điều kiện cũ. Kiểm lại điều đó.
4. Không thêm chữ hiển thị mới. Chú thích trong code viết tiếng Anh, ngắn.

### Test trong `previewSectionSelect.test.mjs`

Theo cách file hiện có đang nạp module. Test hồi quy phải fail trên code cũ và pass sau khi sửa.

1. **Trang Thông tin, có khối chữ trang chủ:**
   - khối chữ hiện, khối chữ ẩn (`visible: false`) và khối không phải chữ chỉ cho khối chữ hiện vào danh sách, với `page: "home"`;
   - khối của trang Thông tin có `page: "info"`;
   - thứ tự đúng như bản xem trước.
2. **Trùng id giữa trang chủ và trang Thông tin** (phiên điều phối yêu cầu):
   - id đó có đúng một lần, `page: "info"`;
   - không nằm trong tập id gắn cho `<article>`.
3. **Trang chủ:** danh sách đúng bằng khối trang chủ, `page: "home"`, không thêm gì.
4. **Trang khác** (ví dụ `catalog`): không thêm khối chữ trang chủ.
5. **Id rỗng** bị bỏ qua.

### Lệnh phải chạy xanh (trong `web/`)

```bash
npm run lint
npm run format:check
npx tsc --noEmit
npm run test:unit
npm run check:data
```

Không chạy `npm run build`. Claude Code sẽ build.

### Báo lại

- Danh sách file đã sửa.
- Tên hàm đã thêm.
- Kết quả từng lệnh: số test pass và fail.
- Bằng chứng test 1 và 2 fail trên code cũ, ví dụ chạy với hàm cũ hoặc giải thích rõ.
- Phần nào chưa làm.
