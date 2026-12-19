# Swarm `seller-a`: U1, U2, U3, U4, U5, U6, U7, U8, U9, U10, U11

Đọc trước `.agents/briefs/sua-loi-test-agent-1712/common.md`, `web/CLAUDE.md` và skill `design-system`.

**Được sửa**
- `web/src/components/app/**`
- Trong `web/src/features/seller/`: `SellerOverviewClient.tsx`, `SellerProductsClient.tsx`, `ProductFormView*`, `collections/**`, `site/**`
- `web/src/app/(seller)/seller/page.tsx`
- `web/src/app/(seller)/seller/{products,site}/**`

**Cấm sửa**
- Mọi tệp khác trong `web/src/features/seller/**`: swarm `seller-b` đang sửa khuyến mãi, tin nhắn, đơn hàng, khách hàng, cài đặt và Trợ lý AI.
- `web/src/app/(seller)/seller/{promotions,chat,orders,returns,customers,profile,finance,engagement}/**`
- `web/src/app/api/**`, `web/src/lib/**`, `web/src/components/ui/**`, `web/src/styles/**`
- `web/src/features/{site,admin,platform}/**`
- `services/**`

Ghi chú về cuộn: swarm `site` thêm `html { scroll-padding-top: 5rem }` vào `ui.css`. Mọi `scrollIntoView` của bạn dựa vào quy tắc đó, nên đừng tự bù chiều cao header.

## 1. U1: thanh «… chưa lưu» đè header (7 màn)

- `web/src/components/app/SaveBar.tsx:32` là `sticky top-2 z-30`. Header `web/src/components/app/AppShell.tsx:206` là `sticky top-0 z-30 h-14` (56px).
- Khi cuộn, thanh dính ở 8px và đè header, che ô tìm kiếm, nút «Thiết kế website» và dòng mô tả.
- Cần: đẩy `top` xuống dưới header, khoảng 64px (`top-16`), để có khoảng thở. Đây là một chỗ sửa cho cả 7 màn.
- Grep mọi chỗ dùng `SaveBar` để chắc không màn nào nằm ngoài `AppShell`.

## 2. U2: thẻ chỉ số Tổng quan ghi khoảng ngày đang gõ

- `web/src/features/seller/SellerOverviewClient.tsx:852,881` ghép chân thẻ từ state `fromDate`/`toDate` của ô nhập.
- Biểu đồ và dòng 986 lại dùng `report.from_date`/`report.to_date`, tức kỳ đã áp dụng.
- Hậu quả: gõ khoảng sai thì thẻ ghi «15/12 → 01/12» trong khi số liệu vẫn của kỳ cũ.
- Cần: mọi chỗ hiển thị khoảng của số liệu dùng kỳ đã áp dụng (`report.*`).

## 3. U3: biểu đồ khi số nhỏ (trục tung lặp mốc, nhãn đè trục)

- `computeRoundTicks` ở `web/src/components/app/charts.tsx:7-23` chia đều 4 bước.
- Khi max = 1, mốc ra số lẻ (0, 0.25, 0.5…). Định dạng số nguyên hay VND thì thành «0, 0, 0, 1, 1» và «0₫, 0₫, 1₫».
- Cần:
  - Bước tối thiểu là 1 cho số đếm và tiền VND, để không có hai mốc in ra cùng chữ.
  - Nhãn trục không đè lên trục (xem `leftPad` dòng 106-107).
  - Tách hàm tính mốc sang tệp `.ts` riêng trong `components/app/` để test được, và giữ nguyên chữ ký export của `charts.tsx`.
- Test `node --test`:
  - `(0, 1)` ⇒ các mốc nguyên, không trùng.
  - `(0, 1_000_000)` ⇒ vẫn ra mốc tròn như cũ.

## 4. U4: tồn kho -1 chỉ báo bằng thông báo thoáng qua

- `web/src/features/seller/SellerProductsClient.tsx:706-713` (`handleUpdateSkuStock`) chỉ gọi `showToast`. Ô trong hộp «Sửa tồn kho» (khoảng dòng 1603-1628 và 2117-2235) không có dòng lỗi.
- Lượt chạy còn thấy ô vẫn là -1 mà lỗi đã tắt.
- Cần:
  - Dòng lỗi ngay dưới ô theo mẫu `Field` có sẵn, gắn `aria-invalid`.
  - Lỗi giữ nguyên tới khi giá trị hợp lệ: số nguyên ≥ 0 và ≥ số đang giữ.
  - Không gọi API khi giá trị sai.
