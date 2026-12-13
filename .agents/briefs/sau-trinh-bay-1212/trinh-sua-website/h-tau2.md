# H. Tàu 2 của phiên 1: câu chữ theo phiên 5, mục "Chính sách" trên menu điện thoại

Nhánh `feat/r2-trinh-sua-website-t2`, tách từ `origin/release/r2-t2`. Đọc trước `AGENTS.md`, `web/CLAUDE.md` và `.agents/briefs/sau-trinh-bay-1212/trinh-sua-website/common.md`. Không commit.

Có hạn chót, nên chỉ làm đúng hai việc dưới đây.

## File được sửa

Chỉ sửa chuỗi, trừ khi việc ghi khác:

- `web/src/features/seller/site/SellerSiteDomainsSection.tsx`
- `web/src/features/seller/site/pages/SellerSitePagesListClient.tsx`
- `web/src/features/seller/site/pages/SellerSitePageEditorClient.tsx`
- `web/src/features/seller/site/SectionEditorPanel.tsx`
- `web/src/features/seller/site/SiteNavigationEditor.tsx`
- `web/src/features/seller/site/SellerSiteEditorClient.tsx`
- `web/src/features/seller/site/siteError.ts`
- `web/src/features/site/templateValidator.ts`
- `web/src/features/seller/site/previewData.ts`
- `web/src/features/seller/site/SitePreviewContent.tsx`
- `web/src/app/(seller)/seller/site/preview/page.tsx`
- `web/src/features/site/siteNav.ts` và `web/src/features/site/siteNav.test.mjs`: việc H2.
- `web/src/features/site/shell/SiteMobileDrawer.tsx`: việc H2.
- Test nào so câu cũ thì đổi giá trị mong đợi theo câu mới. Gồm `web/src/**/*.test.mjs`, `web/scripts/*.test.mjs`, `tests/e2e-web/**` và `tests/ui-flows/**`, nhưng chỉ sửa đúng dòng so chuỗi.

## File cấm

Mọi file khác. Không chạy `make`. Không build. Manager sẽ build.

## H1. Câu chữ phiên 5 đã chốt

Danh sách nằm ở `/Users/Apple/Document/nexusmart/.runs/trinh-sua-website/tau2-viec.md`, mục 1, có 12 dòng.

Số dòng trong bảng lấy trên nhánh cũ. Ở nhánh này, tìm theo **câu cũ**, không theo số dòng. Câu cũ là câu đang có chữ "bạn" hoặc "Bạn có chắc…". Riêng "Cửa hàng của bạn" là tên dự phòng.

Hai mục là hộp xác nhận:
- `SellerSiteDomainsSection.tsx`, hộp "gỡ tên miền":
  - tiêu đề "Gỡ tên miền riêng?";
  - nút chính "Gỡ tên miền";
  - nút phụ "Hủy";
  - giữ nguyên mô tả.
- `SellerSiteEditorClient.tsx`, hộp khôi phục:
  - tiêu đề "Khôi phục về phiên bản v{n}?", giữ nguyên biến số phiên bản đang dùng;
  - nút chính "Khôi phục".

Chuỗi "Ảnh phải thuộc thư viện ảnh của cửa hàng bạn." xuất hiện ở `siteError.ts` và 3 chỗ trong `templateValidator.ts`. Đổi **mọi** chỗ thành "Ảnh phải thuộc thư viện ảnh của cửa hàng. Vui lòng chọn ảnh trong thư viện hoặc tải ảnh lên."

Sau khi sửa, chạy lệnh dưới đây và báo những chỗ còn lại (không sửa thêm):

```bash
rg -n "bạn|Bạn" web/src/features/seller/site "web/src/app/(seller)/seller/site"
```

## H2. Menu điện thoại giữ mục "Chính sách" khi menu đã tùy chỉnh

**Hiện tại:** trong `SiteMobileDrawer.tsx`, khi có `navItems` tùy chỉnh, drawer chỉ hiện các mục tùy chỉnh. Mục "Chính sách" (`/policies`) chỉ có trong `DEFAULT_MOBILE_NAV_ITEMS`. Người bán vừa tùy chỉnh menu là khách trên điện thoại mất đường tới Chính sách.

**Cách làm:**
- Thêm hàm thuần vào `siteNav.ts`: `withPoliciesLink(items)`.
  - Nếu chưa có mục nội bộ nào trỏ tới `/policies` thì nối thêm mục "Chính sách" vào cuối. So khớp đường dẫn sau khi bỏ `?`, `#` và `/` cuối, giống cách `withoutFlashSaleLinks` đang làm.
  - Nếu đã có thì trả nguyên danh sách.
  - Đặt hằng của mục "Chính sách" trong `siteNav.ts`. `DEFAULT_MOBILE_NAV_ITEMS` trong drawer dùng lại hằng này, không khai báo hai lần.
- Trong `SiteMobileDrawer.tsx`, khi dùng mục tùy chỉnh (`filteredCustomItems.length > 0`) thì bọc kết quả bằng `withPoliciesLink`. Nhánh dùng mặc định giữ nguyên.
- Thêm test vào `siteNav.test.mjs`:
  - danh sách tùy chỉnh không có `/policies` thì thêm vào cuối;
  - đã có `/policies` (kể cả dạng `/policies/` hay `/policies?x=1`) thì không thêm;
  - danh sách rỗng thì trả một mục.

## Kiểm tra phải chạy

Chạy trong `web/`:

```bash
npx eslint <các file đã sửa>
npx prettier --check <các file đã sửa>
npx tsc --noEmit -p tsconfig.json
npm run test:unit
node --test scripts/w2a-web.test.mjs
rg -n "<vài câu cũ>" ../tests src scripts
```

Lệnh `rg` cuối dùng để chắc không còn test nào so câu cũ. Nếu `tsc` sửa `tsconfig.json` hay `next-env.d.ts` thì hoàn nguyên.

Báo lại:
- diff tóm tắt;
- bảng câu cũ → câu mới;
- kết quả từng lệnh, ghi rõ số test pass/fail;
- những chỗ còn "bạn".
