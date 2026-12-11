# Brief: rà lại use case lần 3, sau vòng 2 đợt "trọn bộ" (CHỈ ĐỌC) — 11/12/2026 chiều

## Mục tiêu
Bảng rà lại sáng 11/12 (`.runs/tron-bo-0912/recheck-1112/uc-<nhóm>.tsv`, trên `05813c4c`) có 35 UC mức Cao/Trung bình: 18 ĐỦ, 11 MỘT PHẦN,
6 NGHI LỖI. Cột "Còn thiếu" và "Việc cần làm" của các UC chưa ĐỦ là danh sách việc đã giao vòng 2. Từ đó tới HEAD (nhánh `main`) các swarm
đã làm xong và manager đã commit: `git log --oneline 05813c4c..HEAD`. Với UC đã ĐỦ sáng nay: chỉ kiểm nhanh các commit vòng 2 có làm hỏng
gì không (`git diff 05813c4c..HEAD -- <file của UC>`), không rà lại từ đầu. Nhiệm vụ: với **từng UC trong danh sách được giao**, kiểm lại trên CODE HIỆN TẠI từng chỗ thiếu ghi ở bảng
09/12, kết luận trạng thái mới có bằng chứng `file:dòng`, và nếu còn thiếu thì viết **việc cần làm cụ thể** (file/hàm, RPC/route/bảng) để
manager giao coder.

Không tin các bảng tự khai (`docs/EVAL_REPORT.md`, `docs/FINAL_REPORT.md`, `web/FEATURE_MATRIX.md`, `bao-cao-do-an/**`, báo cáo swarm):
chỉ dùng làm gợi ý chỗ cần tìm. Kết luận phải từ code và test.

## Phạm vi: chỉ đọc
- Repo ở `/Users/Apple/Document/nexusmart` (macOS). KHÔNG sửa, tạo, xoá file nào trong repo, trừ đúng 2 file kết quả ở cuối brief.
- KHÔNG chạy make, go build/test, cargo, npm, node, docker, curl, git ghi (add/commit/stash/checkout/reset/restore). Chỉ đọc: rg, sed,
  cat, ls, codebase-memory, `git log`/`git show`/`git diff 05813c4c..HEAD -- <đường dẫn>`. Không gọi mạng ngoài. Không đọc
  `~/nexusmart-prod/**`, `_ledgers/**`. Không chạy lệnh nền dài.

## Bối cảnh đã chốt (đừng suy lại)
- Đặc tả: `docs/spec.md` mục "# Use case" (Luồng chính, Luồng ngoại lệ, Hậu điều kiện). Đặc tả yêu cầu "mỗi use case mức Cao có test tự động".
- Đã BỎ sàn chung (ADR 0010): host gốc chỉ giới thiệu + danh sách cửa hàng + xác thực (`web/src/app/(shop)`); mua hàng trên site riêng từng
  cửa hàng (`web/src/app/(site)/s/[host]`); người bán `web/src/app/(seller)`; quản trị `web/src/app/(admin)`; BFF `web/src/app/api/**` →
  gateway REST (`services/gateway`). Hợp đồng: `docs/contracts.md`. UC nói về "sàn" thì đánh giá theo cái tương đương và ghi "lệch đặc tả do bỏ sàn chung".
- Quyết định manager đã chốt cho đợt này (đừng coi là thiếu): SMS (PAY02) chỉ có interface + mock + ADR 0012 "đề xuất", chưa chọn nhà cung cấp;
  Google OAuth chỉ redirect trên host gốc, site dùng mã chuyển tiếp một lần; KYC và ảnh bằng chứng trong bucket riêng tư `nexusmart-media-private`;
  B21 "tạm nghỉ" = chế độ nghỉ người bán bật (SUSPENDED giữ 404); A05 CSKH chỉ ĐỌC chat của đơn có đổi trả/khiếu nại mở, có audit;
  AI12 nhân viên được phân công phiếu mở đọc + gửi tin vào đúng hội thoại của phiếu (vai `support`).
- Phần cần khoá/tài khoản thật (SMS, Google OAuth, LLM, cổng thanh toán, API hãng vận chuyển): đạt nếu code xong tới mức chỉ còn điền khoá,
  mặc định mock/tắt, có test bằng mock/fake server. Khi đó trạng thái là ĐỦ và cột "Cần khoá/tài khoản ngoài?" ghi tên dịch vụ.
