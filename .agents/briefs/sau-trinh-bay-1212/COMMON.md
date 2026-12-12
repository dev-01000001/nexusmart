# Vòng chỉnh sau buổi trình bày 12/12/2026: quy ước chung cho mọi phiên

Sau buổi trình bày tiến độ ngày 12/12, chủ dự án thấy còn nhiều chỗ phải sửa: UI/UX chưa chuẩn, câu chữ chưa tốt, cấu hình trợ lý AI còn sơ sài, và trình sửa giao diện website của từng cửa hàng khó dùng. Có 6 phần, mỗi phần chạy trong một phiên Claude Code riêng (prompt ở `PROMPTS.md`). Phiên 1–5 phải tìm hiểu kỹ cách các nền tảng khác làm trước khi sửa. Phiên 6 rà toàn bộ hệ thống và đóng gói.

NexusMart lấy ý tưởng từ Shopify, nên **Shopify là chuẩn tham chiếu chính**. Tham chiếu phụ: Shopee (thói quen của người mua và người bán Việt), Haravan và Sapo (nền tảng Việt theo mô hình Shopify). Thêm nền tảng khác khi phần đó cần (Wix/Squarespace cho trình sửa trang, Intercom Fin/Gorgias/Tidio cho trợ lý AI).

Đọc trước: `CLAUDE.md`, `AGENTS.md`, `web/CLAUDE.md`, hợp đồng UI đang áp dụng `.agents/briefs/ui-unify/contract.md`, thuật ngữ `.agents/briefs/thuat-ngu-chuan/glossary.md`. Nghiên cứu cũ còn dùng được: `docs/research/sites/` (mô hình site riêng kiểu Shopify), `.taste-skill/research/` (Coolmate). Đọc `.taste-skill/SUPERSEDED.md` trước khi dùng thứ gì trong `.taste-skill/`.

## Yêu cầu của giảng viên (áp dụng cho mọi phiên)

Giảng viên yêu cầu **đóng gói sản phẩm sớm**: đi kỹ từng luồng, không để lỗi, các service phối hợp với nhau tốt, đúng kiến trúc, đạt chuẩn bảo mật. Vì vậy:

- **Sửa lỗi trước, cải tiến sau.** Ở bước 1, đi trọn mọi luồng chạm tới phần mình, từ đầu đến cuối. Kiểm cả những gì xảy ra ở service khác: trạng thái đơn, bút toán ở `payment`, vận đơn, event outbox đã phát và đã được tiêu thụ, `NEXUSMART_DLQ` trống, thông báo gửi đúng. Mọi lỗi ghi vào mục "Lỗi" của `hien-trang.md`. Ở bước 3, lỗi được xếp P0 và đứng trước mọi cải tiến. Lỗi nằm ngoài phần mình thì chuyển cho phiên 6.
- **Sửa ít mà chắc.** Mỗi đề xuất ghi rủi ro hồi quy. Không thêm tính năng lớn khi chưa được duyệt. Không bỏ tính năng đang có khi chưa hỏi.
- **Nghiệm thu đủ cả năm việc:**
  1. Gate đầy đủ qua snap-gate: `make lint`, `make test`, `make test-db`, `make e2e`, `make e2e-web`.
  2. Đi trên trình duyệt thật ở 390 px và 1440 px.
  3. Chạy `security-review` cho phần đã sửa.
  4. Đối chiếu kiến trúc: không đọc DB của service khác; RPC nội bộ có trong `internalRPCs`/`SERVICE_METHOD_ALLOWLIST`; event đi qua outbox; consumer idempotent; tiền là `int64`; `docs/contracts.md` khớp code.
  5. Lỗi đã sửa thì có test tái hiện.
- **Merge:** muốn merge vào `main` thì nhánh phải xanh gate và chủ dự án đồng ý. Sau mỗi lần merge, phiên 6 chạy lại gate trên `main`. Khi phiên 6 chốt bản phát hành thì chỉ nhận sửa lỗi, không nhận thay đổi giao diện mới.

## Điều phối (từ 13/12/2026 01:05; tàu từ 01:50)

