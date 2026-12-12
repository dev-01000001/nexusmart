# Sửa lỗi đợt đi thử 12/12 — luật chung cho 3 swarm (be, web-mua, web-sau)

Đọc trước: `AGENTS.md`, skill `ponytail` (lời giải đơn giản nhất mà đúng), `.agents/briefs/thuat-ngu-chuan/glossary.md` (mọi chữ hiển thị
cho người dùng). Làm trong `web/` thì đọc `web/CLAUDE.md` + skill `design-system`.

## Bối cảnh
Manager (Claude Code) đi thử toàn bộ luồng trên trình duyệt thật (stack audit, commit `789ec0eb`), quay video, rồi đọc code tới dòng để xác
nhận 6 lỗi. Mỗi lỗi có mã `L1`…`L6`; nguyên nhân gốc và quyết định thiết kế đã chốt trong brief riêng — làm đúng quyết định đó, không tự đổi
hướng. Ba swarm chạy CÙNG LÚC trên CÙNG worktree `/Users/Apple/Document/nexusmart-wt-fix1212` (nhánh `fix/walkthrough-1212`, tách từ
`main 337a6935`). Mọi đường dẫn trong brief tính từ gốc worktree này. KHÔNG sửa gì ở `/Users/Apple/Document/nexusmart` (cây chính, phiên khác
đang dùng).

## Luật cứng
- Chỉ sửa file trong phạm vi "Được sửa" của brief riêng. Cần đổi chỗ ngoài phạm vi ⇒ KHÔNG sửa, ghi vào báo cáo (file:dòng + thay đổi cần làm).
- Sửa đúng nguyên nhân gốc, diff nhỏ nhất; không refactor, không đổi chữ/format ngoài chỗ cần sửa, không thêm phụ thuộc mới.
- Mỗi lỗi có ít nhất một test tự động rơi vào nhánh lỗi cũ (fail trước khi sửa, pass sau khi sửa). Đặt test theo mẫu có sẵn của module.
- Tìm code bằng `rg` trong worktree. KHÔNG dùng MCP `codebase-memory` (index của nó trỏ cây chính, sẽ đưa đường dẫn sai).
- Cấm công cụ ghi đè hàng loạt: KHÔNG `gofmt -w .`, `goimports -w .`, `golangci-lint run --fix`, `go mod tidy`, `prettier --write <thư mục>`,
  `npm run format`, `sed -i` trên thư mục. Chỉ format file bạn đã sửa, gọi đích danh tên file.
- Không `git add/commit/stash/checkout/reset/restore/switch`. Không `make up`, `make e2e`, `make e2e-web`, `make seed`, `make test-db`,
  `docker`/`docker compose`, không `npm run build`, không `npm install`/`npm ci` (node_modules đã có). Manager chạy các bước này khi nghiệm thu.
- **Lệnh ngắn**: mỗi lệnh phải xong trong ~2 phút (lệnh bị đẩy xuống nền thì phiên agy chết giữa chừng). Chạy test đúng gói/đúng tên
  (`go test -count=1 -run TestX ./internal/x/`, `node --test <file>`), không chạy cả module nhiều lần.
- Test cần Postgres thật: viết theo mẫu có sẵn (tự skip khi thiếu `TEST_*_DB_URL`); manager chạy trên DB tạm rồi gửi lỗi lại.
- Không đụng `web/tsconfig.json`, `web/next-env.d.ts`.
- Bảo mật giữ nguyên: dữ liệu người bán lọc theo `shop_id` từ claims; BFF giữ kiểm phiên, CSRF, khoá `shop_id` theo Host; tiền `int64` VND.
- Chữ cho người mua/người bán: tiếng Việt tự nhiên theo glossary, không lộ thuật ngữ kỹ thuật (JSON, token, cooldown, SKU_INACTIVE…).

## Báo cáo cuối (bắt buộc, theo từng lỗi)
Mã lỗi → nguyên nhân gốc (file:dòng) → file đã sửa → test đã thêm (tên + lệnh + kết quả pass, và xác nhận test fail trên code cũ) → phần
chưa làm/lệch brief (kèm lý do) → việc cần swarm khác/manager làm. Dán phần cuối output của các lệnh kiểm. Không khai "đã chạy" lệnh bạn chưa
chạy.
