# Vòng chỉnh sau buổi trình bày 12/12/2026: quy ước chung cho mọi phiên

Sau buổi trình bày tiến độ ngày 12/12, chủ dự án thấy còn nhiều chỗ phải sửa: UI/UX chưa chuẩn, câu chữ chưa tốt, cấu hình trợ lý AI còn sơ sài, và trình sửa giao diện website của từng cửa hàng khó dùng. Mỗi phần chạy trong một phiên Claude Code riêng (prompt ở `PROMPTS.md`). Phiên nào cũng phải tìm hiểu kỹ cách các nền tảng khác làm trước khi sửa.

NexusMart lấy ý tưởng từ Shopify, nên **Shopify là chuẩn tham chiếu chính**. Tham chiếu phụ: Shopee (thói quen của người mua và người bán Việt), Haravan và Sapo (nền tảng Việt theo mô hình Shopify). Thêm nền tảng khác khi phần đó cần (Wix/Squarespace cho trình sửa trang, Intercom Fin/Gorgias/Tidio cho trợ lý AI).

Đọc trước: `CLAUDE.md`, `AGENTS.md`, `web/CLAUDE.md`, hợp đồng UI đang áp dụng `.agents/briefs/ui-unify/contract.md`, thuật ngữ `.agents/briefs/thuat-ngu-chuan/glossary.md`. Nghiên cứu cũ còn dùng được: `docs/research/sites/` (mô hình site riêng kiểu Shopify), `.taste-skill/research/` (Coolmate). Đọc `.taste-skill/SUPERSEDED.md` trước khi dùng thứ gì trong `.taste-skill/`.

## Năm bước của mỗi phiên

1. **Hiện trạng.** Tự đi các luồng của phần mình trên stack audit (`http://nexusmart.localhost:43000`, tài khoản mẫu ở `docs/DEMO.md`) bằng Playwright ở 1440 px và 390 px. Ghi `docs/research/<khu>/hien-trang.md`: từng route, việc người dùng cần làm, số bước và số click, chỗ vướng, chữ khó hiểu, lỗi console và lỗi mạng. Lưu ảnh vào `.runs/<khu>/shots/`. Ghi luôn commit mà stack đang chạy. Nên làm bước này sớm, trước khi phiên khác nạp nhánh mới lên stack.
2. **Nghiên cứu qua agy.** Không tạo subagent Claude. Mỗi nền tảng chạy một tiến trình agy riêng, chạy song song:
   ```bash
   ./scripts/agy.sh --agent ux-researcher --output-format json -p "Nền tảng: Shopify. Khu: <khu>. Câu hỏi: <...>"
   ```
   Lưu từng báo cáo vào `docs/research/<khu>/<nen-tang>.md`. Manager tự mở thêm các trang công khai quan trọng nhất bằng Playwright hoặc WebSearch (demo theme, help center) để kiểm chéo những điểm sẽ dùng làm căn cứ. Agent `web-fetch` cũng là subagent Claude nên không được dùng.
   - Màn hình phải đăng nhập (Shopify admin, theme editor của Shopify, Shopee Kênh Người Bán) chỉ được xem khi chủ dự án đã đăng nhập sẵn trong Chrome và nói rõ là được dùng. Khi đó dùng Claude in Chrome, chỉ xem: không lưu, không đổi, không tạo gì.
   - Nếu không được xem, dựa vào tài liệu công khai và ghi rõ "chưa thấy tận mắt". Không bịa giao diện.