Chủ dự án giao phiên Claude Code tên **"UI/UX trang bán hàng"** điều phối cả 6 phiên và duyệt thay mình, không cần hỏi lại chủ dự án. Mọi chỗ trong tài liệu này ghi "chờ chủ dự án duyệt" hay "hỏi chủ dự án" nay đều hiểu là gửi `SendMessage` tới phiên đó.

- **Tự quyết, không cần hỏi:** việc nằm trong kế hoạch đã duyệt ở bước 4, chia swarm, thứ tự sửa lỗi trong phần của mình, nhường khoá stack.
- **Phải hỏi phiên điều phối:**
  - mở rộng phạm vi ngoài `de-xuat.md` đã duyệt, hoặc nới hợp đồng UI;
  - tranh chấp file với phiên khác;
  - đổi `.env` hoặc dữ liệu prod;
  - mọi việc khó đảo ngược;
  - **push `main`**.
- **Push `main` là deploy prod.** Từ 13/12/2026 01:50, các phiên 1–5 không tự gate để xin push nữa mà lên **"tàu"** do phiên điều phối lái. Phiên 6 (`on-dinh-dong-goi`) đi riêng một deploy trước, vì nó là nền của mọi phiên (bản sửa chat, tổng kết test-db) và mang thay đổi backend rủi ro nhất.

### Tàu (gom nhiều phiên vào một lần gate, một lần deploy)

- **Ref tàu:** `release/r2-t1` trên origin, bắt đầu từ `3753a56f` (ứng viên của phiên 6). Ref này không bao giờ tự deploy; chỉ `main` deploy.
- **Khoá stack:** khi phiên 6 nhả `~/.nexusmart-audit.lock`, **chỉ phiên điều phối được lấy khoá**. Không phiên nào khác tự chạy `snap-gate.sh`, kể cả gate thử.
- **Thứ tự nhập tàu:** 5 → 4 → 3 → 1 → 2. Phiên sẵn sàng và ít rủi ro đi trước; phiên 2 (migration `000006`, proto) đi cuối.
- **Cách nhập tàu, từng phiên một, khi phiên điều phối gọi tên:**
  1. Trong worktree của mình: `git fetch origin && git merge origin/release/r2-t1` vào nhánh của mình. Xung đột trong code sản phẩm thì giao agy giải; phiên điều phối không giải xung đột hộ.
  2. Chạy lint, unit và build cho phần mình chạm: `go vet`/`go test` của service đã sửa; với `web/` là `npm run lint`, `npm run test:unit`, và `npm run build` với `NEXT_DIST_DIR` riêng (hoàn nguyên `web/tsconfig.json` trước khi commit).
  3. Push nhánh, rồi gửi phiên điều phối: sha (phải chứa `origin/release/r2-t1` hiện tại), kết quả bước 2, migration hay biến `.env` prod mới nếu có.
  4. Phiên điều phối fast-forward `release/r2-t1` tới sha đó rồi gọi phiên kế tiếp.
- **Hạn chót:** phiên chưa nhập tàu khi phiên 6 nhả khoá thì đi tàu 2. Tàu không chờ ai.
- **Gate:** phiên điều phối chạy một lần trên đầu tàu: `snap-gate.sh` đủ `up testdb e2e e2eweb` (testdb phải bằng 0, không chấp nhận "đỏ chỉ ở chat"), cùng `make lint`, `make test` và lint/unit/build của `web/`.
- **Đi trình duyệt:** sau bước `up`, stack audit chạy đúng bản tàu. Phiên điều phối chia lượt; mỗi phiên tự đi luồng của mình ở 390 px và 1440 px trong lượt được giao, một phiên một lúc, rồi báo lại kết quả.
- **Khi gate đỏ:** test hỏng chỉ ra phiên chủ. Phiên đó sửa trên nhánh của mình rồi nhập tàu lại, sau đó phiên điều phối chạy lại gate đầy đủ; chạy lại vài test thì không đủ để deploy. Sửa quá khoảng 45 phút thì phiên đó bị đưa xuống tàu 2 (đặt lại tàu về sha trước khi phiên đó nhập) và gate lại.
- **Push:** chỉ phiên điều phối push tàu lên `main`, và chỉ sau khi deploy của phiên 6 đã healthy. Sau deploy, phiên điều phối đi thử prod ở chế độ chỉ xem: một trang cửa hàng, các trang danh sách của Kênh Người Bán, mở khung trợ lý AI (không chat).
- **Phiên muốn hỏi chủ dự án:** hỏi trước khi nhập tàu, không chờ tới lúc push. Không chặn tàu vì việc này.

