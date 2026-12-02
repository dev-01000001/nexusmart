# Hoàn thiện UC 02/12 — luật chung cho các swarm (be, web-admin, web-site, seed)

Đọc trước: `AGENTS.md`, skill `ponytail` (lời giải đơn giản nhất mà đúng), `.agents/briefs/thuat-ngu-chuan/glossary.md` (mọi chữ hiển thị cho
người dùng). Làm trong `web/` thì đọc `web/CLAUDE.md` + skill `design-system`; làm trong `services/payment/` thì đọc `services/payment/CLAUDE.md`.
Đổi event thì đọc skill `add-event`.

## Bối cảnh
Manager (Claude Code) kiểm toàn dự án ngày 30/11 (bảng UC ở `.runs/kiem-tra/uc-*.tsv`, chi tiết `.runs/kiem-tra/uc-*.md`), đợt 01/12 đã sửa
14 lỗi. Đợt này lấp các bước còn thiếu của UC ưu tiên Cao. Manager đã soát lại từng mục trên `main ab05652b` (02/12), nhưng code có thể đã đổi:
**bước 0 của mỗi mục là xác nhận lỗi còn tồn tại** (đọc tới dòng). Đã hết thì ghi "đã hết, bằng chứng file:dòng" rồi sang mục sau.
Các swarm chạy CÙNG LÚC trên CÙNG working tree, làm đúng thứ tự trong brief riêng.

## Luật cứng
- Chỉ sửa file trong phạm vi brief riêng. Cần đổi chỗ của swarm khác ⇒ KHÔNG sửa, ghi vào báo cáo (file:dòng + thay đổi cần làm).
- Sửa đúng nguyên nhân gốc, diff nhỏ nhất; không refactor ngoài mục, không đổi chữ/format chỗ khác, không thêm phụ thuộc mới.
- Mỗi mục có ít nhất một test tự động rơi vào nhánh lỗi cũ (fail trước khi sửa, pass sau khi sửa), đặt theo mẫu có sẵn của module.
  Test gọi hàm/logic thật. **Cấm test đọc file mã nguồn (`readFileSync` một `.tsx/.ts/.go`) rồi dò chuỗi/regex/class** — bố cục và class CSS kiểm bằng ảnh Playwright
  (manager chụp), không bằng unit test. Sửa thuần CSS/bố cục thì ghi "không có unit test, cần chụp 390/1440" trong báo cáo.
- Cấm công cụ ghi đè hàng loạt: KHÔNG `gofmt -w .`, `goimports -w .`, `golangci-lint run --fix`, `go mod tidy`, `prettier --write <thư mục>`,
  `cargo fmt` cả workspace, `sed -i` trên thư mục. Chỉ format file bạn đã sửa, gọi đích danh tên file.
- Không `git add/commit/stash/checkout/reset/restore`. Không `make up|e2e|e2e-web|seed|test-db`, `nm-mac up|seed|e2e|e2e-web|test-db`,
  `docker compose`, rebuild container, `npm run build` (manager chạy khi nghiệm thu).
- **Lệnh ngắn**: mỗi lệnh xong trong ~2 phút (lệnh bị đẩy xuống nền thì phiên agy chết giữa chừng). Chạy test đúng gói/đúng tên
  (`go test -count=1 -run TestX ./internal/x/`, `node --test <file>`, `cargo test <tên>`), không chạy cả module nhiều lần.
- Test cần Postgres/Redis/NATS thật: viết theo mẫu có sẵn (tự skip khi thiếu `TEST_*_DB_URL`); manager chạy trên DB thật rồi gửi lỗi lại.
- Không sửa `web/tsconfig.json`, `web/next-env.d.ts`, `.playwright-mcp/**`, `_ledgers/**`.
- Bảo mật giữ nguyên: dữ liệu người bán lọc theo `shop_id` từ claims; BFF giữ kiểm phiên, CSRF, host site đã xuất bản; tiền `int64` VND;
  không log OTP, mật khẩu, SĐT/địa chỉ thô.
- Chữ cho người dùng: tiếng Việt tự nhiên theo glossary, không lộ thuật ngữ kỹ thuật.

## Báo cáo cuối (bắt buộc, theo từng mục theo thứ tự)
Mã mục → bước 0 (còn/hết, file:dòng) → nguyên nhân gốc → file đã sửa → test đã thêm (tên + lệnh + kết quả) → phần chưa làm/lệch brief (lý do) →
việc cần swarm khác/manager làm → bài học/cái bẫy gặp phải. Dán phần cuối output các lệnh kiểm. Không khai "đã chạy" lệnh chưa chạy.
