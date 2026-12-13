# Brief K, tàu 5, phiên 1: bản xem trước ẩn "Flash Sale" giống website thật, và ghi nghiệm thu G2

- **Nhánh:** `feat/r2-trinh-sua-website-t4`, tách từ `a9ef3b3f`.
- **Thư mục làm việc:** `/Users/Apple/Document/nexusmart-trinh-sua-website`.
- **Không commit, không build, không chạy `make`.**

## File được sửa (chỉ những file này)

- `docs/research/trinh-sua-website/nghiem-thu.md`
- `web/src/app/(seller)/seller/site/page.tsx`
- `web/src/app/(seller)/seller/site/preview/page.tsx`
- Trong `web/src/features/seller/site/`:
  - `previewData.ts`
  - `previewData.test.mjs`
  - `SitePreviewContent.tsx`
  - `SellerSiteEditorClient.tsx`
  - `TemplateGalleryTab.tsx`
  - `TemplateCodeEditorTab.tsx`
  - `SiteDraftPreviewClient.tsx`

**Không sửa** `features/site/SiteShell.tsx`, `siteNav.ts` hay `siteFlashNav.server.ts`. Nếu cần sửa file nào khác thì dừng lại và báo.

## A. Ghi nghiệm thu G2 vào `nghiem-thu.md`

1. Thêm mục `## 10. Tàu r2-t4: G2 và lỗi ".."` ngay sau mục 9. Mục "Dữ liệu đã đổi trên stack audit" đổi thành mục 11. Cập nhật mọi chỗ trong file có nhắc tới số mục này.
2. Viết theo cùng dạng mục 9: một câu mở đầu, rồi bảng "Bước | Kết quả", rồi các gạch đầu dòng. Dữ liệu:
   - **Phạm vi:** nhánh `feat/r2-trinh-sua-website-t3` = `b9796b7f`, đã vào `release/r2-t4` bằng commit `a9ef3b3f`. Phiên điều phối review đạt.
   - **Kiểm web trên `b9796b7f`:** lint, format, tsc, check:data đều 0; unit 1505/1505; w2a 14/14; build 0.
   - **Đi trình duyệt G2.** Build riêng chạy ở cổng 43311, trỏ vào gateway audit (stack chạy `784df0c4`), shop `da-nang`. Kết quả: **đạt**.
     - **1440 px, xem trước trang Thông tin:**
       - `article#dn-text` có id; iframe có 3 id, không trùng.
       - Bấm vào khối thì danh sách khối chuyển sang "Trang chủ" và chọn đúng "Giặt mềm enzyme…"; bản xem trước vẫn ở "Thông tin"; viền chọn liền 2 px.
     - **Trang chủ, 1440 px và 390 px:** bấm vào khối (`dn-featured` ở 390 px) thì chọn đúng, có viền 2 px.
     - **390 px, trang Thông tin:** danh sách khối từ "Thông tin" chuyển sang "Trang chủ" và chọn đúng khối; bản xem trước vẫn ở "Thông tin"; có viền 2 px; không tràn ngang (`scrollWidth` 390).
     - Không có thay đổi chưa lưu. Console 0 lỗi; mạng 0 response 4xx/5xx.
     - Ảnh: `.runs/trinh-sua-website/shots/t4-g2-info-select-1440.png`, `t4-g2-info-select-390.png` ở cây chính.
   - **Lỗi "..":** không thử trên trình duyệt, vì phải tạm khóa site, tức là đổi dữ liệu. Có test trong `siteEditorState.test.mjs`, fail trên code cũ và pass sau khi sửa.
   - **Phát hiện:** bản xem trước vẫn hiện "Flash Sale", còn website thật đã ẩn mục này (W1). Sửa ở tàu 5, xem phần B của brief này.
3. Ở mục 2 hoặc 3 (bảng lỗi và cải tiến), thêm dòng G2 và dòng ".." theo cùng dạng "trước / sau" nếu bảng đó có chỗ phù hợp. Ở mục 4 (test hồi quy), thêm hai test mới:
   - G2: 6 test trong `previewSectionSelect.test.mjs`;
   - "..": 1 test trong `siteEditorState.test.mjs`.
4. Mục dữ liệu: thêm một dòng nói lượt thử G2 không lưu và không xuất bản; `da-nang` vẫn chạy v1.