## Năm bước của mỗi phiên

1. **Hiện trạng.** Tự đi các luồng của phần mình trên stack audit (`http://nexusmart.localhost:43000`, tài khoản mẫu ở `docs/DEMO.md`) bằng Playwright ở 1440 px và 390 px. Ghi `docs/research/<khu>/hien-trang.md`: từng route, việc người dùng cần làm, số bước và số click, chỗ vướng, chữ khó hiểu, lỗi console và lỗi mạng, và mục "Lỗi" (cách tái hiện, kết quả mong đợi, kết quả thực tế, file:dòng nghi ngờ, mức độ). Lưu ảnh vào `.runs/<khu>/shots/`. Ghi luôn commit mà stack đang chạy. Nên làm bước này sớm, trước khi phiên khác nạp nhánh mới lên stack.
2. **Nghiên cứu qua agy.** Không tạo subagent Claude. Agent `web-fetch` cũng là subagent Claude nên không được dùng. Mỗi nền tảng chạy một tiến trình agy riêng, chạy song song:

   ```bash
   ./scripts/agy.sh --agent ux-researcher --output-format json -p "Nền tảng: Shopify. Khu: <khu>. Câu hỏi: <...>"
   ```

   Lưu từng báo cáo vào `docs/research/<khu>/<nen-tang>.md`. Manager tự mở thêm các trang quan trọng nhất (bằng Playwright, WebSearch hoặc Chrome, xem mục dưới) để kiểm chéo những điểm sẽ dùng làm căn cứ. Không bịa giao diện: chưa thấy tận mắt thì ghi rõ là chưa thấy.
3. **Bảng khoảng cách** `docs/research/<khu>/de-xuat.md`.
   - Phần đầu là bảng lỗi (P0).
   - Sau đó mỗi hạng mục cải tiến một dòng: Shopify làm thế nào · Shopee/nền tảng khác làm thế nào · NexusMart hiện tại (file:dòng, ảnh) · đề xuất · công sức S/M/L · rủi ro hồi quy · tiêu chí nghiệm thu đo được (ví dụ: "đổi ảnh banner trang chủ ≤ 3 click", "xem trước trên di động 1 click").
   - Xếp ưu tiên P0/P1/P2. Ghi rõ những gì không làm và lý do (ngoài phạm vi đặc tả, hoặc không hợp với người bán nhỏ ở Việt Nam).
   - Cuối file có mục **"Đề xuất cho phần dùng chung"**, dành cho các file mà phiên mình không sở hữu.
4. **DỪNG, chờ chủ dự án duyệt.** Gửi bản tóm tắt dài tối đa một trang: các lỗi tìm thấy, 5–10 thay đổi đáng làm nhất, ảnh hiện trạng, các câu hỏi cần chủ dự án quyết. Chưa được duyệt thì không giao agy viết code.
5. **Thực hiện.** Viết brief vào `.agents/briefs/sau-trinh-bay-1212/<khu>/` (xem brief cũ làm mẫu). Nếu phần việc tách được thì chạy nhiều swarm theo mục "Chạy nhiều swarm song song" trong `CLAUDE.md`. Review bằng các skill QA, rồi nghiệm thu theo mục "Yêu cầu của giảng viên". Báo cáo trước/sau, kể cả phần chưa đạt.

## Tài khoản NexusMart (phiên tự đăng nhập, không hỏi lại)

- **Stack audit** (`http://nexusmart.localhost:43000`): mọi thao tác làm đổi dữ liệu (đặt đơn, sửa website, duyệt, hoàn tiền) đều làm ở đây.
  - Admin: `admin@nexusmart.local` / `AdminDevPassword123!`.
  - Người mua: `buyer@nexusmart.local` / `BuyerDemo123!`.
  - 14 người bán: `<shop>@shop-mau.nexusmart.invalid` / `SellerDemo123!`.

  Nguồn: `docs/DEMO.md` và `tools/seed/README.md`. Nếu đăng nhập không được thì chạy seed theo luật khoá stack.