- Test: Go `services/*/**/*_test.go`, `pkg/common`; Rust `services/payment`, `services/aiops`; E2E `tests/e2e/*.go`; E2E web BFF
  `tests/e2e-web/`; `tests/ui-flows/*.mjs`; web unit `web/src/**/*.test.mjs`, `web/scripts/*.test.mjs`; Python `deploy/**/*_test.py`,
  `tools/**/test_*.py`; `evals/assistant`.

## Cách đánh giá mỗi UC
1. Đọc dòng UC đó trong `.runs/tron-bo-0912/recheck-1112/uc-<nhóm>.tsv` (cột "Còn thiếu", "Việc cần làm", "Ghi chú") và đọc lại luồng UC trong `docs/spec.md`.
2. Với từng chỗ thiếu: tìm trong code hiện tại. Đã khép thì ghi commit (`git log 05813c4c..HEAD`) + `file:dòng` (cả backend lẫn UI nếu UC có UI).
   Chưa khép thì giữ lại.
3. Kết luận: ĐỦ / MỘT PHẦN / THIẾU / NGHI LỖI (ĐỦ = mọi bước luồng chính và ngoại lệ nối từ UI tới backend; NGHI LỖI = đọc thấy sai rõ, ghi
   `file:dòng` + kịch bản cụ thể). Không đoán; chỗ không chắc ghi "chưa chắc: <lý do>".
4. Ghi test tự động phủ UC (file:tên test). UC mức Cao không có test thì ghi "KHÔNG CÓ TEST".

## Đã kiểm trên trình duyệt thật (manager, stack audit) — dùng làm bằng chứng bổ sung, vẫn phải đối chiếu code
- A14 chuyển thiếu → "Yêu cầu chuyển bù" → người mua trả phần thiếu → đơn CONFIRMED, sổ cái ghi một lần (qua, trên `274b6a51`); lỗi nút
  chết trên trang chuyển bù và QR gốc vẫn hiện đã sửa ở `81b05bce`.
- B26 đổi địa chỉ đơn VietQR chờ thanh toán: rẻ hơn giữ tổng, đắt hơn tạo phụ phí, trả phụ phí → địa chỉ và phí mới (qua).
- B16 hàng chờ flash sale: admin mở khung giờ bật hàng chờ, người bán đăng ký, người mua vào hàng chờ → giỏ → VietQR, suất 5→4 (qua);
  đếm ngược về 0 không tự đổi trạng thái đã sửa ở `e1c247c4`.
- B09 đổi hàng S→M có ảnh bằng chứng → người bán chấp nhận → đơn thay thế 0₫ CONFIRMED (qua); chữ "trả hàng/hoàn tiền" cho yêu cầu đổi
  hàng, UUID SKU, "Hoàn dự kiến" đã giao sửa.
- S18 sắp xếp giá trên tìm kiếm site (qua).

## Kết quả
Thư mục kết quả lần này: `.runs/tron-bo-0912/recheck-1112b/` (KHÔNG ghi đè `recheck-1112/`).
1. `.runs/tron-bo-0912/recheck-1112b/uc-<NHÓM>.tsv` — mỗi UC được giao một dòng, phân cách TAB, dòng tiêu đề đúng như sau:
   `UC	Ưu tiên	Tên	Trạng thái sáng 11/12	Trạng thái nay	Đã khép (commit; file:dòng)	Còn thiếu	Việc cần làm (file/hàm/route/bảng)	Cần khoá/tài khoản ngoài?	Test tự động (file:tên test)	Ghi chú`
   Không xuống dòng trong ô; dùng "; " để ngăn ý.
2. `.runs/tron-bo-0912/recheck-1112b/uc-<NHÓM>.md` — tóm tắt ≤ 50 dòng: bảng đếm Trạng thái nay × Ưu tiên; UC chưa ĐỦ kèm việc cần làm một dòng
   và cỡ (S ≤ 1 file / M vài file một service / L nhiều service hoặc web+backend); UC Cao không có test; NGHI LỖI mới.
Câu trả lời cuối: in lại phần tóm tắt của file .md.
