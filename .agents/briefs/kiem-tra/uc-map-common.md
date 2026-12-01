# Brief: lập bản đồ use case → code/test (CHỈ ĐỌC)

## Mục tiêu
Chủ dự án hỏi "dự án tới đâu rồi". Lập bảng trạng thái từng use case của nhóm được giao so với đặc tả `docs/spec.md`
(mục "# Use case"), dựa trên CODE HIỆN TẠI ở HEAD `2d2f936c` (nhánh main), có bằng chứng `file:dòng`.

## Phạm vi: chỉ đọc
- KHÔNG sửa, tạo, xoá file nào trong repo, trừ đúng 2 file kết quả ở cuối brief.
- KHÔNG chạy make, go build/test, cargo, npm, node, docker, curl, git ghi. Chỉ đọc: rg, sed, cat, ls, codebase-memory,
  `git log`/`git show` để xem lịch sử. Không gọi mạng ngoài. Không chạy lệnh nền dài.

## Bối cảnh đã chốt (đừng suy lại)
- Chủ dự án đã đổi mô hình: BỎ sàn chung. Host gốc chỉ có trang giới thiệu + danh sách cửa hàng + xác thực (`web/src/app/(shop)`);
  toàn bộ mua hàng diễn ra trên website riêng từng cửa hàng (`web/src/app/(site)/s/[host]`); Kênh Người Bán `web/src/app/(seller)`;
  quản trị `web/src/app/(admin)`. BFF tường minh `web/src/app/api/**` gọi gateway REST (`services/gateway`, router ở
  `services/gateway/internal/...`). Hợp đồng REST/gRPC/NATS: `docs/contracts.md`. Quyết định kiến trúc: `docs/adr/`.
- UC nói về "sàn"/"trang chủ sàn"/"toàn sàn": đánh giá theo cái tương đương hiện có (site cửa hàng hoặc admin) và ghi
  "lệch đặc tả do bỏ sàn chung" ở cột Ghi chú. Chỉ ghi NGOÀI PHẠM VI khi có tài liệu quyết định (ADR, contracts) — trích file.
- Thanh toán (VietQR/payOS/SePay, ZaloPay sandbox), vận chuyển (GHN/GHTK), LLM, embedding: ghi rõ có adapter thật hay chỉ mock.
- Mốc cũ để tham khảo (CÓ THỂ ĐÃ LỖI THỜI, phải đối chiếu code): `.agents/briefs/fix/uc-matrix.tsv` (23/11),
  `docs/audit/README.md` mục 3.2, `docs/audit/<miền>.md`. Sau 23/11 đã có nhiều đợt sửa (wave 2, 3a, 3b, shopify đợt 1–2).
- Test tự động: Go `services/*/**/*_test.go`, `pkg/common`; Rust `services/payment`, `services/aiops`; E2E backend `tests/e2e/*.go`;
  E2E web BFF `tests/e2e-web/`; luồng trình duyệt `tests/ui-flows/*.mjs` (journey.mjs); `tests/playwright`; tải `tests/k6`, `tests/load`;
  chấm AI `evals/assistant`.

## Cách đánh giá mỗi UC
Đọc Luồng chính, Luồng ngoại lệ, Hậu điều kiện trong spec. Tìm cài đặt: backend (RPC/handler/store/migration/job), gateway
route, BFF route, trang web, test. Kết luận một trong:
- ĐỦ: mọi bước luồng chính và ngoại lệ có cài đặt nối từ UI tới backend (actor là hệ thống thì có job/API).
- MỘT PHẦN: thiếu bước/ngoại lệ, hoặc chỉ backend không UI (hay ngược lại), hoặc chỉ mock khi spec đòi tích hợp thật.
- THIẾU: không có cài đặt đáng kể.
- NGHI LỖI: có code nhưng đọc thấy sai rõ (ghi file:dòng + kịch bản cụ thể).
Không đoán. Chỗ không chắc ghi "chưa chắc: <lý do>". Mỗi kết luận phải có ít nhất một `file:dòng`.

## Kết quả (ghi đè nếu đã có)
1. `.runs/kiem-tra/uc-<NHÓM>.tsv` — mỗi UC một dòng, phân cách TAB, có dòng tiêu đề đúng như sau:
   `UC	Ưu tiên	Tên	Trạng thái	Bước/ngoại lệ còn thiếu	Backend (file:dòng)	Web/BFF (đường dẫn)	Test tự động (file:tên test)	Ghi chú`
   Không xuống dòng trong ô; dùng "; " để ngăn ý.
2. `.runs/kiem-tra/uc-<NHÓM>.md` — tóm tắt ≤ 60 dòng: bảng đếm UC theo Trạng thái × Ưu tiên; 5–10 khoảng trống quan trọng nhất;
   UC mức Cao chưa có test tự động; danh sách NGHI LỖI.
Câu trả lời cuối: in lại phần tóm tắt của file .md.
