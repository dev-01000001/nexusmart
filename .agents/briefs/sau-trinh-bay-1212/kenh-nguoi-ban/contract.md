# Phiên 3 (Kênh Người Bán), bước 5: hợp đồng chung cho 4 swarm

Chủ dự án duyệt ngày 12/12/2026. Căn cứ nằm ở `docs/research/kenh-nguoi-ban/de-xuat.md`, trong đó mục 10 ghi quyết định cuối. Mọi swarm làm trong worktree `/Users/Apple/Document/nexusmart-kenh-nguoi-ban` (nhánh `feat/r2-kenh-nguoi-ban`), và **chỉ sửa code trong `web/`**.

## 1. Đọc trước

- `AGENTS.md`, `web/CLAUDE.md`, skill `design-system`.
- Hợp đồng UI `.agents/briefs/ui-unify/contract.md`: giữ nguyên, không nới.
- **Thuật ngữ và giọng văn đã duyệt ngày 12/12** nằm ở nhánh của phiên 5. Đọc bằng:
  - `git show feat/r2-cau-chu:.agents/briefs/thuat-ngu-chuan/glossary.md`
  - `git show feat/r2-cau-chu:docs/research/cau-chu/giong-van.md`
  - `git show feat/r2-cau-chu:docs/research/cau-chu/kiem-ke-chu.md`: lấy các dòng ghi "Phiên 3" ở §B.2 và §C.3. Cột "đề xuất" chỉ là bản nháp; chỗ nào trái `giong-van.md` thì theo `giong-van.md`.
- Những điểm hay vấp:
  - viết "hủy, xóa, khóa" (không viết "huỷ, xoá, khoá");
  - "In vận đơn" (không viết "In nhãn");
  - nút là động từ, tối đa 4 chữ, không kèm phím tắt;
  - với người bán thì không xưng "bạn";
  - hộp xác nhận có tiêu đề "Động từ + đối tượng?", thân nói hậu quả, nút chính lặp lại động từ, nút phụ là "Hủy". Không viết "Bạn có chắc…";
  - tiền ghi `199.000₫`.

## 2. Sở hữu file

| Swarm | Được sửa | Ghi chú |
|---|---|---|
| **A**: đơn hàng, trả hàng | `web/src/features/seller/{SellerOrdersClient,SellerOrderDetailClient,SellerOrderQuickDrawer,SellerReturnsClient}.tsx`, `features/seller/{sellerReturns,sellerReturnExchangeHelpers,sellerApiTypes,types}.ts` và test `.test.mjs` cùng tên, `app/(seller)/seller/orders/**`, `app/(seller)/seller/returns/**`, `app/api/seller/orders/**`, `app/api/seller/returns/**`. File test mới: `features/seller/sellerOrdersUi.ts` + `sellerOrdersUi.test.mjs`. | |
| **B**: khung, Tổng quan, menu, ⌘K, tin nhắn, đánh giá | `web/src/components/app/AppShell.tsx`, `components/app/navMatch.ts` (+test), `features/seller/shell/**`, `features/seller/SellerShell.tsx`, `features/seller/sellerShellData.ts` (+test), `features/seller/SellerOverviewClient.tsx`, `app/(seller)/seller/page.tsx`, `app/(seller)/seller/engagement/**`, `app/(seller)/seller/chat/**`, `features/seller/{sellerChatHelpers,sellerChatReadReceipts}.ts` (+test) | Trong `sellerNav.ts`, **không đụng** mục "Báo cáo AI" (ở menu và bảng tìm nhanh): phiên 2 đang đổi mục này thành "Trợ lý AI". |
| **C**: sản phẩm, bộ sưu tập, ảnh | `web/src/features/seller/{ProductFormView,SellerProductsClient}.tsx`, `features/seller/{ProductFormView.variants,SellerProductsHelpers}.ts` (+test), `features/seller/collections/**`, `app/(seller)/seller/products/**` (gồm `collections`), `app/api/seller/products/**`, `app/api/seller/collections/**`, `app/api/seller/media/**`, `components/app/IndexTable.tsx` | Phần AI trong `ProductFormView.tsx` chỉ sửa đúng L14. |
| **D**: khuyến mãi, khách hàng, hồ sơ | `web/src/features/seller/{SellerPromotionsClient,PromotionsDiscountProgramsTab}.tsx`, `features/seller/sellerServer.ts`, `features/seller/sellerVoucherNewUser*`, `features/seller/customers/**`, `app/(seller)/seller/promotions/**`, `app/(seller)/seller/customers/**`, `app/api/seller/{vouchers,flash-sales,discount-programs,customers}/**` (thư mục nào có thì sửa), `app/(seller)/seller/profile/SellerProfileClient.tsx` (**chỉ** phần ghi ở brief D) | Không sửa khối "Gợi ý trả lời AI" trong `SellerProfileClient.tsx` (phiên 2). |

