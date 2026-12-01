# Sửa 14 lỗi đợt kiểm tra 01/12 — luật chung cho 3 swarm (be, web-site, web-ops)

Đọc trước: `AGENTS.md`, skill `ponytail` (lời giải đơn giản nhất mà đúng), `.agents/briefs/thuat-ngu-chuan/glossary.md` (mọi chữ hiển thị cho
người dùng). Làm trong `web/` thì đọc `web/CLAUDE.md` + skill `design-system`; làm trong `services/payment/` thì đọc `services/payment/CLAUDE.md`.

## Bối cảnh
Manager (Claude Code) đã kiểm toàn dự án trên `main 2d2f936c` và xác nhận 14 lỗi bằng trình duyệt thật hoặc đọc code tới dòng. Mỗi swarm nhận
một nhóm lỗi trong brief riêng, làm **đúng thứ tự trong brief** (thứ tự ưu tiên của chủ dự án). Ba swarm chạy CÙNG LÚC trên CÙNG working tree.

## Luật cứng
- Chỉ sửa file trong thư mục brief riêng giao cho bạn. Cần đổi chỗ thuộc swarm khác ⇒ KHÔNG sửa, ghi vào báo cáo (file:dòng + thay đổi cần làm).
- Sửa đúng nguyên nhân gốc, diff nhỏ nhất; không refactor, không đổi chữ/format ngoài chỗ cần sửa, không thêm phụ thuộc mới.
- Mỗi lỗi có ít nhất một test tự động rơi vào nhánh lỗi cũ (fail trước khi sửa, pass sau khi sửa). Đặt test theo mẫu có sẵn của module.
- Cấm công cụ ghi đè hàng loạt: KHÔNG `gofmt -w .`, `goimports -w .`, `golangci-lint run --fix`, `go mod tidy`, `prettier --write <thư mục>`,
  `cargo fmt` cả workspace khi file khác chưa format, `sed -i` trên thư mục. Chỉ format file bạn đã sửa, gọi đích danh tên file.
- Không `git add/commit/stash/checkout/reset/restore`. Không `make up`, `make e2e`, `make e2e-web`, `make seed`, `make test-db`, `docker compose`,
  không rebuild container, không `npm run build` (manager chạy các bước này khi nghiệm thu).
- **Lệnh ngắn**: mỗi lệnh phải xong trong ~2 phút (lệnh bị đẩy xuống nền thì phiên agy chết giữa chừng). Chạy test đúng gói/đúng tên
  (`go test -count=1 -run TestX ./internal/x/`, `node --test <file>`, `cargo test <tên>`), không chạy cả module nhiều lần.
- Test cần Postgres/Redis/NATS thật: viết theo mẫu có sẵn (tự skip khi thiếu `TEST_*_DB_URL`), manager chạy trên DB tạm rồi gửi lỗi lại.
- Không `web/tsconfig.json`, `web/next-env.d.ts` (đang có thay đổi rác từ lần build trước, manager tự xử lý).
- Bảo mật giữ nguyên: dữ liệu người bán lọc theo `shop_id` từ claims; BFF giữ kiểm phiên, CSRF, host site đã xuất bản; tiền `int64` VND.
- Chữ cho người mua: tiếng Việt tự nhiên theo glossary, không lộ thuật ngữ kỹ thuật (JWT, HMAC, SSE, SKU_INACTIVE…).

## Báo cáo cuối (bắt buộc, theo từng lỗi theo thứ tự)
Mã lỗi → nguyên nhân gốc (file:dòng) → file đã sửa → test đã thêm (tên + lệnh + kết quả pass) → phần chưa làm/lệch brief (kèm lý do) →
việc cần swarm khác/manager làm. Dán phần cuối output của các lệnh kiểm. Không khai "đã chạy" lệnh bạn chưa chạy.
