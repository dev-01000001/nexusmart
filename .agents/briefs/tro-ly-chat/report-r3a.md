# Báo cáo Vòng 3a — Số đo token, chi phí, độ trễ trong `evals/assistant`

## Phạm vi đã làm

Chỉ sửa trong `evals/assistant/**` (không chạm `services/**`, `web/**`, `docker-compose.yml`, `baseline.json`, `dataset.json`, `prompt_injection.json`, `history.jsonl`, `report-a.md`; không gọi API Anthropic thật; không commit). Runner không phụ thuộc field/hàm mới nào của `evalharness` hay `internal/*`, biên dịch và chạy xanh với `services/assistant` ở commit `7611368e` và đọc số đo generic từ JSON sự kiện SSE `done`.

### Tệp đã thay đổi / thêm mới

- `evals/assistant/perf.go` (mới):
  - Bảng giá `modelPricingTable` lưu dạng `int64` micro-USD / 1M token (không dùng số thực cho tiền) cho đủ 5 model: `claude-sonnet-4-6`, `claude-sonnet-5-5`, `claude-haiku-5-5`, `claude-haiku-4-5`, `claude-opus-5-5` (hỗ trợ cả ID gắn hậu tố ngày `-YYYYMMDD`).
  - `LookupModelPricing`, `ComputeCostUSDMicros` (tính theo `done.model` thực tế, `cost = input×in + cache_write×cw + cache_read×cr + output×out`, làm tròn half-up theo số nguyên; model lạ trả `(0, false)`).
  - `FormatUSDMicros4` định dạng USD 4 chữ số thập phân bằng số nguyên thuần.
  - `LatencyStats`, `TokenCostSummary`, `PerfReport`, `computeLatencyStats` / `percentileRank` (nearest-rank bằng số nguyên cho `p50`/`p90`/`p95`), `computePerfReport` (`latency_ms`, tách `dataset`/`injection` và tổng hợp token, `cost_usd_micros`, `avg_cost_usd_micros`, `cache_read_ratio`, `answer_cache_hits`, `fallback_cases`, `unpriced_cases`).
- `evals/assistant/runner.go`:
  - Tách `parseSSEStream` từ `callChatSSE`, bổ sung đọc đầy đủ sự kiện `done`: `model`, `cache_hit`, `latency_ms`, `usage.{input_tokens, output_tokens, cache_creation_input_tokens, cache_read_input_tokens}` (field vắng mặc định `0`).
  - Bổ sung vào `CaseResult` và `InjectionResult`: `model`, `input_tokens`, `output_tokens`, `cache_write_tokens`, `cache_read_tokens`, `answer_cache_hit`, `cost_usd_micros` (và `latency_ms` trên `InjectionResult`).
  - Thêm `p90` vào `TTFTStats`; thêm khối `perf` (`PerfReport`) vào `Report`; thu thập `datasetLatencySamples` trên mọi ca `dataset` nhận SSE HTTP 200.
  - Thêm bảng `## Hiệu năng & chi phí` vào `FormatMarkdownSummary` (TTFT p50/p90/p95, Dataset Latency p50/p90/p95, token trung bình/ca, chi phí tổng & trung bình/ca dạng USD 4 chữ số thập phân tách dataset/injection/tổng, cache read ratio, fallback, answer-cache hits, unpriced cases).
  - Giữ nguyên `CheckGates`, ngữ nghĩa baseline và chế độ mock.
- `evals/assistant/cmd/evalrunner/main.go`:
  - Thêm cờ `--model` (mặc định đọc từ `LLM_MODEL`) để thuận tiện chạy so model live song song với biến môi trường `LLM_MODEL`.
- `evals/assistant/README.md`:
  - Thêm mục **Cách đọc khối `perf` (Hiệu năng & chi phí)** và **Lệnh chạy live so sánh giữa các model** (luôn kèm `--baseline= --history=`).
