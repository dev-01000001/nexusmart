# Ma trận luồng nhóm UC-OPS (Giám sát, AIOps, CI/CD, SLO, Chaos, Backup)

Nguồn đối chiếu: `docs/spec.md:101-109`, `docs/contracts.md`, `services/aiops/`, `services/gateway/`, `pkg/common/{telemetry,metrics,logger}`, `web/src/{instrumentation.ts,app/api/metrics,lib/server/metrics.ts}`, `deploy/{observability,helm,k8s}`, `infra/`, `.github/workflows/`, `tools/{chaos,backup}`, `tests/e2e/`, `tests/e2e-web/`.

---

## UC-OPS01 Xem dashboard giám sát
- Vai trò: DevOps
- Các bước trên UI: không có UI trong `web/` (mọi dashboard giám sát chạy trên Grafana ngoài ứng dụng tại `http://127.0.0.1:${GRAFANA_PORT:-3400}` khi bật `make obs-up`, `docker-compose.yml:1112-1138`). Trong Grafana: mở home dashboard `service-red-overview.json` (và 4 dashboard nghiệp vụ `flow-checkout.json`, `flow-payment.json`, `flow-flash-sale.json`, `assistant-llm-ops.json`), lọc `$service` xem HTTP/gRPC request rate, error rate, p95 latency, CPU, RAM; tra log Loki tại panel 16 hoặc Explore (`{service=~"$service"}` + `trace_id`); bấm DerivedField `TraceID` để nhảy sang Tempo xem trace xuyên service (`deploy/observability/grafana/provisioning/datasources/datasources.yml:24-52`).
- BFF + Gateway REST:
  - BFF `web`: `GET /api/metrics` (`web/src/app/api/metrics/route.ts:7-25`, bảo vệ bằng Bearer `METRICS_TOKEN` hoặc IP nội bộ trong `web/src/lib/server/metrics.ts:343-385`). Không có BFF/Gateway proxy cho Grafana/Prometheus/Loki/Tempo.
  - Gateway (`:8080`, `services/gateway/internal/router/router.go:119-123`) & 12 backend service (`:8081..8092`, `pkg/common/metrics/metrics.go:155-185`, `services/payment/src/http.rs:74-76`, `services/aiops/src/http.rs:26-28`): `GET /healthz`, `GET /readyz`, `GET /metrics`.
- RPC: không có RPC riêng. Cả 11 service gRPC gắn `telemetry.GRPCUnaryServerInterceptor` và `red.GRPCUnaryServerInterceptor` (`pkg/common/telemetry/telemetry.go:153-218`, `pkg/common/metrics/metrics.go:129-152`; Rust `payment` tại `services/payment/src/telemetry.rs:75`) để phát span OTLP sang `otel-collector:4317` → Tempo và ghi metric RED gRPC.
- Event NATS: không phát/tiêu thụ event riêng; mọi publisher/consumer truyền W3C `traceparent` trong header và `trace_id` trong JSON envelope (`pkg/common/telemetry/telemetry.go:97-120`, `docs/contracts.md:790`).
- Test phủ:
  - `tests/e2e/01_health_test.go:TestE2E_HealthAndObservability` (kiểm `/healthz`, `/readyz`, `X-Trace-Id`/`traceparent`, `/metrics` RED cho 12 service + `aiops` khi đặt `E2E_AIOPS_URL`), `tests/e2e/01_health_test.go:TestConfigAllServices`
  - `tests/e2e-web`: KHÔNG CÓ
  - *(Unit/config test ngoài e2e: `deploy/observability/prometheus/observability_config_test.py`, `prometheus_compose_ports_test.py`, `assistant_observability_test.py`, `web/src/app/api/metrics/route.test.mjs`, `web/src/lib/server/otel-tracing.test.mjs`)*
- Mức hiện thực: Đủ (đầy đủ 13 backend service + `web` xuất OTel trace/JSON log có `trace_id` đã che PII & secret/Prometheus RED; Grafana có 3 datasource liên kết `TraceID`, 5 dashboard cấu hình `noValue: "No data"` và alert `NexusMartServiceNoData` cho 14 service ở `deploy/observability/prometheus/rules/slo.yml:196-220`; lưu ý stack Prometheus/Loki/Promtail/Tempo/Grafana/cAdvisor mới đóng gói trong Compose profile `obs`, chưa có chart/manifest K8s trong `deploy/`).
- Nghi lỗi:
  - `infra/otel-collector-config.yaml:5-38` vs `docs/contracts.md:38`: `contracts.md` mô tả `otel-collector` có "Prometheus `/metrics` scraper for all 13 backend services (`8080..8092`)", nhưng config thực tế chỉ bật receiver `otlp` (Prometheus trực tiếp scrape 14 service tại `deploy/observability/prometheus/prometheus.yml:28-78`).
  - `deploy/observability/prometheus/prometheus.yml:85-96` và `deploy/observability/promtail/promtail-config.yaml:13-29`: trích nhãn `service` cho cAdvisor (CPU/RAM) và Promtail (Loki) dựa trên Docker Compose label `com.docker.compose.service` và project regex `nexusmart([-_].+)?`; không hoạt động nếu chạy K8s hoặc đổi tên Compose project ngoài mẫu này.

