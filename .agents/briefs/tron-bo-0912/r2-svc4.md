# Swarm `svc4` — A06, B16, AI11, AI13, SHIP01 (backend)

## Được sửa
`services/user/**`, `services/promotion/**`, `services/assistant/**` (kể cả `Dockerfile`), `services/shipping/**`,
`tools/import-vn-wards/**`, `evals/assistant/**`.
Cấm: `web/**`, `deploy/**`, `docker-compose.yml` (swarm `ops3` đặt env), `services/order|payment|notification|gateway/**`, `proto/**`,
`docs/contracts.md` (swarm `money` là người duy nhất sửa; cần đổi câu nào trong contracts thì ghi nguyên văn câu mới vào báo cáo),
`services/search/**`, `pkg/**`, `go.mod`/`go.sum` (không thêm phụ thuộc).

## Việc (theo thứ tự)
1. **A06 (NGHI LỖI)**: `services/user/internal/service/stats.go:17,64-66` chặn cứng 366 ngày; gateway `handleAdminReports`/`handleAdminReportsExport`
   gọi bắt buộc `User.GetPlatformUserStats` ⇒ mọi báo cáo admin > 366 ngày (preset "3 năm") trả 400. Nâng lên 1825 ngày cho khớp order/product,
   sửa test liên quan. (Contracts đã ghi 1.825 ngày cho admin reports.)
2. **B16 (NGHI LỖI)**: `services/promotion/internal/lua/flash_queue_atomic.lua:44-50` trả `ALREADY_ADMITTED` không kèm token, `flash_queue.go:152-160`
   trả `ADMITTED` với `admission_token=""` ⇒ người mua đã được vào bấm Mua lần 2 trong 120 giây bị báo "chưa mở". Sửa: ở `mode=="join"` khi còn
   admission hợp lệ, ghi hash token MỚI vào khoá admit, GIỮ NGUYÊN PTTL (`SET ... KEEPTTL` hoặc `PX <pttl>`), trả token mới; `status` giữ nguyên
   không cấp token. Token cũ hết hiệu lực (dùng một lần, gắn user + flash sale như cũ). Test Lua trên Redis thật theo mẫu `flash_queue_test.go`.
3. **AI11**: `EMBED_MODE`/`VOYAGE_*` trong `services/assistant/internal/config/config.go` là config chết; `policy/rag.go:223,363` luôn dùng
   `HashEmbed256`. Search có adapter OpenAI ở `services/search/internal/embedder` nhưng nó dính config synonyms của search và gobreaker (assistant
   không có) ⇒ KHÔNG chuyển/import chéo. Viết trong `services/assistant/internal/policy/` một adapter tối thiểu gọi API embeddings kiểu OpenAI
   (`POST {url}/embeddings`), cùng hình dạng search (`Embed`, `Dim`, `Mode`), dùng lại cơ chế timeout/retry/breaker mà assistant ĐANG dùng cho
   lời gọi LLM (không thêm phụ thuộc). Env giống search (đọc tên thật trong `services/search/config` hoặc `cmd`): `EMBEDDING_MODE` mặc định
   `mock` (= `HashEmbed256` hiện tại, không đổi kết quả eval), `EMBEDDING_API_KEY`, `EMBEDDING_MODEL`, `EMBEDDING_URL`, `EMBEDDING_DIM`; mode
   `openai` thiếu key ⇒ không khởi động. Bỏ config chết `EMBED_MODE`/`VOYAGE_*`. Test bằng `httptest` (đúng, lỗi 5xx, timeout). Báo tên env
   cuối cùng để `ops3`/manager nối compose/Helm.
4. **AI13**: Panel 14 Grafana (`deploy/observability/grafana/dashboards/assistant-llm-ops.json:358-366`) truy vấn `assistant_eval_pass_rate` và
   `assistant_eval_grounded_rate` nhưng không ai xuất. Xuất 2 gauge (nhãn `prompt_version`, `model`) từ bản ghi mới nhất trong
   `ASSISTANT_EVAL_HISTORY_PATH` (đọc lúc khởi động + khi tải lại quality stats, dùng lại parser của `quality_stats.go`). Đóng gói
   `evals/assistant/history.jsonl` vào image assistant (`services/assistant/Dockerfile`, context root repo) tại `/app/evals/history.jsonl` và
   mặc định code đọc đường dẫn đó khi env rỗng nhưng file tồn tại. Báo đường dẫn để `ops3` đặt env.
5. **SHIP01**: GHN chỉ có 20/3.321 phường ánh xạ cứng (`tools/import-vn-wards/import_vn_wards.py:37-58`), `services/shipping/internal/carrier/ghn.go`
   trả `ErrMissingGHNMapping` cho phần còn lại kể cả khi có `GHN_TOKEN`. Làm cách đơn giản nhất đủ dùng: trong `ghn.go`, khi thiếu ánh xạ mà có
   token, tra GHN Master Data (`/shiip/public-api/master-data/district`, `/ward?district_id=`) theo tên tỉnh/phường cũ (mã `legacy_*` đã có trên
   địa chỉ), cache trong bộ nhớ có TTL, timeout/retry/breaker như các lời gọi GHN khác; không tìm thấy ⇒ lỗi rõ như cũ. Không token/mode mock ⇒
   hành vi cũ. Test bằng `httptest` giả GHN (khớp, không khớp, GHN lỗi). Không gọi mạng thật.

## Kiểm (dán output)
Từng module đã sửa: `gofmt -l .` rỗng, `golangci-lint run ./...`, `go test -race -count=1 ./...` (lệnh dài thì chạy theo gói). `pkg/common` và
`services/search` cũng phải xanh sau khi chuyển embedder. Python: `/opt/homebrew/bin/python3 -I -m unittest <file test>` nếu sửa tool.