- **Prod** (`https://nexusmartai.store`): chỉ dùng để xem bản giảng viên đã thấy, **chỉ được xem**. Không đặt đơn, không gửi chat, không sửa hay xuất bản website, không bấm duyệt hay từ chối gì. Không đụng 5 đơn COD demo và hội thoại của `tra-ca-phe-cao-nguyen`.
  - Mật khẩu nằm ngoài repo:
    - `~/nexusmart-prod/demo-accounts/admin.json`
    - `~/nexusmart-prod/demo-buyer.json`
    - `~/nexusmart-prod/demo-accounts/demo-accounts.json` (14 người bán, JSON `{ email: mật khẩu }`)
  - Đọc mật khẩu từ các file đó lúc cần dùng. Không chép mật khẩu vào file trong repo, vào commit, vào log, vào brief gửi agy hay vào ảnh chụp.

## Xem các trang phải đăng nhập (Chrome)

Chủ dự án đã đồng ý (12/12) đăng nhập sẵn trong Chrome một **store dùng thử Shopify** và **tài khoản Shopee Kênh Người Bán**. Manager xem các trang này bằng Claude in Chrome, theo các luật sau:

- Đọc skill `anthropic-skills:chrome-browser` trước khi dùng.
- Mỗi phiên tự mở tab mới, không dùng tab của phiên khác.
- Nếu Chrome chưa đăng nhập Shopify hoặc Shopee thì dùng nguồn công khai và làm tiếp, không đứng chờ. Không tự tạo tài khoản và không đoán mật khẩu.
- **Store dùng thử Shopify:** được bấm thử để xem cách hoạt động, ví dụ mở thư viện section, đổi cài đặt trong theme editor, mở các trang cài đặt. Không bấm Lưu hay Xuất bản. Không cài app, không nhập thông tin thanh toán, không mua gói. Muốn đổi ngôn ngữ tài khoản sang tiếng Việt thì hỏi trước.
- **Shopee Kênh Người Bán:** đây là tài khoản thật, **chỉ được xem**. Không bấm bất cứ thứ gì làm đổi dữ liệu, không gửi tin nhắn, không sửa sản phẩm hay đơn.
- agy không dùng được Chrome. Phần cần đăng nhập thì manager tự xem rồi ghi vào `docs/research/<khu>/<nen-tang>-tan-mat.md`, kèm ảnh chụp trong `.runs/<khu>/shots/`.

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
| 5 | `cau-chu` | **chủ sở hữu duy nhất** của `glossary.md`, `web/src/app/(shop)/**`, `web/src/features/platform/**`, mẫu email/thông báo ở `services/notification`, câu báo lỗi backend trả cho người dùng ở các service mà phiên 1 và 2 không đụng |
| 6 | `on-dinh-dong-goi` | `tests/**`, `tools/**`, `deploy/**`, `infra/**`, `docker-compose*.yml`, `Makefile`, `.github/**`, `pkg/common/**`, `docs/**` (trừ `docs/research/` của phiên khác), backend `order`, `payment`, `shipping`, `product`, `cart`, `promotion`, `search`, `chat`, `aiops`, `notification` (trừ mẫu thư của phiên 5), phần không phải site của `user`, `gateway` (trừ handler của phiên 1 và 2), cùng giao diện quản trị `web/src/app/(admin)/**`, `web/src/features/admin/**`, `web/src/app/api/admin/**` (trừ phần của phiên 2) |

- Cần đổi file thuộc phiên khác: ghi vào mục "Đề xuất cho phần dùng chung" trong `de-xuat.md` của mình, rồi báo chủ dự án để chuyển cho phiên kia. Không tự sửa.
- `services/gateway` và `docs/contracts.md`: mỗi phiên chỉ sửa file proxy/router của miền mình và mục của miền mình. Nếu xung đột ở file đăng ký route thì gộp tay khi merge.
- Phiên 1 và phiên 4 cùng dùng phần render section của website cửa hàng. Phiên 4 chỉ sửa các trang (trang sản phẩm, danh mục, giỏ hàng, thanh toán, tài khoản, tìm kiếm). Nếu cần đổi file phiên 1 đang giữ thì đợi phiên 1 merge xong.

## Câu chữ