---

## UC-OPS02 Phát hiện bất thường và cảnh báo
- Vai trò: Hệ thống AIOps; DevOps (nhận cảnh báo)
- Các bước trên UI: không có UI trong `web/` (DevOps nhận cảnh báo qua Telegram hoặc kiểm tra mock store `GET /alerts` trên `telegram-relay` `:18099`, xem/quản lý silence trên Alertmanager `:9093`, và thao tác trực tiếp API nội bộ của `aiops` `:8092`).
- BFF + Gateway REST: Không có BFF hay Gateway route (`aiops` bind nội bộ `127.0.0.1:8092`, không proxy qua gateway, `docs/contracts.md:567-568`). HTTP nội bộ trên `aiops` (`services/aiops/src/http.rs:29-42`, yêu cầu Bearer `AIOPS_API_TOKEN` / `X-AIOps-Token`, riêng webhook dùng `AIOPS_ALERT_WEBHOOK_TOKEN`):
  - `POST /api/v1/scan` (quét thủ công ngoài vòng lặp nền `AIOPS_POLL_INTERVAL_SECS=10`, `services/aiops/src/engine.rs:151-175`)
  - `GET /api/v1/incidents`, `GET /api/v1/incidents/{id}`
  - `POST /api/v1/alerts/webhook` (nhận alert từ Alertmanager để tương quan vào incident đang mở, `services/aiops/src/engine.rs:1183-1297`)
  - `GET /api/v1/maintenance`, `POST /api/v1/maintenance` (tạm tắt cảnh báo theo service + đồng bộ tạo/xoá silence trên Alertmanager `POST /api/v2/silences` & `DELETE /api/v2/silence/{id}`, `services/aiops/src/engine.rs:901-1173`)
  - Trên `telegram-relay` (`deploy/observability/telegram-relay/server.mjs:301-419`): `POST /webhook`, `GET /alerts`, `GET /healthz`.
- RPC: không có (`aiops` là service HTTP thuần, không có protobuf, `docs/contracts.md:86`).
- Event NATS: không phát/tiêu thụ event NATS JetStream; `aiops` chỉ probe HTTP `NATS_MONITOR_URL` (`http://nats:8222/healthz`, `services/aiops/src/detector.rs:405-409,767-773`) và xuất gauge `nexusmart_dependency_up{dependency="nats"}`.
- Test phủ:
  - `tests/e2e`: KHÔNG CÓ
  - `tests/e2e-web`: KHÔNG CÓ
  - *(Integration/unit test ngoài e2e: `services/aiops/tests/ops_persistence_and_baseline_tests.rs`, `o2_alerts_and_maintenance_tests.rs`, `integration_tests.rs`; `deploy/observability/telegram-relay/server.test.mjs`)*
- Mức hiện thực: Một phần — đã có: nạp baseline nhiều ngày từ Prometheus `query_range` (`AIOPS_BASELINE_DAYS=3`, `detector.rs:265-360`), phát hiện bất thường bằng z-score + EWMA + ngưỡng cứng (`detector.rs:706-765`), gộp/khử trùng theo incident đang mở tránh alert storm (`engine.rs:234-283,315-336`), cửa sổ bảo trì đồng bộ Alertmanager silence (`engine.rs:901-981`), gửi cảnh báo Telegram kèm tên service và giá trị metric (`llm.rs:897-995`). Thiếu so với Luồng chính & Luồng ngoại lệ:
  - Ngoại lệ "Đang deploy hoặc bảo trì: tạm tắt cảnh báo cho service đó": `deploy/k8s/scripts/deploy.sh` chỉ gọi `POST /api/v1/deploys` sau rollout (`deploy.sh:374-376`), không gọi `POST /api/v1/maintenance` trước/trong khi deploy; `record_deploy()` (`engine.rs:748-764`) cũng không tự bật maintenance window.
  - Luồng chính bước 4 ("Alertmanager gửi cảnh báo qua Telegram"): khi `aiops` tự phát hiện bất thường và mở incident, `engine.rs:458-462` gửi thẳng tới `TELEGRAM_WEBHOOK_URL` (`telegram-relay`), bỏ qua Alertmanager (chỉ alert từ Prometheus rules đi qua Alertmanager → `telegram-relay` + `aiops`).
