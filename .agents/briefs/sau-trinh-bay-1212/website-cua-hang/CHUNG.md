# Phiên 4, bước 5, đợt 1: lỗi P1 của luồng người mua (luật chung cho 3 swarm)

Chủ dự án duyệt ngày 12/12. Căn cứ:
- `docs/research/website-cua-hang/hien-trang.md` (mục 7, "Lỗi");
- `docs/research/website-cua-hang/de-xuat.md` (mục 1).

Đọc `web/CLAUDE.md` và `AGENTS.md` trước khi sửa.

## Nơi làm việc

- Worktree `/Users/Apple/Document/nexusmart-website-cua-hang`, nhánh `feat/r2-website-cua-hang`. `web/node_modules` đã cài sẵn.
- Ba swarm (A, B, C) chạy **cùng lúc trong cùng worktree**. Mỗi swarm chỉ sửa đúng các file ghi trong brief của mình. Cần đổi file ngoài danh sách thì dừng lại và ghi vào báo cáo, không tự sửa.
- File không ai được sửa:
  - `web/src/features/account/AuthForms.tsx` (phiên 5 đang sửa);
  - `web/src/components/{app,ui}/**`, `web/src/styles/ui.css` (phiên 3);
  - `web/src/features/site/{SiteRenderer,SiteContentBlocks,SiteChrome}.tsx`, `web/src/lib/site/**` (phiên 1);
  - `web/src/features/site/siteContext.server.ts`, `web/src/lib/server/sites.ts` (phiên 6 đang sửa);
  - `web/src/lib/server/error-map.ts`;
  - `web/src/features/commerce/checkoutErrors.ts`;
  - mọi thứ ngoài `web/`.

## Ràng buộc

- Sửa ít mà chắc. Sửa tại gốc, không vá ở từng nơi gọi. Không thêm package. Không đổi API backend.
- Tiền là số nguyên VND, giá theo `web/src/features/site/cardPricing.ts`.
- Chữ trên giao diện theo `.agents/briefs/thuat-ngu-chuan/glossary.md`. Bản mới nhất đã duyệt nằm ở nhánh `feat/r2-cau-chu`: chạy `git show feat/r2-cau-chu:.agents/briefs/thuat-ngu-chuan/glossary.md` và `git show feat/r2-cau-chu:docs/research/cau-chu/giong-van.md`. Câu ngắn, xưng "bạn", không dùng tiếng Anh.
- **Mỗi lỗi phải có test tái hiện.** Đưa logic ra một hàm thuần trong file `.ts` (đặt cạnh component, thuộc danh sách file của swarm), test bằng `node:test` trong `*.test.mjs` cùng thư mục. Theo phong cách test có sẵn, ví dụ `web/src/lib/catalog-map.test.mjs`. Test phải fail trên code cũ và pass trên code mới.
- Không commit, không push. Không chạy `make`, docker hay `npm run build`; manager sẽ build một lần cho cả ba swarm.

## Lệnh phải xanh trước khi báo xong (trong `web/`)

- `npx eslint <các file đã sửa>`
- `npx prettier --check <các file đã sửa>`
- `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test <các file test của swarm>`
- `npm run test:unit` (toàn bộ). Nếu fail ở file của swarm khác đang sửa dở thì ghi rõ trong báo cáo.
- `npx tsc --noEmit -p .`

## Báo cáo cuối

- Danh sách file đã sửa.
- Diff tóm tắt.
- Lỗi nào đã sửa, bằng cách nào.
- Kết quả từng lệnh (dán dòng tổng kết).
- Những gì chưa làm và lý do.
- Kịch bản để manager tự kiểm trên trình duyệt ở 390 và 1440 px.
