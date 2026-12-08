# Swarm `ops` — giám sát, AIOps, CI/CD, chaos, backup (UC-OPS mức Cao)

Luật chung: `.agents/briefs/dem-0812/common.md`. Đọc `docs/adr/0008*` trước khi đụng Helm/ingress.

## Được sửa
`deploy/**`, `infra/**`, `tools/chaos/**`, `tools/backup/**`, `services/aiops/**`, `.github/**`, `docs/DEMO.md`, `docs/adr/**` (chỉ khi
ADR yêu cầu ghi chú). KHÔNG sửa `docker-compose.yml` (của `plat` — cần đổi thì ghi báo cáo), `services/**` khác, `web/**`.
CI giữ `workflow_dispatch` (không thêm trigger push/PR/schedule).
Tên project compose thật: `nexusmart` (mặc định), stack audit `nexusmart-audit`, prod `nexusmart-prod` — không hardcode, đọc từ biến
(`COMPOSE_PROJECT_NAME`) với mặc định `nexusmart`.

Bảng thiếu: `.runs/kiem-tra-0812/uc-ai-ops.tsv`. Mỗi mục: bước 0 xác nhận còn lỗi.

## O1 — UC-OPS01 (NGHI LỖI): số liệu nhân đôi + lọc cứng `nexus_ecom`
(1) `infra/otel-collector-config.yaml:12-33,46-59` + `deploy/observability/prometheus/prometheus.yml:23-70` scrape 13 service trực tiếp VÀ qua
`otel-collector:8889`; panel `service-red-overview.json:305,323,341,359,395` và 3 dashboard `flow-*.json` không lọc `job` ⇒ x2. Chọn MỘT nguồn
(đơn giản nhất: lọc `job="nexusmart-services"` trong mọi truy vấn dashboard/rule, hoặc bỏ đường trùng) và sửa nhất quán cả `slo.yml`/alert rule.
(2) `prometheus.yml:78-80`, `deploy/observability/promtail/promtail-config.yaml:17-19` lọc `regex: nexus_ecom` ⇒ CPU/RAM/Loki rỗng: đổi sang nhãn
compose project động. (3) Ngoại lệ "service không gửi dữ liệu: đánh dấu no data và cảnh báo": thêm alert `absent()`/`up==0` theo service và
`noValue` trên panel. Kiểm bằng `promtool check config/rules` nếu có (hoặc `docker run prom/prometheus promtool` KHÔNG được — chỉ kiểm tĩnh bằng
script có sẵn trong repo nếu có, không chạy docker).

## O2 — UC-OPS02 (NGHI LỖI)
(1) `services/aiops/src/engine.rs:738-810` bảo trì chỉ lưu RAM, không tạo silence Alertmanager (`/api/v2/silences`) ⇒ vẫn bắn Telegram lúc bảo
trì: tạo/xoá silence theo service khi bật/tắt bảo trì (có timeout + retry theo luật gọi ngoài). (2) `detector.rs:211-219` thiếu lọc job như O1.
(3) `deploy/helm/aiops/values-production.yaml:2` `replicaCount: 2` với state trong RAM ⇒ split-brain: đặt 1 (kèm chú thích lý do) hoặc leader
election — chọn 1. (4) Telegram (`llm.rs:857-895`) đính kèm giá trị metric cụ thể. Test Rust cho (1)(2)(4).

## O3 — UC-OPS05 (NGHI LỖI): pipeline phải dừng khi quét lỗ hổng fail
`.github/workflows/ci.yml:265` `docker-build` không `needs` các job quét (govulncheck/cargo audit/npm audit ở `security.yml` hoặc ci) ⇒ đưa quét vào
cùng workflow hoặc gọi lại (`workflow_call`) và cho `docker-build`/deploy phụ thuộc. Job web thêm `npm run test:unit`. `deploy.yml:182-305`: thêm
bước smoke/integration test sau deploy staging (gọi `/healthz` + một luồng đọc), bước dừng nếu fail, và annotation Grafana khi deploy (API Grafana,
token qua secret). Ingress: 14 chart dùng `ingress-nginx` EOL trái `docs/adr/0008*:18,79` — làm theo đúng hướng ADR đã chọn (đọc ADR), áp cho
mọi chart, `make helm-lint` (= `deploy/k8s/scripts/lint.sh`) phải xanh.

## O4 — UC-OPS08 (NGHI LỖI): chaos
(1) `tools/chaos/run_chaos.py:526-537` không chặn production: từ chối chạy khi `APP_ENV=production`/project compose là `nexusmart-prod`/context
k8s production, trừ cờ xác nhận rõ ràng — mặc định chặn. (2) bỏ hardcode `nexus_ecom` ở `run_chaos.py:505-508`, `docker_ops.py:81-82`,
`scenarios.py:47`, `tools/chaos/test_chaos.py`. (3) `docs/DEMO.md:174` cờ `--scenarios` sai (code nhận `--scenario`, `run_chaos.py:412`).
(4) thêm kịch bản làm đầy bộ nhớ (giới hạn an toàn, tự dọn). `python3 -m unittest tools/chaos/test_chaos.py` xanh.

## O5 — UC-OPS09 (Trung bình) phần nhanh
`tools/backup/backup.sh:12`, `daily-backup.cron:14` hardcode `nexus_ecom-postgres-1`; backup bỏ sót `search_db` (container `search-postgres`);
`restore-drill.sh` chưa giải mã/tải từ S3. Sửa hardcode + thêm search_db. PITR/CNPG: ghi "ngoài đợt này" trừ khi ADR đã chốt và làm nhanh được.

## O6 — Dashboard + alert cho trợ lý AI (UC-AI14 hậu điều kiện)
Thêm dashboard Grafana cho 6 metric `assistant_*` (đọc tên metric trong `services/assistant` bằng rg) và alert chi phí/token theo ngày.

## Kiểm trước khi báo xong
`cd services/aiops && cargo fmt --all -- --check && cargo clippy --all-targets -- -D warnings && cargo test`; `bash deploy/k8s/scripts/lint.sh`
(nếu thiếu công cụ thì ghi rõ); `python3 -m unittest` cho chaos; YAML hợp lệ (`python3 -c 'import yaml,sys; …'`). JSON dashboard hợp lệ.