- Nghi lỗi:
  - `docs/contracts.md:26,32,568` lệch với code: dòng `26` ghi `aiops` là `In-memory`, dòng `32` ghi `postgres` chỉ có 9 DB (thiếu `aiops_db`), nhưng thực tế `infra/postgres/init-dbs.sql:14`, `docker-compose.yml:1149`, `services/aiops/migrations/0001_init.sql`, `services/aiops/src/store.rs:69-85` đã dùng PostgreSQL `aiops_db`; dòng `568` thiếu các route `GET/POST /api/v1/maintenance`, `GET /api/v1/rca/accuracy`, `POST /api/v1/deploys/{id}/mark-bad`.
  - `deploy/observability/alertmanager/alertmanager.yml:36-38`: hardcode `credentials: "dev-only-aiops-api-token"` cho webhook gửi tới `aiops`; khi đổi `AIOPS_API_TOKEN`/`AIOPS_ALERT_WEBHOOK_TOKEN` ở production (`services/aiops/src/config.rs:275-281`), Alertmanager sẽ nhận `401 Unauthorized` nếu không thay file config bằng secret mount.
  - `services/aiops/src/http.rs:180-210`: `/readyz` gọi `engine.check_ready()` (`engine.rs:144-148`, kiểm cả `aiops_db` ping và Prometheus), nhưng khi `aiops_db` lỗi vẫn log `"prometheus unreachable"` và trả `{"prometheus":{"reachable":false}}`.
  - `deploy/k8s/create-secrets.sh:427-432` vs `services/aiops/src/config.rs:353` & `deploy/helm/aiops/values.yaml:101-118`: `nexusmart-aiops-secret` nạp `TELEGRAM_BOT_TOKEN` & `TELEGRAM_CHAT_ID` dù `aiops` không đọc 2 biến này (chỉ đọc `TELEGRAM_WEBHOOK_URL`/`TELEGRAM_RELAY_URL`), trong khi `values.yaml` không cấu hình `TELEGRAM_WEBHOOK_URL`.

---

## UC-OPS03 Phân tích nguyên nhân gốc
- Vai trò: Hệ thống AIOps; DevOps
- Các bước trên UI: không có UI trong `web/` (DevOps đọc kết quả RCA, mở link Grafana Explore Loki/Tempo, và gửi đánh giá đúng/sai qua API HTTP nội bộ của `aiops` `:8092`).
- BFF + Gateway REST: Không có BFF hay Gateway route. HTTP nội bộ trên `aiops` (`services/aiops/src/http.rs:29-33`):
  - `GET /api/v1/incidents`, `GET /api/v1/incidents/{id}` (trả `rca`, `rca_error`, `context` gồm log/trace/deploy thô đã che PII, `rca.loki_url`, `rca.tempo_url`, `feedback`)
  - `POST /api/v1/incidents/{id}/feedback` (`{"correct": bool, "note": string}`, lưu vào `rca_reports` trong `aiops_db` và audit log, `services/aiops/src/engine.rs:613-635`)
  - `GET /api/v1/rca/accuracy?days=&service=` (tính tỷ lệ RCA đúng theo cửa sổ ngày và theo service, `services/aiops/src/http.rs:283-297`, `store.rs:263-304`)
- RPC: không có.
- Event NATS: không có.
- Test phủ:
  - `tests/e2e`: KHÔNG CÓ
  - `tests/e2e-web`: KHÔNG CÓ
  - *(Integration/unit test ngoài e2e: `services/aiops/tests/ops03_rca_links_and_tempo_tests.rs`, `ops_persistence_and_baseline_tests.rs`, `integration_tests.rs`; unit test trong `services/aiops/src/context.rs` & `llm.rs`)*
- Mức hiện thực: Đủ — đã hiện thực đầy đủ 5 bước Luồng chính, 2 Luồng ngoại lệ và Hậu điều kiện: gom log lỗi Loki (5 phút, tối đa 30 dòng, `context.rs:251-311`), trace chậm Tempo lọc `resource.service.name` (`>= 200ms`, tối đa 10 trace, `context.rs:313-356`), deploy trong 30 phút (`context.rs:214-219`) và metric; rút gọn & che PII/secret kỹ trước khi lưu và gửi LLM (`context.rs:17-133`, `llm.rs:754`); gọi LLM (`AnthropicProvider` có budget/cache/retry/CB + prompt framing chống injection, hoặc `MockRcaProvider`, `llm.rs:55-858`); đính kèm `rca` + deep link Grafana Explore `loki_url`/`tempo_url` vào incident (`engine.rs:488-506`, `context.rs:369-427`); nhận feedback đúng/sai từ DevOps (`engine.rs:613-641`); đánh dấu `insufficient_data: true` khi thiếu bằng chứng (`llm.rs:509-529`); giữ nguyên `context` thô và `rca_error` khi LLM lỗi hoặc vượt ngân sách (`engine.rs:309,507-517`).
- Nghi lỗi:
  - `services/aiops/src/config.rs:232`, `docker-compose.yml:1167`, `deploy/helm/aiops/values.yaml:111`: giá trị mặc định `LLM_MODEL="claude-opus-5-5"` không phải model ID hợp lệ của Anthropic Messages API; nếu bật `LLM_MODE=anthropic` mà không override `LLM_MODEL` sẽ bị upstream trả lỗi 404.
  - `docs/contracts.md:568`: chưa ghi nhận endpoint `GET /api/v1/rca/accuracy`.

---

## UC-OPS04 Tự khắc phục sự cố
- Vai trò: Hệ thống AIOps; DevOps (phê duyệt)
- Các bước trên UI: không có UI trong `web/` (DevOps phê duyệt/thực thi qua `POST /api/v1/incidents/{id}/remediate` và kiểm tra audit log qua `GET /api/v1/audit` trên `aiops` `:8092`).
- BFF + Gateway REST: Không có BFF hay Gateway route. HTTP nội bộ trên `aiops` (`services/aiops/src/http.rs:32,37`):
  - `POST /api/v1/incidents/{id}/remediate` (`{"action":"restart"|"scale","replicas"?:1..10,"service"?:string}`, `http.rs:308-382`)
  - `GET /api/v1/audit?service=&outcome=` (`http.rs:509-519`)
