# Swarm B — Website cửa hàng: một kiểu chung cho cả 8 mẫu, cùng các lỗi UX đã thấy

Đọc trước: `.agents/briefs/ui-unify/contract.md` (bắt buộc, thắng mọi tài liệu thiết kế cũ), `web/CLAUDE.md`, skill `frontend-design`.
Kết quả kiểm UI 12/12: `_ledgers/2026-12-12-thong-nhat-ui/FINDINGS.md`.

## Bối cảnh

Mỗi mẫu site đổi cả nền, chữ, bo góc (nhiều mẫu bo 0 px nên nút vuông), font; cùng một trang lại trộn chip bo tròn, nút vuông, nút Hỗ trợ
đen bo tròn. Thư mục của bạn có khoảng 843 giá trị Tailwind tuỳ ý trong 52 file. Chủ dự án chọn: site cửa hàng theo cùng một kiểu với nền tảng,
mẫu chỉ còn khác màu nhấn, font và chế độ sáng/tối (contract §2).

## Thư mục được sửa

- `web/src/app/(site)/**`
- `web/src/features/{site,search,commerce,checkout,product,account,chat,assistant}/**`
- `web/src/lib/site/**`, `web/src/lib/server/sites.ts`, `web/src/lib/catalog-map.ts` (và test cạnh chúng)
- `web/src/styles/ui.css`, `web/src/context/**`

Cấm sửa: mọi thư mục khác; `web/src/components/ui/**` chỉ đọc. `features/account/AuthForms.tsx` còn hiển thị trên trang đăng nhập host gốc
(swarm A làm khung trang đó), nên giữ nó chạy đúng ở cả hai nơi.

## Việc cần làm

1. **Theme** (`web/src/lib/site/theme.ts`, `buildSiteUiVars` và nơi quyết định `data-site-theme-mode` trong
   `features/site/shell/SiteThemeRoot.tsx`): theo đúng contract §2 — chỉ lấy màu nhấn, font, chế độ sáng/tối từ mẫu; nền/thẻ/viền/chữ lấy
   bảng cố định sáng hoặc tối; `primary`/`brand`/`ring` làm đậm/sáng tới tương phản ≥ 4.5:1 với nền; `--ui-radius: 0.75rem` mọi mẫu;
   `--ui-shadow-card` như ứng dụng. Thêm/sửa unit test: 8 mẫu đều có `primary` ≥ 4.5:1 trên nền, radius luôn `0.75rem`, mẫu tối dùng bảng tối.
2. **`ui.css`**: bỏ chỗ ép site phẳng (`--ui-shadow-card: none`, `--ui-shadow-button: none`) nếu có; giữ rule nền tối cho
   `[data-site-theme-mode="dark"]` nhưng khớp bảng tối của contract. Không thêm biến ngoài `--ui-*`.
3. **Áp bảng ánh xạ** của contract cho mọi file trong thư mục được sửa. Mọi trang site dùng chung khung `max-w-7xl` (header, footer, nội dung,
   giỏ, checkout, chi tiết đơn, tài khoản; hiện chi tiết đơn ~1000 px lệch header ~1200 px). Bố cục riêng từng mẫu giữ nguyên.
4. **Nút Hỗ trợ nổi** (`SiteSupportDock` và widget chat/trợ lý): `<Button>` theo `primary` của site (không nền đen cố định); trang có đệm đáy
   đủ để nút không che nội dung cuối trang; ở 390 px khi có thanh "Mua ngay" dính đáy thì nút nằm trên thanh đó. Hiện nó che "Xem tất cả ưu đãi"
   (bach-dang), "Giới thiệu cửa hàng" (bep-nho), dải ảnh nhỏ PDP và nút "Đặt mua" ở 390 px.
5. **Dải tin cậy** (`features/site/ShopTrustSignalsStrip.tsx`): ẩn chỉ số chưa có dữ liệu (0 đánh giá, chưa có dữ liệu phản hồi,
   0 người theo dõi); giữ "Tham gia từ …" và nút Theo dõi.
6. **Số đếm danh mục cộng trùng** ở `/products`: Bạch Đằng hiện "Tất cả 4", "Thời trang 12", "Áo thun 6", "Đồ lót 2" (thực tế 4/3/1).
   Kiểm trước xem facet từ search (`directFacetCountsBySlug` trong `web/src/lib/server/sites.ts` khoảng dòng 917) đã tính theo nhánh chưa;
   sửa đúng đường cộng dồn đó (nhánh dự phòng `buildCategoryProductCounts` đang đúng). Tách phần tính thành hàm thuần trong
   `lib/catalog-map.ts`, thêm unit test cây 3 cấp (cha → con → cháu) với cả facet theo nhánh lẫn facet trực tiếp.
7. **Chữ giữ chỗ** ở `features/site/OnePageLaunchHero.tsx` (khoảng dòng 70–100): sản phẩm không phải quần áo (ví dụ matcha ở
   Trà Cà Phê Cao Nguyên) đang hiện "Thiết kế tinh gọn, dễ ứng dụng hằng ngày", "Chất liệu chọn lọc, hoàn thiện bền bỉ". Khi sản phẩm không có
   `fit`/`fabric` thì lấy thông tin thật của sản phẩm (mô tả ngắn, thuộc tính) hoặc ẩn dòng mô tả, không dùng câu chung chung.
8. **Placeholder email** ở `features/account/AuthForms.tsx` (dòng 343, 920, 1133, 1208): đổi `tenban@nexusmart.vn` và `tenban@gmail.com` về
   một ví dụ chung `ten@email.com`.
9. **Checkout**: thẻ giao hàng đang lặp "Chuyển phát Nexus Chuyển phát Nexus tiêu chuẩn"; hiện tên đơn vị một lần rồi tên dịch vụ.
10. **Logo shop** ở header/đăng nhập: khung `size-9 rounded-md overflow-hidden` ảnh `object-cover`, không méo.
11. Ngân sách First Load JS trang chủ site và PDP ≤ 296 kB (xem bảng route trong log build); giữ import từng file, overlay nạp `next/dynamic`.

## Tiêu chí nghiệm thu

- Mọi con số đếm ở contract §4 trong thư mục của bạn đạt 0 (dòng `max-w|w|h…` thì giảm và liệt kê chỗ giữ).
- Unit test mới cho theme (mục 1) và số đếm danh mục (mục 6) chạy xanh và đỏ khi gỡ bản sửa.
- `npm run lint`, `npm run format:check`, `npm run test:unit`, `npm run check:data`, build với `NEXT_DIST_DIR=.next-b` qua `lockf` xanh;
  `web/tsconfig.json` đã hoàn nguyên.
- Báo cáo theo contract §4, kèm danh sách chuỗi đã đổi (dải tin cậy, placeholder, checkout…) và test `tests/e2e-web`, `tests/ui-flows`
  cần sửa theo.
