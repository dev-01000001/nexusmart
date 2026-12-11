# Swarm `ops` — CI/CD, K8s, sao lưu, chaos, compose (09/12)

Đọc trước `.agents/briefs/tron-bo-0912/common.md`, `docs/adr/0008-kubernetes-cicd-and-backup.md`, `docs/adr/0007-observability-and-aiops-engine.md`.
Bảng việc: `.runs/tron-bo-0912/uc-ai-ops.tsv` (UC-OPS01/05/06/08/09, AI13 phần CI).

## Được sửa
`.github/workflows/**`, `Makefile`, `deploy/k8s/**`, `deploy/helm/**`, `tools/chaos/**`, `tools/backup/**`, `infra/**`, `docker-compose.yml`,
`.env.example`, `tests/e2e/config.go`, `tests/e2e/01_health_test.go`. Cấm `services/**`, `web/**`, `deploy/observability/**` (swarm `obs`).
CI chỉ chạy tay: KHÔNG thêm trigger `push`/`pull_request`/`schedule` (AGENTS.md). Không chạy kubectl/helm install/k3d/docker thật; kiểm bằng
`helm lint`, `helm template`, `bash -n`, `shellcheck` (nếu có), unittest Python với runner giả.

## Việc (theo thứ tự)
1. Hạ tầng cho swarm `obs` (làm TRƯỚC): tạo DB `aiops_db` trong script init Postgres ở `infra/` (cùng kiểu 9 DB hiện có, idempotent); env aiops
   trong `docker-compose.yml` + `deploy/helm/aiops/values*.yaml`: `AIOPS_DATABASE_URL` (trỏ `aiops_db`), `GRAFANA_URL` mặc định
   `http://localhost:3400`, `ALERTMANAGER_URL` `http://alertmanager:9093`, `AIOPS_BASELINE_DAYS` 3; secret DB cho K8s trong `deploy/k8s/create-secrets.sh`
   (+ test). Không đưa giá trị khoá thật vào repo.
2. OPS01: `tests/e2e/config.go` `AllServices()` + probe ở `01_health_test.go` phủ thêm `search`, `chat`, `assistant`; `aiops` chỉ khi env
   `E2E_AIOPS_URL` đặt (profile obs không bật trong stack e2e). `Makefile`: target `test-py` chạy MỌI bộ unittest Python của repo
   (`deploy/observability`, `deploy/k8s`, `tools/chaos`, `tools/backup`, `tools/healthcheck`, `tools/catalog-gen` nếu có) bằng `python3 -I -m unittest`,
   và `make test` gọi `test-py`; CI job tương ứng.
3. OPS05: `ci.yml` job `detect-changes` (lọc theo đường dẫn bằng `git diff --name-only` trên `workflow_dispatch` input base, mặc định chạy đủ) để
   matrix chỉ build/test module đổi; `deploy.yml`: bước chạy tập con e2e trên staging sau deploy + bước kiểm error rate Prometheus sau deploy (cửa sổ
   5 phút, ngưỡng cấu hình) và job `eval-assistant` (AI13) trước promote.
4. OPS06: `deploy/k8s/scripts/rollback.sh` truy vấn Prometheus (error rate + p95) để tự rollback khi vượt ngưỡng sau deploy và xác nhận hồi phục;
   gọi `POST $AIOPS_URL/api/v1/deploys/{id}/mark-bad` (có `AIOPS_API_TOKEN`) khi rollback; test Python với Prometheus/AIOps giả.
5. OPS08: `tools/chaos`: cờ `--runtime docker|k8s`, adapter `k8s_ops.py` (kubectl delete pod, pod stress bộ nhớ trong namespace staging), giữ guard
   chặn production; unittest với runner giả; README bỏ tên cũ `nexus_ecom`.
6. OPS09: CloudNativePG theo ADR-0008 trong `deploy/k8s/cnpg/` (Cluster + ScheduledBackup + archive WAL liên tục lên S3/SeaweedFS + mẫu khôi phục
   PITR sang namespace `restore-drill`), `tools/backup/pitr-drill.sh`, 4 Secret còn thiếu trong `create-secrets.sh`, PVC backup, alert backup cũ
   > 24 h (ghi YAML rule vào `deploy/k8s/` nếu không được sửa `deploy/observability`; báo `obs`), test Python/`helm template` cho manifest.

## Kiểm
`make helm-lint` (hoặc `deploy/k8s/scripts/lint.sh`), `python3 -I -m unittest` các test đã thêm/sửa, `bash -n` mọi script sửa,
`docker compose config -q` (chỉ lệnh này của docker được phép, để kiểm cú pháp compose), `cd tests/e2e && go vet ./...`.
Báo cáo thêm: danh sách env mới trong compose và giá trị mặc định.
