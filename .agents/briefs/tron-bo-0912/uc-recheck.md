# Brief: rà lại use case chưa ĐỦ trên HEAD sau đêm 08–09/12 (CHỈ ĐỌC) — 09/12/2026

## Mục tiêu
Chủ dự án yêu cầu "làm trọn bộ": đưa MỌI use case mức Cao và Trung bình về ĐỦ. Bảng đầu đêm 08/12 (`.runs/kiem-tra-0812/uc-<nhóm>.tsv`,
chạy trên `387a483e`) liệt kê các UC chưa ĐỦ. Từ đó tới HEAD (`60f94945`, nhánh main) đã có 48 commit (`git log --oneline 387a483e..HEAD`):
vi phạm gian hàng, KYC riêng tư, chat chặn từ khoá cấm, AI10, ảnh người mua, B21 ngày tham gia + điểm đánh giá, search pg_trgm, SHIP01 toàn quốc,
payment ZaloPay hết hạn, ops vòng 3–5, web site vòng 2–6… Nhiệm vụ: với **từng UC trong danh sách được giao**, kiểm lại trên CODE HIỆN TẠI các
chỗ thiếu/nghi lỗi ghi ở bảng 08/12, kết luận trạng thái mới có bằng chứng `file:dòng`, và với chỗ còn thiếu thì viết **việc cần làm cụ thể**
(file/hàm cần sửa, RPC/route/bảng cần thêm) để manager giao coder.

Không được tin các bảng tự khai trong `docs/EVAL_REPORT.md`, `docs/FINAL_REPORT.md`, `web/FEATURE_MATRIX.md`,
`bao-cao-do-an/**`: chỉ dùng làm gợi ý chỗ cần tìm, kết luận phải từ code và test.

## Phạm vi: chỉ đọc
- KHÔNG sửa, tạo, xoá file nào trong repo, trừ đúng 2 file kết quả ở cuối brief.
- KHÔNG chạy make, go build/test, cargo, npm, node, docker, curl, git ghi. Chỉ đọc: rg, sed, cat, ls, codebase-memory,
  `git log`/`git show` (ví dụ `git log --oneline 387a483e..HEAD -- <đường dẫn>` để tìm commit đã khép một chỗ thiếu).
  Không gọi mạng ngoài. Không chạy lệnh nền dài.

## Bối cảnh đã chốt (đừng suy lại)
- Đặc tả: `docs/spec.md` mục "# Use case" (Luồng chính, Luồng ngoại lệ, Hậu điều kiện). Mức Thấp không bắt buộc cài đặt.
  Đặc tả yêu cầu "mỗi use case mức Cao có test tự động".
- Đã BỎ sàn chung (ADR `docs/adr/0010-unify-main-and-phase-0b.md`): host gốc chỉ giới thiệu + danh sách cửa hàng + xác thực
  (`web/src/app/(shop)`); mua hàng trên site riêng từng cửa hàng (`web/src/app/(site)/s/[host]`); người bán `web/src/app/(seller)`;
  quản trị `web/src/app/(admin)`; BFF `web/src/app/api/**` → gateway REST (`services/gateway`). Hợp đồng: `docs/contracts.md`.
  UC nói về "sàn" thì đánh giá theo cái tương đương hiện có và ghi "lệch đặc tả do bỏ sàn chung".
- Thanh toán, vận chuyển, LLM, embedding, Telegram: ghi rõ adapter thật có sẵn hay chỉ mock (đặc tả cho phép mock để demo, nhưng
  ghi lại).
- Test: Go `services/*/**/*_test.go`, `pkg/common`; Rust `services/payment`, `services/aiops`; E2E `tests/e2e/*.go`;
  E2E web BFF `tests/e2e-web/`; `tests/ui-flows/*.mjs`; `tests/playwright`; tải `tests/k6`, `tests/load`; `evals/assistant`.

## Cách đánh giá mỗi UC
1. Đọc dòng UC đó trong bảng 08/12 `.runs/kiem-tra-0812/uc-<nhóm>.tsv` (cột "Còn thiếu" và "Ghi chú") và đọc lại toàn bộ luồng UC trong `docs/spec.md` — đó là danh sách việc cần kiểm.
2. Với từng chỗ thiếu: tìm trong code hiện tại; đã khép thì ghi commit (`git log 387a483e..HEAD`) + `file:dòng`; chưa khép thì giữ lại.
3. Kết luận: ĐỦ / MỘT PHẦN / THIẾU / NGHI LỖI (định nghĩa như bảng 08/12: ĐỦ = mọi bước luồng chính và ngoại lệ nối từ UI tới
   backend; NGHI LỖI = đọc thấy sai rõ, ghi `file:dòng` + kịch bản cụ thể). Không đoán; chỗ không chắc ghi "chưa chắc: <lý do>".
4. Ghi test tự động phủ UC (file:tên test). UC mức Cao không có test thì ghi "KHÔNG CÓ TEST".

## Kết quả (ghi đè nếu đã có)
1. `.runs/tron-bo-0912/uc-<NHÓM>.tsv` — mỗi UC được giao một dòng, phân cách TAB, dòng tiêu đề đúng như sau:
   `UC	Ưu tiên	Tên	Trạng thái 08/12	Trạng thái nay	Đã khép (commit; file:dòng)	Còn thiếu	Việc cần làm (file/hàm/route/bảng)	Cần khoá/tài khoản ngoài?	Test tự động (file:tên test)	Ghi chú`
   Không xuống dòng trong ô; dùng "; " để ngăn ý. Cột "Cần khoá/tài khoản ngoài?": "không" hoặc tên dịch vụ (SMS, Google OAuth, LLM, cổng thanh toán, API hãng vận chuyển…).
2. `.runs/tron-bo-0912/uc-<NHÓM>.md` — tóm tắt ≤ 60 dòng: bảng đếm Trạng thái nay × Ưu tiên; danh sách UC chưa ĐỦ kèm việc cần làm một dòng
   và ước lượng cỡ (S ≤ 1 file / M vài file một service / L nhiều service hoặc web+backend); UC Cao không có test; NGHI LỖI mới.
Câu trả lời cuối: in lại phần tóm tắt của file .md.
