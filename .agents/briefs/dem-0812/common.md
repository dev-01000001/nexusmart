# Đợt đêm 08–09/12 — luật chung cho mọi swarm

Đọc trước: `AGENTS.md`, skill `ponytail` (lời giải đơn giản nhất mà đúng), `.agents/briefs/thuat-ngu-chuan/glossary.md` (chữ hiển thị cho
người dùng). Làm trong `web/` thì đọc `web/CLAUDE.md` + skill `design-system`; trong `services/payment/` thì đọc `services/payment/CLAUDE.md`.
Đổi API/event/migration thì đọc skill `add-rpc` / `add-event` / `add-migration`.

## Bối cảnh
HEAD `387a483e` (main). Manager (Claude Code) vừa chạy gate: `make test` xanh; `make lint`, test-db (1 test payment), e2e và e2e-web đỏ
(chi tiết trong brief riêng). Bảng UC rà lại hôm nay: `.runs/kiem-tra-0812/uc-*.tsv` (cột "Còn thiếu" có `file:dòng`). Đó là lời một agent
khác, có thể sai: **bước 0 của mỗi mục là tự xác nhận lỗi/thiếu còn tồn tại** (đọc tới dòng). Đã hết thì ghi "đã hết, bằng chứng file:dòng".
Nhiều swarm chạy CÙNG LÚC trên CÙNG working tree; làm đúng thứ tự mục trong brief riêng (mục trên quan trọng hơn).

## Luật cứng
- Chỉ sửa file trong phạm vi "Được sửa" của brief riêng. Cần đổi chỗ của swarm khác ⇒ KHÔNG sửa, ghi vào báo cáo (file:dòng + thay đổi cần làm).
  Thêm test thì tạo FILE TEST MỚI trong thư mục mình sở hữu, không sửa file test dùng chung của swarm khác.
- Sửa đúng nguyên nhân gốc, diff nhỏ nhất; không refactor ngoài mục, không đổi chữ/format chỗ khác, không thêm phụ thuộc mới.
- Mỗi mục có ít nhất một test tự động rơi vào nhánh lỗi cũ (fail trước, pass sau), theo mẫu có sẵn của module. Test gọi logic thật.
  **Cấm test đọc file mã nguồn rồi dò chuỗi/regex.** Sửa thuần CSS/bố cục: ghi "không có unit test, cần chụp 390/1440".
- Cấm ghi đè hàng loạt: KHÔNG `gofmt -w .`, `goimports -w .`, `golangci-lint run --fix`, `go mod tidy`, `prettier --write <thư mục>`,
  `cargo fmt` cả workspace, `sed -i` trên thư mục. Chỉ format đích danh file đã sửa.
- Không `git add/commit/stash/checkout/reset/restore`. Không `make up|e2e|e2e-web|seed|test-db`, `nm-mac …`, `docker compose`, rebuild
  container, `npm run build` (manager chạy khi nghiệm thu, trên Mac).
- **Lệnh ngắn**: mỗi lệnh xong trong ~2 phút (lệnh bị đẩy xuống nền thì phiên agy chết). Chạy test đúng gói/đúng tên
  (`go test -count=1 -run TestX ./internal/x/`, `node --test <file>`, `cargo test <tên>`).
- Test cần Postgres/Redis/NATS thật: viết theo mẫu có sẵn (tự skip khi thiếu `TEST_*_DB_URL`); manager chạy trên DB thật rồi gửi lỗi lại.
- Không sửa `web/tsconfig.json`, `web/next-env.d.ts`, `.playwright-mcp/**`, `_ledgers/**`, `gen/go/**` bằng tay (sửa `proto/` rồi `make proto`
  — chỉ swarm `be` được chạy `make proto`).
- Bảo mật giữ nguyên: dữ liệu người bán lọc theo `shop_id` từ claims; BFF giữ kiểm phiên, CSRF, host site đã xuất bản; tiền `int64` VND;
  không log OTP, mật khẩu, SĐT/địa chỉ thô. Không nới lỏng validator/guard bảo mật để test qua.
- Không cần khoá/tài khoản thật (SMS, Google OAuth, LLM key, cổng thanh toán live): mục nào cần thì ghi "cần khoá thật — bỏ qua".

## Báo cáo cuối (bắt buộc, theo từng mục theo thứ tự)
Mã mục → bước 0 (còn/hết, file:dòng) → nguyên nhân gốc → file đã sửa → test đã thêm (tên + lệnh + kết quả) → phần chưa làm/lệch brief (lý do) →
việc cần swarm khác/manager làm → bài học/cái bẫy. Dán phần cuối output các lệnh kiểm. Không khai "đã chạy" lệnh chưa chạy.
