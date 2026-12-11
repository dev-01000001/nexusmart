# Swarm `obs` — AIOps bền vững + metrics web (09/12)

Đọc trước `.agents/briefs/tron-bo-0912/common.md`, `docs/adr/0007-observability-and-aiops-engine.md` (Phần C: `aiops_db` + bảng),
`services/payment/CLAUDE.md` (mẫu sqlx/migrate trong Rust). Bảng việc: `.runs/tron-bo-0912/uc-ai-ops.tsv` (UC-OPS01/02/03/06/07, AI13).

## Được sửa
`services/aiops/**`, `deploy/observability/**`, `web/src/app/api/metrics/**` (mới), `web/src/lib/server/metrics.ts` (mới), và DUY NHẤT một chỗ gọi
ghi metric trong `web/src/lib/server/gateway.ts` (hàm gọi gateway chung). Cấm sửa `docker-compose.yml`, `infra/**`, `deploy/helm/**`,
`.github/**`, `Makefile` (swarm `ops` sở hữu) — cần env/DB gì thì ghi vào báo cáo; swarm `ops` đã được giao sẵn: tạo DB `aiops_db` trong
init Postgres, thêm env aiops `AIOPS_DATABASE_URL`, `GRAFANA_URL` (mặc định `http://localhost:3400`), `ALERTMANAGER_URL`
(`http://alertmanager:9093`) vào compose + Helm. Code aiops phải đọc đúng các tên env đó.

## Việc (theo thứ tự)
1. OPS02/03/06 — lưu bền ở `aiops_db` theo ADR-0007: `sqlx` + `sqlx::migrate!` (thư mục `services/aiops/migrations/0001_…sql`), bảng tối thiểu
   `incidents`, `rca_reports` (kèm feedback đúng/sai), `deploy_events`, `maintenance_windows`. Thay các map/Vec trong RAM ở `engine.rs`
   (incident, RCA feedback, lịch sử deploy, bảo trì) bằng store. `AIOPS_DATABASE_URL` rỗng ⇒ giữ chế độ RAM như cũ (log cảnh báo) để dev/test không
   cần DB. Test store theo mẫu có sẵn của repo: test cần Postgres thật tự skip khi thiếu `TEST_AIOPS_DB_URL`; logic thuần có unit test thường.
2. OPS02 baseline: lúc khởi động nạp nền từ Prometheus `query_range` (số ngày `AIOPS_BASELINE_DAYS`, mặc định 3, bước theo `poll_interval`) thay vì
   chỉ cửa sổ RAM 10 phút; lỗi Prometheus ⇒ khởi động với nền rỗng + log. Test bằng server HTTP giả.
3. OPS03: `GET /api/v1/rca/accuracy` (tỷ lệ đúng/sai theo service, 30 ngày); OPS06: `POST /api/v1/deploys/{id}/mark-bad` (ghi incident gắn deploy).
   Bảo vệ bằng `AIOPS_API_TOKEN` như các endpoint ghi hiện có. Grafana link dùng `GRAFANA_URL`.
4. OPS01/OPS07 — metrics web: `web/src/lib/server/metrics.ts` giữ bộ đếm trong tiến trình (không thêm thư viện): số lời gọi gateway theo
   `method` + nhóm route (chuẩn hoá id/uuid/số thành `:id`) + nhóm mã trạng thái (2xx/4xx/5xx/error), histogram độ trễ (bucket cố định), cộng
   `process_resident_memory_bytes`, `process_uptime_seconds`. `GET /api/metrics` trả text Prometheus; CHỈ phục vụ khi request KHÔNG có header
   `cf-connecting-ip`/`x-forwarded-for` từ ngoài và địa chỉ nguồn thuộc mạng nội bộ (127.0.0.0/8, 10/8, 172.16/12, 192.168/16) hoặc có
   `Authorization: Bearer <METRICS_TOKEN>` khi env đặt; ngược lại 404. Hook: một lệnh ghi trong `gateway.ts` (không đổi hành vi). Test node.
   Thêm target `web:3300` path `/api/metrics` vào `deploy/observability/prometheus/prometheus.yml`, SLO availability/latency cho web trong
   `rules/slo.yml` (theo mẫu service khác), bỏ ngoại lệ web ở `check_slo_coverage.py`; cập nhật test Python/JS liên quan và chạy chúng.
5. AI13 (phần obs): panel xu hướng chất lượng theo `prompt_version`/`model` trong `deploy/observability/grafana/dashboards/assistant-llm-ops.json`
   dựa trên metric assistant hiện có (nếu chưa có metric theo nhãn đó: ghi tên metric + nhãn cần assistant phát vào báo cáo, không tự sửa assistant).

## Kiểm
`cd services/aiops && cargo fmt -- --check` (chỉ file sửa: `rustfmt --check <file>`), `cargo clippy -- -D warnings`, `cargo test`;
`python3 -I -m unittest` các test trong `deploy/observability/**`; `promtool check rules` nếu có trong PATH (không có thì ghi); `cd web && npx tsc
--noEmit -p .` (lệnh ngắn; nếu > 2 phút thì chạy `npx eslint` + `node --test` đích danh file), `npx prettier --check <file đã sửa>`.