- RPC: không có (`aiops` gọi trực tiếp Docker Engine API qua Unix socket/HTTP hoặc Kubernetes REST API `/apis/apps/v1/namespaces/{ns}/deployments/{svc}` & `/scale` trong `services/aiops/src/adapter.rs:124-436`).
- Event NATS: không có.
- Test phủ:
  - `tests/e2e`: KHÔNG CÓ
  - `tests/e2e-web`: KHÔNG CÓ
  - *(Integration/unit test ngoài e2e: `services/aiops/src/remediator.rs` unit tests, `services/aiops/src/adapter.rs` unit tests, `services/aiops/tests/integration_tests.rs`)*
- Mức hiện thực: Một phần *(mức ưu tiên Thấp trong `docs/spec.md:104`)* — đã có: ánh xạ RCA sang đề xuất runbook `restart`/`scale` (`llm.rs:219-225,436-442,462-468,495-502`), phê duyệt tay hoặc tự chạy khi `AIOPS_AUTO_REMEDIATE=true` & `AIOPS_DRY_RUN=false` (`engine.rs:339-447`), kiểm tra allowlist hành động/service/phạm vi incident/chặn auto scale-down (`remediator.rs:236-335`, `engine.rs:370-431`), giới hạn số lần/giờ theo service & toàn cục (`remediator.rs:380-416`), gọi Kubernetes API hoặc Docker API (`adapter.rs:124-436`), ghi audit log (`remediator.rs:119-145`). Thiếu so với Luồng chính, Luồng ngoại lệ & Hậu điều kiện:
  - Bước 5 Luồng chính ("Kiểm tra metric sau 5 phút và ghi kết quả") & Ngoại lệ 1 ("Không cải thiện sau hành động: dừng lại và chuyển cho DevOps"): chưa có tác vụ kiểm tra lại metric sau 5 phút kể từ khi remediation chạy và chưa có cơ chế leo thang (đánh dấu escalated / gửi cảnh báo Telegram riêng cho DevOps khi hành động không hiệu quả; hiện chỉ có `evaluate_auto_resolve` đóng incident sau 2 lần poll khoẻ ở `engine.rs:520-567`).
  - Audit log (`remediator.rs:96`, `VecDeque` tối đa 500 bản ghi) và bộ đếm giới hạn mỗi giờ (`remediator.rs:95`) chỉ lưu trong RAM, không có bảng tương ứng trong `services/aiops/migrations/0001_init.sql` nên bị mất khi pod `aiops` khởi động lại.
- Nghi lỗi:
  - `deploy/helm/aiops/values.yaml:14-18`, `deploy/k8s/create-secrets.sh:427-432`, và toàn bộ `deploy/`: Helm chart `aiops` đặt `automountServiceAccountToken: false`, `create-secrets.sh` không cấp `KUBE_TOKEN`, và không có manifest Kubernetes `Role`/`RoleBinding` nào cấp quyền `patch` trên `deployments` và `deployments/scale`. Khi chạy live với `AIOPS_ADAPTER=kubernetes`, `KubernetesAdapter::resolve_token()` (`services/aiops/src/adapter.rs:264-275`) sẽ lỗi `MissingToken` (hoặc `403 Forbidden`).
  - `deploy/helm/aiops/values.yaml:101-118` (cũng như `values-staging.yaml`, `values-production.yaml`): không truyền biến `KUBE_NAMESPACE`; `services/aiops/src/config.rs:252` mặc định `kube_namespace = "default"`, lệch với namespace thực tế `nexusmart-staging` / `nexusmart-production` (`deploy/k8s/scripts/deploy.sh:36`), khiến `KubernetesAdapter` gọi sai namespace (`404 Not Found`).

---

## UC-OPS05 Triển khai tự động qua CI/CD
- Vai trò: DevOps; lập trình viên
- Các bước trên UI: không có UI trong `web/` (chạy & duyệt trên GitHub Actions UI / `gh workflow run`, phê duyệt thủ công qua GitHub Environment `production`, xem lịch sử phát hành qua `helm history` và annotation trên Grafana).
- BFF + Gateway REST: Không có BFF hay Gateway route triển khai. Script trong pipeline gọi:
  - Gateway: `GET /healthz`, `GET /readyz`, `GET /api/v1/categories` (`deploy/k8s/scripts/smoke-test.sh:95-97`)
  - AIOps nội bộ: `POST /api/v1/deploys` (`deploy/k8s/scripts/deploy.sh:273-292`)
  - Grafana HTTP API: `POST /api/annotations` (`deploy/k8s/scripts/grafana-annotate.sh:40-53`)
- RPC: không có.
- Event NATS: không có.
- Test phủ:
  - `tests/e2e/01_health_test.go:TestE2E_HealthAndObservability` (CD staging chạy mặc định subtest `TestE2E_HealthAndObservability/Gateway_TraceIDHeader`, `.github/workflows/deploy.yml:52,382-399`)
  - `tests/e2e-web`: KHÔNG CÓ
  - *(Unit/script test ngoài e2e: `deploy/k8s/scripts/cicd_and_helm_test.py`, `detect_changes_and_cd_gates_test.py`, `f18_f21_deploy_rollback_test.py`, `rollback_and_deploy_test.py`, `deploy/k8s/create_secrets_test.py`, `deploy/k8s/tron_bo_0912_infra_test.py`)*
