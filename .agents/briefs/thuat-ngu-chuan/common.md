# Đợt "thuật ngữ chuẩn" — luật chung cho mọi swarm

Bối cảnh: chủ dự án thấy chữ trên NexusMart "nôm na, thiếu chuyên nghiệp" và URL toàn slug tiếng Việt. Đã chốt: chữ dùng **tiếng Việt
chuẩn ngành TMĐT**, URL dùng **slug tiếng Anh chuẩn Shopify/Haravan**. Nguồn sự thật: `.agents/briefs/thuat-ngu-chuan/glossary.md`.
Đọc toàn bộ glossary trước khi sửa.

## Bắt buộc
- Đọc `AGENTS.md`; làm trong `web/` thì đọc `web/CLAUDE.md` + skill `design-system`; làm trong `services/payment/` thì đọc
  `services/payment/CLAUDE.md`. Riêng câu "100% tiếng Việt tự nhiên" trong `web/CLAUDE.md`: nay hiểu là "tiếng Việt chuẩn ngành theo glossary".
- CHỈ sửa file trong danh sách "Được sửa" của brief bạn. File ngoài danh sách cần đổi thì KHÔNG sửa, ghi vào báo cáo cuối (file:dòng, lý do,
  đề xuất). Có swarm khác sửa song song cùng working tree.
- Không commit, không `git stash`, không `git checkout -- <file>`/`git restore` file người khác, không xóa file ngoài phạm vi. `git mv` thư mục
  route trong phạm vi của bạn thì được.
- KHÔNG chạy: `make up`, `make down`, `make seed`, `make e2e`, `make e2e-web`, `docker compose ...`, `node tests/ui-flows/*`. Không đụng
  `~/nexusmart-prod` (production chạy trên máy này).
- Được chạy: lint/test theo module mình sửa (`cd services/<x> && go test -race ./...`, `cd services/payment && cargo test`,
  `cd web && npm run lint && npm run format:check && npm run test:unit && npm run check:data`, `cd web && npx tsc --noEmit -p .`).
  Không chạy `npm run build` (QA build sau). Máy ít RAM: không chạy song song nhiều lệnh nặng.
- Không đổi giá trị cấu hình/env mặc định (vd tên tài khoản `... SANDBOX`), chỉ đổi chữ hiển thị cố định trong code.
- Chữ mới dài hơn không vừa chỗ (nhãn in, nút, cột hẹp): chọn từ chuẩn ngắn hơn, KHÔNG giảm cỡ chữ/đổi bố cục.
- Đổi chữ ≠ đổi logic. Không sửa hành vi, không refactor, không đổi tên identifier. Diff phải là chữ hiển thị, path URL và test tương ứng.
- Test đang khẳng định chữ cũ/URL cũ mà nằm trong phạm vi của bạn: sửa test theo chữ/URL mới (không xóa assertion). Test ngoài phạm vi bị vỡ
  vì thay đổi của bạn: ghi vào báo cáo (file, assertion, chữ mới).
- Ghi nhật ký đổi chữ vào `.runs/thuat-ngu/changes-<tên-swarm>.tsv` (mỗi dòng: `file<TAB>chữ cũ<TAB>chữ mới`), để swarm QA sửa test e2e/ui-flows.
- Báo cáo cuối: file đã sửa (đếm), lệnh kiểm đã chạy + dòng tổng kết thật, "Thuật ngữ tự chọn" (khái niệm chưa có trong glossary), việc chưa xong,
  test ngoài phạm vi bị ảnh hưởng.

## Quota (28/11)
Model phụ Flash của agy đã hết quota. KHÔNG gọi subagent/agent con, KHÔNG /swarm, KHÔNG chạy lệnh nền hoặc chờ lệnh dài: làm tuần tự trong hội
thoại chính, mỗi lệnh shell < 60 giây (test từng file/từng package). Gate nặng (make lint/test/test-db/e2e) do manager chạy.
