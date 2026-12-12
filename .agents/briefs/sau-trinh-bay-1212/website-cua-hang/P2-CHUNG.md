# Phiên 4, bước 5, đợt 2: lỗi P2 của luồng người mua (luật chung cho 3 swarm)

Chủ dự án duyệt ngày 13/12. Căn cứ: `docs/research/website-cua-hang/de-xuat.md` (mục 1, L6–L10, L12) và `hien-trang.md` (mục 7).

**Luật giống hệt `CHUNG.md` cùng thư mục, trừ các điểm dưới đây.** Đọc `CHUNG.md` trước.

- Nhánh: `feat/r2-website-cua-hang-p2`, cùng worktree `/Users/Apple/Document/nexusmart-website-cua-hang`. Nhánh này nối tiếp các bản sửa P1 (`pdpPurchaseIntent.ts`, `checkoutCartDrift.ts`, `returnRequestSummary.ts`...). Không sửa lại phần P1 trừ khi brief của swarm cho phép.
- Ba swarm D, E, F chạy cùng lúc. Mỗi swarm chỉ sửa file trong brief của mình.
- Ngoài danh sách cấm ở `CHUNG.md`, cấm thêm:
  - `web/src/features/account/orderMeta.ts` (phiên 5 còn việc ở đó; chỉ đọc và import);
  - `web/src/features/site/SiteSupportDock.tsx` (phiên 2);
  - `web/src/lib/server/**`, `web/src/app/api/**` (phiên 6 đang sửa các route lỗi).
- Test tái hiện:
  - lỗi có logic (L7, L9, L10, L12): hàm thuần + `*.test.mjs`, fail trên code cũ và pass trên code mới;
  - lỗi chỉ là bỏ hoặc thêm phần hiển thị (L6 phần phiếu chiều đi, L8): manager kiểm bằng trình duyệt thật, swarm không cần viết test giả. Ghi rõ trong báo cáo cách kiểm.
- `npm run test:unit`: test thời gian ReDoS ở `src/lib/assistant.test.mjs` có thể fail khi máy tải cao. Nếu chỉ fail ở đó thì ghi lại, không sửa.