- Mức hiện thực: Một phần — đã có: lọc module thay đổi (`deploy/k8s/scripts/detect-changes.py`), lint/unit test/build image/Trivy image & IaC scan/`govulncheck`/`cargo audit`/`npm audit` (`.github/workflows/ci.yml`, `security.yml`), deploy staging bằng `helm upgrade --install --atomic --wait` với rolling update `maxUnavailable: 0` + readiness/liveness probe giữ bản cũ khi lỗi (`deploy/k8s/scripts/deploy.sh:329-377`, `deploy/helm/gateway/values.yaml:44-69`), smoke test + E2E subset staging + cổng Prometheus 5 phút (`deploy.yml:368-438`), đánh dấu bản phát hành trên Grafana (`grafana-annotate.sh`), duyệt thủ công qua GitHub Environment `production` trước khi deploy production (`deploy.yml:450-573`). Thiếu / lệch so với đặc tả:
  - Trigger tự động khi merge nhánh chính: theo quy tắc tiết kiệm quota ở `AGENTS.md`, cả 3 workflow (`ci.yml:6-7`, `deploy.yml:5-6`, `security.yml:5-6`) chỉ hỗ trợ chạy tay `workflow_dispatch`, không tự chạy khi `push`/`pull_request`.
  - Tách rời CI và CD: `.github/workflows/deploy.yml` chạy `validate` (Helm/SLO) + scan dependency/image + `eval-assistant`, nhưng không chạy lại job lint & unit test Go/Rust/Web (chỉ nằm trong `ci.yml` riêng) trước khi build & deploy.
  - Cổng integration test staging mặc định (`deploy.yml:52`) chỉ chạy 1 subtest `Gateway_TraceIDHeader` thay vì bộ integration test rộng hơn.
- Nghi lỗi:
  - `.github/workflows/ci.yml:196` vs `.github/workflows/deploy.yml:133`: CI cài `kubeconform v0.8.0` trong khi CD cài `kubeconform v0.6.7` (lệch phiên bản kiểm chứng manifest giữa CI và CD).
  - `deploy/observability/grafana/dashboards/*.json`: cả 5 dashboard JSON không định nghĩa tường minh `annotations.list` lọc tag `deploy`/`nexusmart` khớp với `deploy/k8s/scripts/grafana-annotate.sh:34` (phụ thuộc annotation mặc định toàn cục của Grafana).

---

## UC-OPS06 Rollback bản phát hành lỗi
- Vai trò: DevOps; hệ thống AIOps
- Các bước trên UI: không có UI trong `web/` (DevOps chạy `make rollback SERVICE=<svc> [REV=<r>]` / `./deploy/k8s/scripts/rollback.sh` hoặc pipeline CD tự chạy `rollback.sh --auto-on-metrics`).
- BFF + Gateway REST: Không có BFF hay Gateway route. HTTP nội bộ trên `aiops` (`services/aiops/src/http.rs:35-36`):
  - `GET /api/v1/deploys?service=` & `POST /api/v1/deploys` (lưu lịch sử phát hành kèm `has_db_migration`)
  - `POST /api/v1/deploys/{id}/mark-bad` (đánh dấu `marked_bad=true` và tạo incident `category="bad_release"` gắn `deploy_id`, `services/aiops/src/engine.rs:772-895`)
- RPC: không có.
- Event NATS: không có.
- Test phủ:
  - `tests/e2e`: KHÔNG CÓ
  - `tests/e2e-web`: KHÔNG CÓ
  - *(Unit/script/integration test ngoài e2e: `deploy/k8s/scripts/rollback_and_deploy_test.py`, `rollback_prometheus_aiops_test.py`, `f18_f21_deploy_rollback_test.py`; `services/aiops/tests/ops_persistence_and_baseline_tests.rs:test_ops06_mark_deploy_bad_creates_linked_incident_idempotent_and_auth`)*
- Mức hiện thực: Một phần — đã có: AIOps đối chiếu sự cố với lịch sử deploy 15 phút (`context.rs:214-219`, `llm.rs:331-396`, gắn `post_deploy_regression` và cảnh báo chặn auto-rollback nếu `has_db_migration=true`), rollback 1 lệnh hoặc tự động theo ngưỡng Prometheus 5 phút (`rollback.sh --auto-on-metrics`, `deploy.yml:416-438,541-563`), chặn rollback tự động khi revision có annotation `migration-breaking=true` (`deploy.sh:344-350`, `rollback.sh:740-758`, pre-flight toàn bộ service trước khi mutate để tránh split-brain), `helm rollback` + `kubectl rollout status` (`rollback.sh:818-825`), kiểm tra hồi phục qua smoke test + Prometheus (`rollback.sh:835-849`), đánh dấu bản lỗi và ghi incident vào AIOps (`rollback.sh:487-562,830-832`). Thiếu so với Luồng ngoại lệ:
  - Ngoại lệ "Rollback không cải thiện: nguyên nhân nằm ở chỗ khác, tiếp tục điều tra (UC-OPS03)": `verify_prometheus_recovery` (`rollback.sh:564-596,848`) chỉ thoát mã `1` với thông báo lỗi, không tự gọi `POST /api/v1/scan` hay kích hoạt điều tra RCA (UC-OPS03) trên AIOps.
