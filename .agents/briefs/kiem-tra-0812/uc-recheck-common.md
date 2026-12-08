# Brief: rà lại use case chưa ĐỦ (CHỈ ĐỌC) — 08/12/2026

## Mục tiêu
Chủ dự án hỏi "dự án hoàn thành chưa". Bảng UC ngày 30/11 (`.runs/kiem-tra/uc-<nhóm>.tsv`, chạy trên `2d2f936c`) có nhiều UC
mức Cao/Trung bình chưa ĐỦ. Từ đó tới HEAD hiện tại (`git rev-parse HEAD`, nhánh main) đã có ~250 commit: đợt hoàn thiện UC 02/12
và các commit của tác giả `thai` 07–08/12 (UC-B19 phiên/đổi email, UC-AI12 hàng đợi CSKH, UC-B14 thông báo chat offline, nhập CSV
UC-S13, nhiều commit `fix(...)` cứng hoá). Nhiệm vụ: với **từng UC trong danh sách được giao**, kiểm lại trên CODE HIỆN TẠI xem các
chỗ thiếu/nghi lỗi ghi ở bảng 30/11 đã được khép chưa, và kết luận trạng thái mới có bằng chứng `file:dòng`.

Không được tin các bảng tự khai trong `docs/EVAL_REPORT.md`, `docs/FINAL_REPORT.md`, `web/FEATURE_MATRIX.md`,
`bao-cao-do-an/**` (phụ lục ghi "36/36 Cao"): chỉ dùng làm gợi ý chỗ cần tìm, kết luận phải từ code và test.

## Phạm vi: chỉ đọc
- KHÔNG sửa, tạo, xoá file nào trong repo, trừ đúng 2 file kết quả ở cuối brief.
- KHÔNG chạy make, go build/test, cargo, npm, node, docker, curl, git ghi. Chỉ đọc: rg, sed, cat, ls, codebase-memory,
  `git log`/`git show` (ví dụ `git log --oneline 2d2f936c..HEAD -- <đường dẫn>` để tìm commit đã khép một chỗ thiếu).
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
1. Đọc dòng UC đó trong bảng 30/11 (cột "Bước/ngoại lệ còn thiếu" và "Ghi chú") — đó là danh sách việc cần kiểm.
2. Với từng chỗ thiếu: tìm trong code hiện tại; đã khép thì ghi commit (`git log`) + `file:dòng`; chưa khép thì giữ lại.
3. Kết luận: ĐỦ / MỘT PHẦN / THIẾU / NGHI LỖI (định nghĩa như bảng 30/11: ĐỦ = mọi bước luồng chính và ngoại lệ nối từ UI tới
   backend; NGHI LỖI = đọc thấy sai rõ, ghi `file:dòng` + kịch bản cụ thể). Không đoán; chỗ không chắc ghi "chưa chắc: <lý do>".
4. Ghi test tự động phủ UC (file:tên test). UC mức Cao không có test thì ghi "KHÔNG CÓ TEST".

## Kết quả (ghi đè nếu đã có)
1. `.runs/kiem-tra-0812/uc-<NHÓM>.tsv` — mỗi UC được giao một dòng, phân cách TAB, dòng tiêu đề đúng như sau:
   `UC	Ưu tiên	Tên	Trạng thái 30/11	Trạng thái nay	Đã khép (commit; file:dòng)	Còn thiếu	Test tự động (file:tên test)	Ghi chú`
   Không xuống dòng trong ô; dùng "; " để ngăn ý.
2. `.runs/kiem-tra-0812/uc-<NHÓM>.md` — tóm tắt ≤ 50 dòng: bảng đếm Trạng thái nay × Ưu tiên; danh sách UC Cao/Trung bình còn
   chưa ĐỦ kèm một dòng lý do; UC Cao không có test; NGHI LỖI mới.
Câu trả lời cuối: in lại phần tóm tắt của file .md.
