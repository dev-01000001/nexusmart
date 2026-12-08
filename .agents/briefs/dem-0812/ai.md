# Swarm `ai` — trợ lý AI (UC-AI mức Cao + vài Trung bình)

Luật chung: `.agents/briefs/dem-0812/common.md`.

## Được sửa
`services/assistant/**`, `evals/assistant/**`. KHÔNG sửa `docker-compose.yml` (của `plat`), `deploy/**` (dashboard là việc của `ops`),
`.github/**` (của `ops`), `web/**`. Cần đổi chỗ đó ⇒ ghi báo cáo.
Lưu ý: `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5` là model ID HỢP LỆ hiện hành — không đổi model mặc định vì lý do "không tồn tại".
Không gọi LLM thật, không cần khoá: mọi test chạy chế độ mock.

Bảng thiếu: `.runs/kiem-tra-0812/uc-ai-ops.tsv`. Mỗi mục: bước 0 xác nhận còn thiếu.

## A1 — UC-AI01 (Cao): câu trả lời chỉ dựa trên sản phẩm truy xuất được
`VerifyGrounding` chạy SAU khi đã stream hết token, chỉ nối "[Lưu ý xác thực]" (`services/assistant/internal/service/chat.go:333-347,513-528`).
Đặc tả: "Gọi LLM tạo câu trả lời chỉ dựa trên sản phẩm truy xuất được"; "Không có sản phẩm phù hợp: nói rõ là không có, không bịa"; mục tiêu
token đầu < 2 giây. Làm đơn giản nhất mà chặn được bịa trước khi tới người dùng: stream theo câu (đệm tới dấu kết câu), kiểm từng câu nhắc tên/giá/
mã sản phẩm có trong tập truy xuất không; câu không có căn cứ ⇒ bỏ/thay bằng câu an toàn, ghi log + metric. Giữ TTFT (câu đầu). Product card chỉ
từ tập truy xuất (xác nhận). Test: LLM mock trả câu bịa giữa chừng ⇒ người dùng không nhận câu đó; ca hợp lệ không đổi.

## A2 — UC-AI13 (Cao): chỉ số truy xuất + chặn phát hành khi giảm
`evals/assistant/runner.go:134-154,263-379` thiếu độ chính xác truy xuất (Recall@k, MRR). Thêm từ nhãn sản phẩm đúng đã có trong eval set (nếu
eval set chưa có nhãn ⇒ thêm cho các câu tư vấn sản phẩm, dựa trên dữ liệu seed). So với baseline lưu trong repo (`evals/assistant/baseline.json`):
chỉ số nào giảm quá ngưỡng ⇒ `make eval-assistant` thoát mã ≠ 0 kèm bảng so sánh; lưu lịch sử kết quả theo phiên bản prompt/model (file JSONL) để
dashboard đọc. Ẩn PII trong dữ liệu hội thoại dùng đánh giá (ngoại lệ đặc tả) — kiểm và làm nếu thiếu. Việc CI/dashboard ⇒ ghi cho `ops`.

## A3 — UC-AI14 (Cao): guardrail + chi phí
(1) Bộ lọc đầu vào thiếu "nội dung cấm" tổng quát (`services/assistant/internal/guardrail/guardrail.go:70-294` chỉ có độ dài + injection): thêm
danh sách nhóm nội dung cấm tối thiểu (bạo lực/vũ khí/ma tuý/lừa đảo…, tiếng Việt có/không dấu, dùng `pkg/common/textnorm`), từ chối lịch sự + log.
(2) Hết ngân sách ngày ⇒ "chuyển sang model rẻ hơn hoặc tắt tạm tính năng phụ": `LLM_FALLBACK_MODEL` mặc định rỗng (`internal/config/config.go:99`,
`cmd/server/main.go:305-322`) ⇒ đặt mặc định trong code là model rẻ (`claude-haiku-5-5`) và khi hết ngân sách thì dùng nó; tắt tính năng phụ
(tóm tắt đánh giá, gợi ý trả lời…) trước tính năng chính. Ghi cho `plat` nếu `docker-compose.yml` đang ép rỗng. (3) "Tấn công lặp lại: khoá tạm
chat của tài khoản" — xác nhận đã có; thiếu thì thêm. Test cho cả ba.

## A4 — UC-AI04: hết hàng ⇒ gợi ý thay thế
`internal/tools/registry.go:504-513` chỉ báo lỗi; gọi `retriever.SimilarProducts` (`internal/retriever/retriever.go:206-254`) cùng shop, trả
2–3 sản phẩm còn hàng. Test.

## A5 — UC-AI03: nhiều đơn ⇒ hỏi người mua chọn đơn
`internal/llm/mock.go:1358-1394` liệt kê tối đa 5 đơn thay vì hỏi lại. Sửa ở tầng tool/điều phối (không chỉ mock) để khi câu hỏi không chỉ rõ
đơn và có > 1 đơn phù hợp ⇒ trả danh sách lựa chọn ngắn (mã NM-) và hỏi chọn. Test.

## Kiểm trước khi báo xong
`cd services/assistant && gofmt -l <file> && golangci-lint run -c ../../.golangci.yml ./... && go test -count=1 -race ./<gói đã sửa>/...`;
`cd evals/assistant && go test ./...` và chạy eval mock nếu nhanh (`go run . …` theo Makefile target `eval-assistant`, ≤ 2 phút).