- Mỗi phiên sửa chữ trong file mình sở hữu, theo `glossary.md` và hướng dẫn giọng văn `docs/research/cau-chu/giong-van.md` do phiên 5 viết (chưa có thì chỉ theo `glossary.md`).
- Cần thuật ngữ mới thì ghi đề xuất vào `de-xuat.md`. Chỉ phiên 5 chốt thuật ngữ vào `glossary.md`.
- Khi review, chạy skill `dslop` nếu máy có. Máy này hiện chưa cài `dslop`, chưa cài `design-taste-frontend` và các skill OWASP ghi trong `CLAUDE.md`. Thiếu skill nào thì rà tay theo `giong-van.md`. Về bảo mật thì dùng `security-review` và `security-audit`.

## Hợp đồng UI

Mặc định giữ `.agents/briefs/ui-unify/contract.md`. Nếu nghiên cứu cho thấy phải nới hợp đồng mới làm tốt được (ví dụ cần bảng màu kiểu color schemes của Shopify cho trình sửa website), đưa thành câu hỏi cho chủ dự án ở bước 4. Không tự nới.

## Nguồn tham chiếu gợi ý

- Shopify: `help.shopify.com` (kiểm tra bản tiếng Việt `help.shopify.com/vi`), `shopify.dev` (theme architecture, Online Store 2.0, Polaris), `shopify.com/editions` (tính năng mới: theme Horizon, khối AI, Sidekick), `themes.shopify.com` (demo Dawn, Horizon và các theme miễn phí), kênh YouTube Shopify Help Center, và store dùng thử trong Chrome.
- Shopee: `banhang.shopee.vn/edu` (Kênh Người Bán: trang trí shop, chat và trả lời tự động, sản phẩm, đơn hàng), `shopee.vn` (luồng người mua), `help.shopee.vn`, và tài khoản người bán trong Chrome (chỉ xem).
- Việt Nam: `help.sapo.vn`, `support.haravan.com` hoặc trang hướng dẫn của Haravan, trang tính năng chatbot AI của Sapo và Haravan nếu có.
- UX chung: Baymard Institute (trang sản phẩm, giỏ hàng, thanh toán, di động), Nielsen Norman Group.

## Mã nguồn công khai của Shopify (`shopify.github.io`, `github.com/Shopify`)

Đọc trên GitHub bằng `gh api` hoặc trình duyệt. Không chép repo vào NexusMart. Giấy phép khác nhau theo từng repo:

| Repo | Giấy phép | Được làm gì |
|---|---|---|
| `Shopify/dawn`, `Shopify/horizon` | Chỉ công khai mã nguồn; chỉ được dùng để làm theme cho Shopify | **Chỉ đọc để học**: schema của section và block (`sections/*.liquid`, phần `{% schema %}`), các kiểu cài đặt, `config/settings_schema.json` (color schemes, chữ), cách chia template JSON. Không chép code, chữ hay hình. |
| `Shopify/polaris-react-archive` | Đã lưu trữ; giấy phép cấm dùng cho app độc lập trông giống Shopify admin | Không dùng code và icon. Chỉ học mẫu tương tác từ hướng dẫn công khai của Polaris. |
| `Shopify/product-taxonomy` | MIT | Có bản tiếng Việt (`dist/vi`): cây danh mục, thuộc tính, giá trị thuộc tính, **lý do trả hàng**. Dùng được dữ liệu, giữ ghi chú MIT. Hợp với phiên 3 (form sản phẩm, lý do trả hàng) và phiên 5 (thuật ngữ). |
| `Shopify/hydrogen` | MIT | Học logic chọn biến thể, giỏ hàng cập nhật lạc quan (optimistic), SEO cho storefront. Phiên 4 tham khảo. |
| `Shopify/theme-tools` | MIT | Danh sách đầy đủ các kiểu cài đặt mà theme editor hỗ trợ (`image_picker`, `color_scheme`, `collection`...). Phiên 1 tham khảo. |
| `Shopify/toxiproxy` | MIT | Công cụ giả lỗi mạng giữa các service. `tools/chaos` đã dùng `tc netem`. Chỉ đề xuất thêm toxiproxy khi phiên 6 thấy netem không đủ, và phải qua `evaluate-oss` cùng ADR (luật 11 trong `AGENTS.md`). |

Không dùng: `liquid` (NexusMart dùng JSON và React), `draggable` (đã lưu trữ), các thư viện Ruby và React Native.