- Nghi lỗi:
  - `deploy/k8s/scripts/rollback.sh:395-396`: câu PromQL `err_q` và `p95_q` gộp vế HTTP và vế gRPC bằng toán tử `or`. Vì cả 11 service gRPC backend (`user`, `product`, `cart`, `promotion`, `order`, `payment`, `shipping`, `notification`, `search`, `chat`, `assistant`) đều gắn `red.HTTPMiddleware()` / `red_metrics_middleware` lên cổng HTTP ops (`/healthz`, `/readyz`, `/metrics`, vd `services/order/cmd/server/main.go:154-156`, `services/payment/src/http.rs:94-97`), nhãn `{service="<svc>"}` luôn có mặt ở vế HTTP với độ trễ vài mili-giây. Trong PromQL, `A or B` loại bỏ mọi series bên `B` trùng nhãn với `A`, khiến `p95_q` bỏ qua hoàn toàn độ trễ gRPC của cả 11 service backend (và `err_q` bỏ qua lỗi gRPC nếu series HTTP 5xx của service đó đang tồn tại).
  - `deploy/k8s/scripts/deploy.sh:163-222,344-350`: mọi thay đổi file trong `*/migrations/*` đều bị gắn `nexusmart.io/migration-breaking=true`, không phân biệt migration tương thích ngược (additive) với migration phá vỡ.
  - `docs/contracts.md:568`: chưa liệt kê endpoint `POST /api/v1/deploys/{id}/mark-bad`.

---

## UC-OPS07 Định nghĩa SLO và ngưỡng cảnh báo
- Vai trò: DevOps
- Các bước trên UI: không có UI cấu hình SLO trong `web/`; xem error budget còn lại và burn rate trong Grafana dashboard `service-red-overview.json` (panel 4, 6, 7 tại `http://127.0.0.1:${GRAFANA_PORT:-3400}`, `deploy/observability/grafana/dashboards/service-red-overview.json:150-302`).
- BFF + Gateway REST: Không có BFF hay Gateway route quản trị SLO (chỉ có `GET /metrics` trên 13 backend service và `GET /api/metrics` trên `web` xuất dữ liệu nguồn).
- RPC: không có.
- Event NATS: không có.
- Test phủ:
  - `tests/e2e`: KHÔNG CÓ
  - `tests/e2e-web`: KHÔNG CÓ
  - *(Unit/rule test ngoài e2e: `deploy/observability/prometheus/slo_rules.test.mjs`, `check_slo_coverage_test.py`, `observability_config_test.py`)*
- Mức hiện thực: Đủ — đã hiện thực đầy đủ 5 bước Luồng chính, 2 Luồng ngoại lệ và Hậu điều kiện: định nghĩa recording rule RED + availability SLO 99,5% / 30 ngày (`error budget = 0.005`) + cảnh báo multi-window burn rate (`NexusMartSLOFastBurn` 14.4x trên 5m & 1h, `NexusMartSLOSlowBurn` 6x trên 30m & 6h) + ngưỡng độ trễ p95 cho toàn bộ 14 service (`deploy/observability/prometheus/rules/slo.yml:8-275`, kèm rule AI Assistant ở `rules/assistant.yml` và backup ở `rules/backup.yml`); lưu rule dạng code trong repo; dashboard Grafana hiển thị error budget còn lại & burn rate (`service-red-overview.json` panel 4, 6, 7); kiểm tra phủ SLO cho service mới trong cả CI và CD bằng `deploy/observability/prometheus/check_slo_coverage.py` + `promtool check rules` (`.github/workflows/ci.yml:347-352`, `.github/workflows/deploy.yml:169-176`).
- Nghi lỗi:
  - `deploy/observability/prometheus/rules/slo.yml:233-275`: p95 latency mới có alert ngưỡng tĩnh (`> 0.3s/0.5s/1.0s` trong `1m`), chưa có recording rule tính error budget cho SLO độ trễ (chỉ availability có error budget 30 ngày).
  - `deploy/observability/prometheus/check_slo_coverage.py:165-192`: chỉ kiểm tra sự hiện diện tên service trong alert latency, `NexusMartServiceNoData` và `prometheus.yml`, không kiểm tra service mới có thực sự xuất metric `http_requests_total`/`grpc_requests_total` cho availability SLO hay không.

---

## UC-OPS08 Tiêm lỗi có chủ đích để kiểm chứng AIOps
- Vai trò: DevOps
- Các bước trên UI: không có UI trong `web/` (chạy CLI `make chaos` / `./tools/chaos/run.sh` / `python3 tools/chaos/run_chaos.py [--runtime docker|k8s]`, xuất báo cáo JSON & bảng Markdown `.runs/chaos-results.{json,md}`).
- BFF + Gateway REST: Không có BFF route. Harness bắn tải nền qua Gateway & ops endpoint (`GET /api/v1/orders`, `GET /api/v1/flash-sales`, `GET /api/v1/vouchers?sales_channel=MARKETPLACE`, `GET /healthz`, `GET /readyz`, `tools/chaos/scenarios.py:201,239,357-368,419-427,494-496,572,652`) và gọi HTTP nội bộ trên `aiops` (`tools/chaos/aiops_client.py:98-156`):
  - `GET /healthz`
  - `POST /api/v1/scan`
  - `GET /api/v1/incidents`
