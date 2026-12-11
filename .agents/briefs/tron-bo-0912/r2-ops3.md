# Swarm `ops3` — OPS01, OPS07, OPS09, OPS08, env cho AI11/AI13

## Được sửa
`deploy/**`, `.github/workflows/**`, `tools/chaos/**`, `docker-compose.yml`, `.env.example`, `Makefile`, `docs/DEPLOY_NOTES_TRON_BO_0912.md`.
Cấm: `services/**`, `web/**`, `pkg/**`, `tools/import-vn-wards/**`. Lệnh docker được phép duy nhất: `docker compose config -q`.

## Việc (theo thứ tự)
1. **OPS01/OPS07 (NGHI LỖI)**: `deploy/observability/prometheus/prometheus.yml:71` scrape `web:3300` nhưng container web nghe `PORT=3000`
   (`docker-compose.yml:862,882`; 3300 chỉ là cổng host) ⇒ `up{service="web"}==0`, báo động giả `NexusMartServiceDown`, mất SLO web. Sửa thành
   `web:3000`, thêm test Python khớp cổng scrape với cổng container trong compose (đặt cạnh test observability có sẵn). Web phải có
   `METRICS_TOKEN` hoặc scrape từ mạng nội bộ: kiểm route `web/src/app/api/metrics/route.ts` (chỉ đọc) cho Prometheus trong compose có đi qua
   được không (không có `cf-connecting-ip`, XFF nội bộ); nếu cần token thì cấu hình `authorization` trong scrape job qua file/env, không hard-code.
   `deploy/helm/web/values.yaml:52-54`: `metrics.enabled: true`, `metrics.path: "/api/metrics"` (đối chiếu template). `.github/workflows/deploy.yml`
   job validate: thêm `promtool check rules deploy/observability/prometheus/rules/*.yml`, `node --test deploy/observability/prometheus/slo_rules.test.mjs`,
   `python3 deploy/observability/prometheus/check_slo_coverage.py` (cùng cách ci.yml đang làm). Không thêm trigger mới cho workflow (chỉ
   `workflow_dispatch`, AGENTS.md mục CI). Không gắn OpenTelemetry SDK vào web (ngoài phạm vi vòng này).
2. **OPS09**: `.github/workflows/deploy.yml:98-113` thêm target `pg-backup` (`tools/backup/Dockerfile`) và `cnpg-postgres`
   (`deploy/k8s/cnpg/Dockerfile.pg16-pgvector`) vào build/scan/push; `deploy/k8s/scripts/detect-changes.py` thêm `cnpg-postgres` + nhánh
   `deploy/k8s/cnpg/`; test của detect-changes cập nhật.
3. **OPS08**: `tools/chaos/k8s_ops.py:185-204` kịch bản `slow-payment` ở `--runtime k8s` là no-op. Làm cách tối thiểu có thật: tiêm trễ bằng
   `tc netem` qua `kubectl debug`/ephemeral container với `NET_ADMIN` nếu được, nếu không thì scale có điều kiện hoặc báo lỗi rõ "không hỗ trợ"
   (không được trả True giả). `exec_psql` hỗ trợ Pod CNPG (`nexusmart-postgres-1`, cờ chọn pod). Test unit bằng mock subprocess theo mẫu sẵn.
   Không chạy chaos thật.
4. **Env AI11/AI13**: swarm `svc4` chuyển assistant sang embedder dùng chung (env giống search: `EMBEDDING_MODE` mặc định `mock`,
   `EMBEDDING_API_KEY` (Secret), `EMBEDDING_MODEL`, `EMBEDDING_URL`, `EMBEDDING_DIM` — đối chiếu tên trong khối env của service `search` ở
   compose/Helm) và đóng gói `evals/assistant/history.jsonl` vào image tại `/app/evals/history.jsonl`. Đặt các env đó cho `assistant` ở compose,
   Helm (Secret cho key), `.env.example`, `create-secrets.sh` nếu cần; `ASSISTANT_EVAL_HISTORY_PATH=/app/evals/history.jsonl` mặc định. Bỏ env
   chết `EMBED_MODE`/`VOYAGE_*` của assistant nếu có trong compose/Helm. Cập nhật bảng env ở `docs/DEPLOY_NOTES_TRON_BO_0912.md`.

## Kiểm (dán output)
`docker compose config -q` và `docker compose --env-file .env.example config -q` · `make helm-lint` · `PATH=/opt/homebrew/bin:$PATH make test-py` ·
`node --test deploy/observability/prometheus/slo_rules.test.mjs` · `/opt/homebrew/bin/python3 -I -m unittest <test chaos/detect-changes>`.