File dùng chung trong phần phiên 3:
- `features/seller/sellerApiTypes.ts`, `features/seller/types.ts` và `features/seller/sellerHelpers.test.mjs`: **chỉ swarm A** được sửa. Swarm khác cần kiểu mới thì khai báo ngay trong file của mình.
- `features/seller/sellerServer.ts`: chỉ swarm D được sửa.

Bốn swarm build song song, nên một file đang sửa dở của swarm khác có thể làm `next build` lỗi. Khi đó, kiểm riêng file của mình bằng `npx tsc --noEmit -p . | grep <đường dẫn của mình>`, ghi lỗi của file khác vào báo cáo, và **không** sửa file đó.

**Cấm sửa** (thuộc phiên khác):
- `web/src/features/seller/site/**`, `app/(seller)/seller/site/**` (phiên 1);
- `app/(seller)/seller/ai-reports/**`, `features/seller/sellerSuggestReplyHelpers*`, `features/assistant/**` (phiên 2);
- `features/{site,product,checkout,commerce,account,search,chat}/**` (phiên 4);
- `tests/**`, `services/**`, `proto/**`, `docs/**` ngoài `docs/research/kenh-nguoi-ban/`, toàn bộ `(admin)` và `features/admin/**` (phiên 6).

Cần đổi file không thuộc mình thì ghi file:dòng và lý do vào báo cáo, không tự sửa.

`components/ui/**` và `styles/ui.css` không nằm trong phần của swarm nào. Không thêm component vào `components/ui`. Mọi thứ cần đều đã có: `command`, `popover`, `alert-dialog`, `checkbox`, `tabs`, `sheet`, `select`, `radio-group`, `textarea`.

`AppShell` (B) và `IndexTable` (C) dùng chung với admin. Mọi thay đổi ở hai file này phải là **prop tuỳ chọn**: admin không truyền prop thì hiển thị và hành vi giữ nguyên như cũ.

## 3. URL dùng chung giữa các swarm

Các swarm chạy song song, nên phải giữ đúng dạng URL dưới đây:
- `/seller/orders?status=<giá trị>`. Các giá trị hiện có vẫn dùng được: `CONFIRMED`, `PREPARING`, `SHIPPING`, `DONE`/`DELIVERED`/`COMPLETED`, `cho_xac_nhan`, `dang_chuan_bi`, `dang_giao`, `tra_huy`, `OTHER`, `CANCELLED`. Swarm A thêm `PENDING_PAYMENT` và `RETURNS`. `OTHER` và `tra_huy` chuyển sang tab "Đã hủy".
- `/seller/orders?q=<chuỗi>`: A đọc giá trị này, đưa vào ô tìm và lọc ngay khi mở trang (gửi lên dưới dạng `keyword` của API).
- `/seller/products?q=<chuỗi>`: C làm tương tự. Ngoài ra `?filter=low_stock` vẫn dùng như cũ.
- `/seller/returns`: giữ nguyên.
- `/seller/engagement?tab=reviews|notifications`: B làm.
- B (Tổng quan, ⌘K) dùng các URL trên, không tự đặt dạng khác.

## 4. Lệnh kiểm (chạy trong `web/`, dán phần cuối output vào báo cáo)

```bash
npm run lint && npm run format:check && npm run test:unit && npm run check:data
NEXT_DIST_DIR=.next-knb-<a|b|c|d> npm run build
```

- Không tự hoàn nguyên `web/tsconfig.json`. Manager hoàn nguyên một lần trước khi commit.
- 4 swarm dùng chung một cây `web/`. Lỗi lint, format hay kiểu ở file **không thuộc** phần mình thì ghi file:dòng vào báo cáo, không sửa. File của mình thì phải sạch.
- Không chạy `make up|seed|e2e|e2e-web|test-db`, không đụng Docker, không commit. Manager chạy gate và đi trình duyệt thật.
- Logic không tầm thường phải có unit test `.test.mjs` (`node:test`), theo mẫu các test hiện có trong `features/seller/`. Lỗi đã sửa phải có test tái hiện, nếu viết được ở mức hàm.

## 5. Báo cáo

Mỗi swarm ghi `.agents/briefs/sau-trinh-bay-1212/kenh-nguoi-ban/report-<a|b|c|d>.md` gồm:
- việc đã làm theo từng mục của brief;
- file đã sửa;
- test mới (tên test, nó tái hiện lỗi nào);
- output lệnh kiểm;
- việc chưa làm hoặc chỗ lệch hợp đồng, kèm lý do;
- chữ mới chưa có trong glossary, để chuyển phiên 5.

Thấy hợp đồng sai thì ghi vào báo cáo và làm phần còn lại.