3. **Bảng khoảng cách** `docs/research/<khu>/de-xuat.md`. Mỗi hạng mục một dòng: Shopify làm thế nào · Shopee/nền tảng khác làm thế nào · NexusMart hiện tại (file:dòng, ảnh) · đề xuất · công sức S/M/L · tiêu chí nghiệm thu đo được (ví dụ: "đổi ảnh banner trang chủ ≤ 3 click", "xem trước trên di động 1 click"). Xếp ưu tiên P0/P1/P2. Ghi rõ những gì không làm và lý do (ngoài phạm vi đặc tả, hoặc không hợp với người bán nhỏ ở Việt Nam). Cuối file có mục **"Đề xuất cho phần dùng chung"** cho các file mà phiên mình không sở hữu.
4. **DỪNG, chờ chủ dự án duyệt.** Gửi bản tóm tắt dài tối đa một trang: 5–10 thay đổi đáng làm nhất, ảnh hiện trạng, các câu hỏi cần chủ dự án quyết. Chưa được duyệt thì không giao agy viết code.
5. **Thực hiện.** Viết brief vào `.agents/briefs/sau-trinh-bay-1212/<khu>/` (xem brief cũ làm mẫu). Nếu phần việc tách được thì chạy nhiều swarm theo mục "Chạy nhiều swarm song song" trong `CLAUDE.md`. Sau đó review bằng các skill QA, chạy gate, nghiệm thu trên trình duyệt thật ở 390 px và 1440 px, so với ảnh ở bước 1, và báo cáo trước/sau, kể cả phần chưa đạt.

## Worktree, nhánh, stack

- Ngay từ bước 1, mỗi phiên làm trong worktree riêng: `git worktree add ../nexusmart-<khu> -b feat/r2-<khu> main`, rồi `cd` vào đó. agy cũng chạy trong worktree này. Báo cáo nghiên cứu commit lên nhánh của phiên. Trước bước 5 thì chạy `npm ci` trong `web/`.
- Commit `wip(r2-<khu>):` định kỳ và push lên nhánh của mình. Không merge vào `main` và không deploy prod khi chưa hỏi chủ dự án. Không đụng dữ liệu demo trên prod.
- Worktree không có các file bị gitignore (`.env`, `.runs/`, `tools/seed/.cache/`). Vì vậy **không chạy `make up|seed|e2e|e2e-web|test-db` trong worktree**. Muốn nạp nhánh lên stack audit thì chạy theo commit: `/Users/Apple/Document/nexusmart/.runs/dem-0812/snap-gate.sh <commit> <tag> [up testdb e2e e2eweb]`. Script này dùng `git archive` từ repo chính (worktree dùng chung kho object, nên đọc được commit của nhánh) và chép `.env` cùng ảnh seed sang. Lint, unit test và build thì chạy trong worktree như bình thường.
- Stack audit là tài nguyên dùng chung. Trước khi chạy snap-gate hoặc seed, phải giữ khoá: `mkdir ~/.nexusmart-audit.lock && echo <khu> > ~/.nexusmart-audit.lock/owner`. Nếu `mkdir` báo lỗi thì phiên khác đang dùng stack, phải chờ. Nếu thấy phiên giữ khoá đã dừng hẳn thì hỏi chủ dự án, không chờ mãi và không tự xoá khoá. Xong việc thì `rm -r ~/.nexusmart-audit.lock`.
- Nếu Playwright báo profile trình duyệt đang bị dùng thì đợi phiên khác chạy xong bước 1 rồi chạy tiếp.

## Sở hữu file ở bước 5

Bước 1–4 chỉ ghi vào `docs/research/<khu>/` và `.runs/<khu>/`, nên các phiên chạy song song được. Từ bước 5, mỗi phiên chỉ sửa file thuộc phần của mình:

