# P3 — luật chung (gateway + web + sửa nối backend đợt 2, sửa bảo mật đợt 1)

Đọc trước: `.agents/briefs/shopify-e2e/common.md`, `AGENTS.md`, `web/CLAUDE.md` (nếu đụng web), `.claude/rules/frontend.md`, skill `design-system`
(nếu đụng UI), `.agents/briefs/thuat-ngu-chuan/glossary.md` (URL slug tiếng Anh, thuật ngữ, giọng văn — chữ hiển thị PHẢI theo), và hợp đồng
`.runs/shopify-e2e/wave2-contract-v2.md` (§9 ghi đè mọi chỗ mâu thuẫn; §9.5 là trả lời mới nhất). Báo cáo bảo mật: `.runs/shopify-e2e/sec-wave1.md`.

## Luật cứng
- Chỉ sửa đúng danh sách file "ĐƯỢC SỬA" trong brief của bạn. 3–4 swarm khác chạy song song trên CÙNG working tree với tập file khác. Cần đổi file
  ngoài danh sách ⇒ KHÔNG sửa, ghi "cần swarm khác/manager" + file:dòng + thay đổi cụ thể vào báo cáo.
- Không `git add/commit/stash/checkout/reset`. Không `make up/e2e/e2e-web/test-db/seed`, không docker, không rebuild/restart container.
- Không công cụ ghi đè hàng loạt (`gofmt -w .`, `goimports -w .`, `golangci-lint --fix`, `go mod tidy`, `prettier --write .`, `eslint --fix .`):
  chỉ format đúng file bạn sửa (`gofmt -w <file>`, `npx prettier --write <file>`).
- **Không chạy lệnh dài** (quota tác vụ nền của agy đã cạn: lệnh bị đẩy xuống nền là phiên chết). Mỗi lệnh ≤ ~2 phút: `go test -count=1 -run X
  ./internal/<gói>/`, `go build ./... && go vet ./...` của module, `npx tsc --noEmit -p web` KHÔNG (lâu) — dùng `cd web && npx eslint <file…>` và
  `node --test <file test>`; KHÔNG `npm run build`, KHÔNG `go test -race ./...` cả module. Manager tự chạy gate đầy đủ và gửi lỗi lại cho bạn.
- Tiền `int64` VND; quyền theo claims đã xác minh; không lộ thuật ngữ kỹ thuật cho người mua; log không lộ PII/secret.

## Báo cáo cuối
File đã sửa/tạo, việc đã làm theo từng mục, lệnh kiểm + output, việc cần swarm khác, chỗ lệch hợp đồng, câu hỏi.