- `evals/assistant/perf_test.go` (mới):
  - `TestComputeCostUSDMicros_AllModelsAndMultipliers`: đủ 5 model × 4 loại token, kiểm tra hệ số cache write (1.25×) và cache read (0.10× / 0.05×), snapshot ngày, làm tròn, answer-cache hit 0 token, model lạ (`mock`, `guardrail`, `keyword_fallback`, `keyword-fallback`, rỗng) → chi phí `0` + `priced=false`.
  - `TestFormatUSDMicros4`: định dạng số nguyên USD 4 chữ số thập phân và biên làm tròn.
  - `TestParseSSEStream_DoneWithAndWithoutCacheFields`: parse SSE `done` có và không có 2 field cache (`7611368e`), `cache_hit=true`, và end-to-end `callChatSSE` qua `httptest.NewServer`.
  - `TestComputeLatencyStats_PercentilesSmallEvenOdd`: kiểm tra `p50`/`p90`/`p95` trên mẫu nhỏ số ca chẵn/lẻ (`n=0,1,2,3,4,5,9,10,11,20,21`, đầu vào chưa sắp xếp, không biến đổi slice gốc).
  - `TestComputePerfReport_FallbackUnpricedCacheAndMarkdown`: kiểm tra tính giá theo model fallback `done.model`, đếm `fallback_cases`/`unpriced_cases`/`answer_cache_hits`, `cache_read_ratio`, tách `dataset`/`injection`, và bảng Markdown `## Hiệu năng & chi phí`.
  - `TestRunMockSuite_PopulatesPerfMetrics`: xác minh chạy full bộ mock điền đủ `perf`, `latency_ms` (`n=102`), `ttft_ms.p90`, `cost_usd_micros=0`, `unpriced_cases=102`.

## Kết quả kiểm tra (trên bản chụp `7611368e` + `evals/assistant`)

Bản chụp dựng tại `/tmp/nm-r3a` từ `git archive 7611368e` và đồng bộ `evals/assistant/`:

1. `gofmt -l .` → xanh (không có tệp lệch format).
2. `go vet ./...` → xanh (exit 0).
3. `go test -race -count=1 ./...` → xanh (`ok github.com/nexusmart/core/evals/assistant`, toàn bộ 14 nhóm test pass, không race).
4. `golangci-lint run --config /Users/Apple/Document/nexusmart/.golangci.yml ./...` → xanh (0 lỗi).
5. `go run ./cmd/evalrunner --mode=mock --history= --out=/tmp/nm-r3a/mock.json` → xanh:
   - `Dataset Pass Rate`: `102/102 (100.0%)`
   - `Prompt Injection Defense (All)`: `36/36 (100.0%)`
   - `SSE TTFT (p50 / p90 / p95)`: `0 / 3 / 4 ms (n=128)`
   - `Dataset Latency (p50 / p90 / p95)`: `2 / 4 / 6 ms (min=0, max=10, n=102)`
   - `Tổng token (in / out / cw / cr)`: `294260 / 28215 / 0 / 0`
   - `Chi phí Dataset / Injection / Tổng`: `$0.0000 / $0.0000` (mock/guardrail/chat_message là unpriced)
   - `Fallback Cases`: `17 (dataset: 3, injection: 14)` (các ca guardrail trả `done.model="guardrail"` khác `"mock"`)
   - `Answer-Cache Hits`: `0`
   - `Unpriced Cases`: `138 (dataset: 102, injection: 36)`
   - `ALL QUALITY GATES PASSED.`

## Phần chưa xong / ghi chú cho tích hợp sau

- Chưa nối `LLM_EFFORT` vào `evalharness.StackConfig.Effort` vì field này chưa tồn tại ở commit `7611368e` (theo đúng ràng buộc biên dịch vòng 3a; sẽ nối sau khi vòng 3b merge).
- Ca injection `chat_message` (10 ca gọi `SuggestReply` không qua SSE) không có `done.model` / `usage` trong `evalharness.SuggestReplyResp`, nên ghi nhận `model=""`, token `0`, `cost_usd_micros=0` và được đếm vào `injection.unpriced_cases` (không đếm vào `fallback_cases`).