- Test: tách hàm kiểm giá trị tồn kho, chạy `node --test` cho các giá trị -1, 1.5, nhỏ hơn số đang giữ, và một giá trị hợp lệ.

## 5. U5: «Gợi ý mô tả AI» giữ lỗi đỏ sau khi đã nhập đủ

- Ở `/seller/products/new` (`ProductFormView*`), sau khi nhập đủ thông tin mà nút gợi ý cần, dòng lỗi vẫn còn.
- Cần: lỗi thiếu thông tin tự xoá, hoặc tính lại, khi các ô liên quan thay đổi.
- Test: hàm thuần nếu tách được.

## 6. U6: «Hủy» ở thêm và sửa sản phẩm rời trang không hỏi

- Khi form có thay đổi (đang hiện thanh «Sản phẩm mới chưa lưu»), bấm «Hủy» thì hỏi xác nhận bằng `AlertDialog` có sẵn: «Bỏ thay đổi?», kèm hai nút «Tiếp tục chỉnh sửa» và «Bỏ thay đổi».
- Form chưa có thay đổi thì rời trang ngay như cũ.
- Áp dụng cho cả trang sửa sản phẩm nếu dùng chung component.

## 7. U7: chú thích nhập CSV sai

- `SellerProductsClient.tsx:2361` ghi «Chỉ hỗ trợ tạo mới sản phẩm.», trong khi hộp thoại có hai chế độ `CREATE`/`UPSERT` (dòng 2427-2460).
- Cần: chú thích đúng với cả hai chế độ, hoặc đổi theo chế độ đang chọn, dùng đúng nhãn của hai lựa chọn.

## 8. U8: bộ sưu tập

- Ở `web/src/features/seller/collections/CollectionFormClient.tsx`, bấm lưu bộ sưu tập tự động mà điều kiện lỗi thì màn đứng ở đầu trang.
- Cần: cuộn tới và focus vào khối hoặc ô lỗi «Điều kiện tự động».
- Chữ gợi ý «Tìm theo tên hoặc đường dẫn…» ở `SellerCollectionsClient.tsx` bị cắt: rút gọn cho vừa ô.

## 9. U9: lỗi Thiết kế website lộ đường dẫn kỹ thuật

- `web/src/features/seller/site/siteEditorUtils.ts:1688` trả `` `[${first.path}] ${first.message}` ``, nên người bán thấy «[theme.accent_color] …».
- Cần:
  - Tìm xem đã có bảng `path → nhãn tiếng Việt` trong `features/seller/site` chưa; có thì dùng, chưa có thì thêm cho các path mà validator trả.
  - Câu lỗi nêu nhãn trường người bán thấy, ví dụ «Màu nhấn». Path lạ thì bỏ hẳn tiền tố `[...]`.
- Test `node --test`: path `theme.accent_color` ⇒ câu có «Màu nhấn» và không có «[».

## 10. U10: trang nội dung

- `web/src/features/seller/site/pages/SellerSitePageEditorClient.tsx`: ô «Tiêu đề trang» vẫn hiện lỗi sau khi đã nhập đúng. Lỗi phải mất khi giá trị hợp lệ.
- `SellerSitePagesListClient.tsx`: chữ gợi ý ô tìm bị cắt, rút gọn cho vừa ô.

## 11. U11: xem trước 390px không có nút menu (kiểm trước)

- Ở `/seller/site/preview`, khung 390px không thấy nút mở menu của website.
- Khung là iframe thật (`web/src/features/seller/site/SitePreviewFrame.tsx:76`), nên media query vẫn chạy.
- Đọc mã và tìm nguyên nhân:
  - Nằm trong `features/seller/site` thì sửa.
  - Nằm ở header website (`web/src/features/site/**`) thì KHÔNG sửa; ghi file:dòng vào báo cáo.
  - Không thấy nguyên nhân thì ghi những gì đã đọc.

## Kiểm trước khi báo xong

Chạy trong `web/`:
```
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test <các tệp test mới>
npx eslint <các tệp đã sửa>
npx prettier --check <các tệp đã sửa>
npx tsc --noEmit -p .
```