| Phiên | Khu | Được sửa |
|---|---|---|
| 1 | `trinh-sua-website` | `web/src/app/(seller)/seller/site/**`, `web/src/features/seller/site/**`, `web/src/lib/site/**`, `web/src/features/site/{SiteRenderer,SiteContentBlocks,SiteChrome}.tsx`, `web/src/app/api/seller/site/**`, phần site trong `proto/nexusmart/user` và `services/user` |
| 2 | `tro-ly-ai` | `services/assistant/**`, `proto/nexusmart/assistant/**`, `evals/assistant/**`, `web/src/features/assistant/**`, `web/src/features/site/SiteSupportDock.tsx`, `web/src/app/api/{assistant,seller/assistant,admin/assistant}/**`, `web/src/features/seller/sellerSuggestReplyHelpers*`, `web/src/features/admin/{AdminAssistantQualityPanel,AdminPoliciesClient,adminAssistantHelpers*}`, trang AI mới của người bán. Được phép sửa thêm đúng khối "Gợi ý trả lời AI" trong `SellerProfileClient.tsx` và một mục menu trong `web/src/features/seller/shell/` |
| 3 | `kenh-nguoi-ban` | `web/src/app/(seller)/**` và `web/src/features/seller/**` (trừ phần của phiên 1 và 2), `web/src/app/api/seller/**` (trừ `site`, `assistant`), **chủ sở hữu duy nhất** của `web/src/components/{app,ui}/**` và `web/src/styles/ui.css` |
| 4 | `website-cua-hang` | `web/src/app/(site)/**`, `web/src/features/{site,product,checkout,commerce,account,search,chat}/**` (trừ các file của phiên 1 và 2), các BFF route của người mua |
| 5 | `cau-chu` | **chủ sở hữu duy nhất** của `glossary.md`, `web/src/app/(shop)/**`, `web/src/features/platform/**`, mẫu email/thông báo ở `services/notification`; câu báo lỗi backend trả cho người dùng ở các service mà phiên 1 và 2 không đụng |
| 6 (tuỳ chọn) | `quan-tri` | `web/src/app/(admin)/**`, `web/src/features/admin/**` (trừ phần của phiên 2), `web/src/app/api/admin/**` (trừ `assistant`) |

- Cần đổi file thuộc phiên khác: ghi vào mục "Đề xuất cho phần dùng chung" trong `de-xuat.md` của mình, rồi báo chủ dự án để chuyển cho phiên kia. Không tự sửa.
- `services/gateway` và `docs/contracts.md`: mỗi phiên chỉ sửa file proxy/router của miền mình và mục của miền mình. Nếu xung đột ở file đăng ký route thì gộp tay khi merge.
- Phiên 1 và phiên 4 cùng dùng phần render section của website cửa hàng. Phiên 4 chỉ sửa các trang (trang sản phẩm, danh mục, giỏ hàng, thanh toán, tài khoản, tìm kiếm). Nếu cần đổi file phiên 1 đang giữ thì đợi phiên 1 merge xong.

## Câu chữ

- Mỗi phiên sửa chữ trong file mình sở hữu, theo `glossary.md` và hướng dẫn giọng văn `docs/research/cau-chu/giong-van.md` do phiên 5 viết (chưa có thì chỉ theo `glossary.md`). Khi review, chạy skill `dslop` nếu máy có. Máy này hiện chưa cài nó, cũng chưa cài `design-taste-frontend` và các skill OWASP ghi trong `CLAUDE.md`. Thiếu skill nào thì rà tay theo `giong-van.md`, còn bảo mật thì dùng `security-review` và `security-audit`.

## Hợp đồng UI

Mặc định giữ `.agents/briefs/ui-unify/contract.md`. Nếu nghiên cứu cho thấy phải nới hợp đồng thì mới làm tốt được (ví dụ cần bảng màu kiểu color schemes của Shopify cho trình sửa website), đưa thành câu hỏi cho chủ dự án ở bước 4. Không tự nới.
- Cần thuật ngữ mới thì ghi đề xuất vào `de-xuat.md`. Chỉ phiên 5 chốt thuật ngữ vào `glossary.md`.

## Nguồn tham chiếu gợi ý

- Shopify: `help.shopify.com` (kiểm tra bản tiếng Việt `help.shopify.com/vi`), `shopify.dev` (theme architecture, Online Store 2.0, Polaris), `shopify.com/editions` (tính năng mới: theme Horizon, khối AI, Sidekick), `themes.shopify.com` (demo Dawn, Horizon và các theme miễn phí), kênh YouTube Shopify Help Center.
- Shopee: `banhang.shopee.vn/edu` (Kênh Người Bán: trang trí shop, chat và trả lời tự động, sản phẩm, đơn hàng), `shopee.vn` (luồng người mua), `help.shopee.vn`.
- Việt Nam: `help.sapo.vn`, `support.haravan.com` hoặc trang hướng dẫn của Haravan, trang tính năng chatbot AI của Sapo và Haravan nếu có.
- UX chung: Baymard Institute (trang sản phẩm, giỏ hàng, thanh toán, di động), Nielsen Norman Group.
