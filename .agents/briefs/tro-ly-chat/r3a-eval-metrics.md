# Vòng 3a — Số đo token, chi phí, độ trễ trong bộ eval trợ lý AI

Mục tiêu: bộ eval `evals/assistant` báo được **chất lượng + giây + tiền** cho từng cấu hình model, để so 4 cấu hình chạy live (Sonnet 4.6 trước tối ưu, Sonnet 4.6 sau tối ưu, Sonnet 5.5 effort low, Haiku 5.5 effort low).

## Phạm vi

- **Được sửa**: `evals/assistant/**` (`runner.go`, `cmd/evalrunner/main.go`, `README.md`, test mới trong thư mục này).
- **Cấm sửa**: `services/**` (kể cả `services/assistant/pkg/evalharness`), `web/**`, `docker-compose.yml`, `baseline.json`, `dataset.json`, `prompt_injection.json`. Một swarm khác đang sửa `services/assistant/**` song song.
- **Ràng buộc biên dịch**: runner mới phải build được với `services/assistant` ở commit `7611368e` (bản trước tối ưu) **và** với bản sau tối ưu. Vì vậy không dùng field/hàm mới nào của `evalharness` hay `internal/*`; đọc số đo từ JSON của SSE `done` theo kiểu generic.

## Việc cần làm

1. **Đọc `done` đầy đủ** trong `callChatSSE` (`runner.go`, nhánh `case "done"`): thêm `model`, `cache_hit`, `latency_ms`, và `usage` gồm `input_tokens`, `output_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens` (field nào vắng thì 0; bản trước tối ưu chưa có 2 field cache).
2. **`CaseResult` và `InjectionResult`** thêm: `model`, `input_tokens`, `output_tokens`, `cache_write_tokens`, `cache_read_tokens`, `answer_cache_hit`, `cost_usd_micros` (int64, micro-USD; không dùng số thực cho tiền).
3. **Bảng giá trong runner** (USD / 1 triệu token, lưu dạng int64 micro-USD / 1M token):

   | model | input | output | cache write (5 phút) | cache read |
   |---|---|---|---|---|
   | `claude-sonnet-4-6` | 3 | 15 | 3.75 | 0.30 |
   | `claude-sonnet-5-5` | 2 | 10 | 2.50 | 0.10 |
   | `claude-haiku-5-5` | 0.10 | 0.50 | 0.125 | 0.01 |
   | `claude-haiku-4-5` | 1 | 5 | 1.25 | 0.10 |
   | `claude-opus-5-5` | 4 | 20 | 5 | 0.20 |

   `cost = input×in + cache_write×cw + cache_read×cr + output×out` (Anthropic tính `input_tokens` **không** gồm token cache). Model lạ (vd `mock`, `guardrail`, `keyword_fallback`) → chi phí 0 và đếm vào `unpriced_cases`. Giá theo `done.model` (model thật đã trả lời, có thể là model dự phòng), không theo model yêu cầu.
4. **`Report` thêm khối `perf`**:
   - `latency_ms` (count/min/p50/p90/p95/max) cho ca dataset, tính trên mọi ca có SSE 200; `ttft_ms` thêm `p90`.
   - Tổng và trung bình mỗi ca: input, output, cache write, cache read tokens; `cost_usd_micros` tổng và trung bình mỗi ca (tách dataset / injection).
   - `cache_read_ratio` = cache_read / (input + cache_write + cache_read).
   - `answer_cache_hits` (ca trả từ cache câu trả lời), `fallback_cases` (ca có `done.model` khác model yêu cầu và khác rỗng), `unpriced_cases`.
5. **Markdown summary** (`FormatMarkdownSummary`) thêm bảng "Hiệu năng & chi phí": TTFT p50/p90, latency p50/p90/p95, token trung bình/ca, chi phí tổng & trung bình/ca (USD, 4 chữ số thập phân khi in), cache read ratio, fallback, answer-cache hits.
6. Giữ nguyên ngữ nghĩa gate, baseline và chế độ mock. Không đổi `CheckGates`.
7. README: thêm mục ngắn cách đọc khối `perf` và lệnh chạy live so model (luôn kèm `--baseline= --history=`).

## Test bắt buộc

- Unit test tính chi phí: đủ 4 loại token, cache multipliers, model lạ → 0 + đếm `unpriced`.
- Unit test parse `done` từ chuỗi SSE mẫu có và không có 2 field cache.
- Unit test percentile p50/p90/p95 trên mẫu nhỏ có số ca chẵn/lẻ.

## Lệnh phải xanh

Swarm khác đang sửa `services/assistant/**` cùng lúc, nên mọi lệnh build/chạy eval thực hiện trên bản chụp `7611368e` + thư mục `evals/assistant` của bạn (tránh đọc code đang sửa dở):

```bash
cd /Users/Apple/Document/nexusmart
rm -rf /tmp/nm-r3a && mkdir -p /tmp/nm-r3a && git archive 7611368e | tar -x -C /tmp/nm-r3a
rsync -a --delete evals/assistant/ /tmp/nm-r3a/evals/assistant/
cd /tmp/nm-r3a/evals/assistant && gofmt -l . && go vet ./... && go test -race -count=1 ./...
go run ./cmd/evalrunner --mode=mock --history= --out=/tmp/nm-r3a/mock.json   # vẫn 102/102, ALL QUALITY GATES PASSED; có bảng "Hiệu năng & chi phí"
```

Chạy lại các lệnh trên mỗi lần sửa (rsync lại). Không chạy `--mode=anthropic` (manager tự chạy, tốn tiền thật). Không sửa `history.jsonl`. Ghi báo cáo ngắn vào `.agents/briefs/tro-ly-chat/report-r3a.md` (file mới; không sửa `report-a.md`, swarm khác đang ghi). Không commit.