- RPC: không có.
- Event NATS: không phát/tiêu thụ event nghiệp vụ; kịch bản `nats-outage` tắt container/pod `nats` để kiểm chứng phát hiện mất broker (`tools/chaos/scenarios.py:474-525`).
- Test phủ:
  - `tests/e2e`: KHÔNG CÓ
  - `tests/e2e-web`: KHÔNG CÓ
  - *(Unit/integration test ngoài e2e: `tools/chaos/test_chaos.py`, `test_chaos_o4.py`, `test_chaos_k8s.py`, `test_chaos_k8s_ops08.py`; `services/aiops/tests/integration_tests.rs:test_full_chaos_scenarios_end_to_end_with_mock_stack`)*
- Mức hiện thực: Đủ — đã hiện thực đầy đủ 5 bước Luồng chính, 2 Luồng ngoại lệ và Hậu điều kiện: 6 kịch bản (`slow-payment`, `stop-order`, `promotion-db-error`, `nats-outage`, `search-high-cpu`, `memory-pressure`, `tools/chaos/scenarios.py:149-696`) hỗ trợ cả Docker Compose (`docker_ops.py`) và Kubernetes staging (`k8s_ops.py`); có `LoadGenerator` tạo tải nền (`aiops_client.py:469-544`), khóa `.runs/stack.lock` và trap khôi phục idempotent (`run_chaos.py:364-404`), đo thời gian phát hiện `< 120s`, đánh giá độ chính xác RCA (`>= 4/5`), đo thời gian hồi phục, tổng hợp JSON & bảng Markdown (`tools/chaos/report.py:47-202`), ghi nhận bỏ sót (exit `2` nếu không đạt gate); có chốt chặn production `check_production_guard` từ chối thoát mã `3` khi `APP_ENV`/compose project/kube context/namespace là production (`run_chaos.py:104-124,631-643`).
- Nghi lỗi:
  - `tools/chaos/run_chaos.py:144` & `tools/chaos/scenarios.py:43`: fallback mặc định `GATEWAY_PORT` là `"28080"` thay vì `"8080"` theo `docker-compose.yml` và `docs/contracts.md:14` (gây kết nối sai cổng khi chạy `--runtime k8s` hoặc ngoài Docker discovery mà không đặt `GATEWAY_URL`/`GATEWAY_PORT`).
  - `tools/chaos/scenarios.py:409`: `PromotionDbErrorScenario.prepare()` hardcode `self.runtime.target_mode = "live_container"` ngay cả khi `--runtime k8s` (không nhất quán với `SlowPaymentScenario`/`StopOrderScenario`/`NatsOutageScenario` đặt `"k8s_pod"`).
  - `tools/chaos/scenarios.py:611-664`: kịch bản `memory-pressure` luôn tạo container/pod stand-in `e-test-memory` gắn nhãn `service=cart` thay vì ép bộ nhớ trực tiếp trên container `cart` thật (cố ý để tránh OOM kill container thật, cần ghi chú khi đọc báo cáo).

---

## UC-OPS09 Sao lưu và khôi phục cơ sở dữ liệu
- Vai trò: DevOps
- Các bước trên UI: không có UI trong `web/` (vận hành bằng cron/K8s CronJob/CloudNativePG `ScheduledBackup` và CLI `make backup`, `make restore-drill`, `tools/backup/pitr-drill.sh`).
- BFF + Gateway REST: Không có BFF hay Gateway route (`tools/backup/backup.sh:109-173` có thể gửi webhook JSON định dạng Alertmanager tới `BACKUP_ALERT_WEBHOOK_URL` / `telegram-relay` khi lỗi backup).
- RPC: không có.
- Event NATS: không có.
- Test phủ:
  - `tests/e2e`: KHÔNG CÓ
  - `tests/e2e-web`: KHÔNG CÓ
  - *(Unit/manifest test ngoài e2e: `tools/backup/backup_test.py`, `backup_alerts_and_cronjob_test.py`, `deploy/k8s/cnpg_and_backup_test.py`, `deploy/observability/prometheus/backup_rules_test.py`)*