## B. Bản xem trước ẩn "Flash Sale" khi shop không có khung Flash Sale

### Hiện trạng

- Website thật: `app/(site)/s/[host]/layout.tsx` gọi `loadShopHasFlashSale(shop_id)` (`features/site/siteFlashNav.server.ts`), rồi truyền `hasFlashSale` cho `SiteShell`.
  - `SiteShell` dùng giá trị này để ẩn mục `/flash-sale` ở menu đầu trang, chân trang, menu điện thoại và ô tìm kiếm.
  - Khi gateway lỗi, hàm trả `true`, tức là vẫn hiện mục này.
- Bản xem trước: `SitePreviewContent.tsx` dựng `<SiteShell … previewMode>` mà không truyền `hasFlashSale`. `SiteShell` lấy mặc định `true`, nên mục "Flash Sale" luôn hiện.
- `SitePreviewContent` được dựng ở 5 chỗ:
  - `SellerSiteEditorClient.tsx` (2 chỗ);
  - `TemplateGalleryTab.tsx`;
  - `TemplateCodeEditorTab.tsx`;
  - `SiteDraftPreviewClient.tsx`, cho trang `/seller/site/preview`.

### Cách sửa

1. `previewData.ts`: `buildPreviewStorefrontDataset` nhận thêm `hasFlashSale?: boolean`. Kiểu `PreviewStorefrontDataset` có thêm `hasFlashSale: boolean`. Không truyền thì là `true`, giống mặc định của `SiteShell`.
2. `SitePreviewContent.tsx`: thêm prop tùy chọn `hasFlashSale?: boolean`, truyền thẳng cho `SiteShell`. Không truyền thì để `SiteShell` tự dùng mặc định.
3. `app/(seller)/seller/site/page.tsx`:
   - trong khối `if (verifiedShopId && !siteRes.error)`, gọi `loadShopHasFlashSale(verifiedShopId)` song song với `loadShopSiteRenderData` bằng `Promise.all`;
   - truyền kết quả vào `SellerSiteEditorClient` qua prop mới `previewHasFlashSale`;
   - lỗi ở khối `try` thì giữ cách xử lý hiện có và dùng `true`.
4. `SellerSiteEditorClient.tsx`: nhận `previewHasFlashSale?: boolean`, truyền vào `buildPreviewStorefrontDataset`. Ở 2 chỗ dựng `SitePreviewContent`, thêm `hasFlashSale={previewDataset.hasFlashSale}`.
5. `TemplateGalleryTab.tsx` và `TemplateCodeEditorTab.tsx`: thêm `hasFlashSale={previewDataset.hasFlashSale}`.
6. `app/(seller)/seller/site/preview/page.tsx`:
   - gọi `loadShopHasFlashSale(session.user.shopId)`, chạy song song với lệnh tải dữ liệu hiện có nếu làm được gọn;
   - truyền vào `SiteDraftPreviewClient` qua prop `hasFlashSale`, rồi `SiteDraftPreviewClient` truyền tiếp cho `SitePreviewContent`.
7. Không thêm chữ hiển thị nào. Chú thích trong code viết tiếng Anh, ngắn.

### Test, trong `previewData.test.mjs`

Phải fail trên code cũ.

1. `buildPreviewStorefrontDataset`:
   - không truyền `hasFlashSale` thì `dataset.hasFlashSale === true`;
   - truyền `false` thì ra `false`.
2. Đọc mã nguồn, theo cách các file test trong thư mục này đang làm:
   - `seller/site/page.tsx` và `seller/site/preview/page.tsx` đều import và gọi `loadShopHasFlashSale(`;
   - `SitePreviewContent.tsx` truyền `hasFlashSale={hasFlashSale}` cho `SiteShell`;
   - cả 5 chỗ dựng `<SitePreviewContent` đều có prop `hasFlashSale=`. Đếm số lần xuất hiện trong từng file.

### Lệnh phải chạy xanh (trong `web/`)

```bash
npm run lint
npm run format:check
npx tsc --noEmit
npm run test:unit
npm run check:data
```

## Báo lại

- Danh sách file đã sửa.
- Kết quả từng lệnh: số test pass và fail.
- Bằng chứng test fail trên code cũ.
- Phần nào chưa làm.
