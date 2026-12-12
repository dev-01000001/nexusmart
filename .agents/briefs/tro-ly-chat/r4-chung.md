# Vòng 4 – việc tiếp theo của trợ lý AI (chung cho 3 swarm)

Nền: `main` = 337a6935, đang chạy prod (assistant `claude-sonnet-5-5`, effort low, prompt_v4).
Thư mục làm việc: worktree `/Users/Apple/Document/nexusmart-wt-asst2`, nhánh `fix/assistant-followups`. Không làm trong `/Users/Apple/Document/nexusmart` (phiên khác đang dùng `main`).

| Swarm | Được sửa | Cấm sửa |
|---|---|---|
| A (backend) | `services/assistant/internal/**`, `services/assistant/cmd/**`, `docs/contracts.md` (chỉ mục assistant) | `services/assistant/pkg/evalharness/**`, `evals/**`, `web/**`, `proto/**`, service khác |
| B (web) | `web/src/features/assistant/**`, `web/src/features/site/SiteSupportDock.tsx` | mọi thứ khác |
| C (eval) | `evals/assistant/**`, `services/assistant/pkg/evalharness/**` | `services/assistant/internal/**`, `web/**` |

Luật chung:
- Không commit, không push. Manager review và commit.
- Không chạy `make up|seed|e2e|e2e-web|test-db`, không đụng container. Mac (BSD userland).
- Không đổi proto, không đổi REST của gateway. Thiếu dữ liệu thì dừng và báo đề xuất cụ thể.
- Báo cáo vào `.agents/briefs/tro-ly-chat/report-r4-<a|b|c>.md`: đã làm, chưa xong, kết quả từng lệnh kiểm tra.
- Go: chạy lệnh trong thư mục module. Lệnh assistant phải xanh: `cd services/assistant && gofmt -l . (rỗng) && go vet ./... && go test -race -count=1 ./... && golangci-lint run -c ../../.golangci.yml ./...`.
- Ba swarm chạy song song trên cùng worktree. Nếu `go build`/`go test` lỗi biên dịch ở file ngoài phạm vi của bạn, đó là swarm khác đang sửa dở: chờ vài phút rồi chạy lại, không sửa file đó.