- Mức hiện thực: Đủ — đã hiện thực đầy đủ 5 bước Luồng chính, 2 Luồng ngoại lệ và Hậu điều kiện:
  - Sao lưu hằng ngày & lưu WAL liên tục: `tools/backup/daily-backup.cron:19`, `tools/backup/k8s-cronjob.yaml:20` (02:00 UTC, MVCC snapshot tự khám phá mọi DB gồm `aiops_db` + `search_db` + media SeaweedFS) và CloudNativePG `deploy/k8s/cnpg/cluster.yaml:43-86` (`archive_timeout: 300s`, `barmanObjectStore` nén gzip + AES256, `retentionPolicy: 14d`) + `deploy/k8s/cnpg/scheduled-backup.yaml` (`0 0 2 * * *`).
  - Mã hoá & đẩy lên object storage S3/SeaweedFS: AES-256-CBC (PBKDF2 600.000 iter) + Encrypt-then-MAC HMAC-SHA256 + `SHA256SUMS` (`tools/backup/backup.sh:776-839`, `k8s-cronjob.yaml:262-316`).
  - Kiểm tra bản sao lưu & cảnh báo khi thất bại: `backup.sh --verify` + webhook lỗi `notify_backup_failure` (`backup.sh:109-182,395-397`) + 4 Prometheus alert rules (`NexusMartPostgresBackupFailed`, `NexusMartPostgresBackupStale`, `NexusMartCnpgBackupStale`, `NexusMartCnpgWalArchivingFailing` trong `deploy/observability/prometheus/rules/backup.yml:5-63`).
  - Diễn tập khôi phục định kỳ sang môi trường riêng & đo thời gian khôi phục thực tế: `tools/backup/restore-drill.sh` (hằng tuần ở `daily-backup.cron:22`, dựng container cô lập `f-test-restore-pg`, xác thực HMAC/SHA256SUMS, khôi phục và so khớp 100% số dòng từng bảng với `manifest.tsv`, in `total_drill_time`/`RESTORE_S`) và `tools/backup/pitr-drill.sh` + `deploy/k8s/cnpg/pitr-restore-template.yaml` (PITR từ WAL vào namespace cô lập `restore-drill`, chặn prod/staging, ghi `RTO_SECONDS` ra stdout & JSON `--report-file`).
- Nghi lỗi:
  - `tools/backup/k8s-cronjob.yaml:156-328`: script nhúng trong K8s CronJob không có cơ chế gửi webhook `BACKUP_ALERT_WEBHOOK_URL` như `tools/backup/backup.sh:109-182` (phụ thuộc hoàn toàn vào Prometheus + `kube-state-metrics` cho `kube_job_status_failed` / `kube_cronjob_status_last_successful_time`).
  - `deploy/observability/prometheus/rules/backup.yml:5-63` vs `deploy/observability/prometheus/prometheus.yml`: cả 4 alert backup dùng metric K8s (`kube_job_*`, `kube_cronjob_*`, `cnpg_*`) không được scrape trong cấu hình Prometheus Compose mặc định, nên môi trường Compose không tự kích hoạt 4 alert này (phải dựa vào `BACKUP_ALERT_WEBHOOK_URL`).
  - `tools/backup/backup.sh:786-834`: khi bật `--encrypt-key-file` + `--upload-s3`, script chỉ mã hoá bản tạm tải lên S3 mà vẫn giữ nguyên thư mục dump plaintext `${BACKUP_DIR}/${TIMESTAMP}` trên đĩa cục bộ (khác với `tools/backup/k8s-cronjob.yaml:281-282,318-323` xoá plaintext ngay sau khi mã hoá).

---

## Bảng tóm tắt

| UC | Vai trò | Route UI chính | Service | e2e | e2e-web | Mức hiện thực |
| --- | --- | --- | --- | --- | --- | --- |
| UC-OPS01 | DevOps | không có UI (Grafana `:3400`) | Tất cả 13 backend + web, monitoring stack | `01_health_test.go:TestE2E_HealthAndObservability`, `TestConfigAllServices` | KHÔNG CÓ | Đủ |
| UC-OPS02 | Hệ thống AIOps; DevOps | không có UI (Telegram / AIOps `:8092`) | `aiops`, monitoring stack | KHÔNG CÓ | KHÔNG CÓ | Một phần |
| UC-OPS03 | Hệ thống AIOps; DevOps | không có UI (AIOps `:8092` + Grafana Explore) | `aiops`, monitoring stack | KHÔNG CÓ | KHÔNG CÓ | Đủ |
| UC-OPS04 | Hệ thống AIOps; DevOps | không có UI (AIOps `:8092`) | `aiops`, Kubernetes / Docker | KHÔNG CÓ | KHÔNG CÓ | Một phần |
| UC-OPS05 | DevOps; lập trình viên | không có UI (GitHub Actions + Grafana) | Tất cả 14 service, CI/CD | `01_health_test.go:TestE2E_HealthAndObservability` *(subset staging)* | KHÔNG CÓ | Một phần |
| UC-OPS06 | DevOps; hệ thống AIOps | không có UI (CLI `rollback.sh` + AIOps `:8092`) | Tất cả 14 service, `aiops` | KHÔNG CÓ | KHÔNG CÓ | Một phần |
| UC-OPS07 | DevOps | không có UI (Grafana `:3400`) | Monitoring stack + 14 service | KHÔNG CÓ | KHÔNG CÓ | Đủ |
| UC-OPS08 | DevOps | không có UI (CLI `tools/chaos`) | `aiops`, monitoring stack, `tools/chaos` | KHÔNG CÓ | KHÔNG CÓ | Đủ |
| UC-OPS09 | DevOps | không có UI (CLI/CronJob `tools/backup` + CNPG) | Tất cả service có DB, `tools/backup`, CNPG | KHÔNG CÓ | KHÔNG CÓ | Đủ |
