#!/usr/bin/env bash
# Dựng 7 container SSE chạy nền dùng chung cho MCP Postgres chỉ đọc thay vì chạy stdio theo từng phiên.
# Dạng stdio (`docker run -i --rm`) bị rò container khi Claude Code tắt hoặc MCP ngắt kết nối vì
# Python (PID 1) trong container không nhận tín hiệu khi tiến trình CLI docker thoát.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="$REPO_ROOT/.env"

IMAGE="crystaldba/postgres-mcp"
ALL_TARGETS=(user product promotion order payment shipping notification)

declare -A DB_PORTS=(
  [user]=8101
  [product]=8102
  [promotion]=8103
  [order]=8104
  [payment]=8105
  [shipping]=8106
  [notification]=8107
)

read_dotenv_var() {
  local key="$1"
  [[ -f "$ENV_FILE" && -r "$ENV_FILE" ]] || return 0

  local line val
  line="$(grep -E "^[[:space:]]*${key}=" "$ENV_FILE" | tail -n 1 || true)"
  [[ -n "$line" ]] || return 0

  val="${line#*=}"
  val="${val%$'\r'}"
  if (( ${#val} >= 2 )); then
    if [[ ( "${val:0:1}" == '"' && "${val: -1}" == '"' ) || ( "${val:0:1}" == "'" && "${val: -1}" == "'" ) ]]; then
      val="${val:1:${#val}-2}"
    fi
  fi
  printf '%s' "$val"
}

resolve_var() {
  local key="$1"
  local default="$2"
  local val="${!key:-}"
  if [[ -n "$val" ]]; then
    printf '%s' "$val"
    return 0
  fi

  val="$(read_dotenv_var "$key")"
  if [[ -n "$val" ]]; then
    printf '%s' "$val"
    return 0
  fi

  printf '%s' "$default"
}

is_container_matching() {
  local container="$1"
  local dsn="$2"
  local port="$3"

  local meta
  meta="$(docker inspect -f '{{.State.Status}}|{{.Config.Image}}|{{.HostConfig.NetworkMode}}|{{.HostConfig.RestartPolicy.Name}}' "$container" 2>/dev/null)" || return 1
  if [[ "$meta" != "running|${IMAGE}|host|unless-stopped" ]]; then
    return 1
  fi

  local actual_cmd expected_cmd
  actual_cmd="$(docker inspect -f '{{range .Config.Cmd}}{{println .}}{{end}}' "$container" 2>/dev/null)" || return 1
  expected_cmd="$(printf '%s\n' \
    "--access-mode=restricted" \
    "--transport=sse" \
    "--sse-host=127.0.0.1" \
    "--sse-port=${port}")"
  if [[ "$actual_cmd" != "$expected_cmd" ]]; then
    return 1
  fi

  local actual_env
  actual_env="$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$container" 2>/dev/null)" || return 1
  grep -Fxq -- "DATABASE_URI=${dsn}" <<<"$actual_env"
}

targets=()
if (( $# == 0 )); then
  targets=("${ALL_TARGETS[@]}")
else
  declare -A seen=()
  for arg in "$@"; do
    if [[ ! "$arg" =~ ^[a-z]+$ ]] || [[ -z "${DB_PORTS[$arg]+x}" ]]; then
      echo "Lỗi: tên DB không hợp lệ '${arg}' (hợp lệ: ${ALL_TARGETS[*]})." >&2
      exit 1
    fi
    if [[ -z "${seen[$arg]+x}" ]]; then
      targets+=("$arg")
      seen[$arg]=1
    fi
  done
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "Lỗi: không tìm thấy lệnh docker trong PATH." >&2
  exit 1
fi

if ! docker info >/dev/null 2>&1; then
  echo "Lỗi: Docker daemon chưa chạy hoặc không truy cập được." >&2
  exit 1
fi

pg_user="$(resolve_var POSTGRES_USER nexusmart)"
pg_pass="$(resolve_var POSTGRES_PASSWORD nexusmart_dev_password)"
pg_port="$(resolve_var POSTGRES_PORT 5432)"

rc=0
for target in "${targets[@]}"; do
  port="${DB_PORTS[$target]}"
  db="${target}_db"
  container="nexusmart-mcp-pg-${target}"
  # Bỏ qua POSTGRES_HOST từ .env ("postgres" của compose không phân giải được trên --network=host).
  dsn="postgresql://${pg_user}:${pg_pass}@127.0.0.1:${pg_port}/${db}"

  if is_container_matching "$container" "$dsn" "$port"; then
    echo "  = ${container} đã chạy trên :${port}"
    continue
  fi

  if docker inspect "$container" >/dev/null 2>&1; then
    if ! docker rm -f "$container" >/dev/null; then
      echo "  ! không xoá được container cũ ${container}" >&2
      rc=1
      continue
    fi
  fi

  # Bắt buộc --sse-host=127.0.0.1: với --network=host, 0.0.0.0 sẽ mở quyền đọc mọi DB ra LAN/Tailscale.
  if ! DATABASE_URI="$dsn" docker run -d \
    --name "$container" \
    --restart unless-stopped \
    --network=host \
    -e DATABASE_URI \
    "$IMAGE" \
    --access-mode=restricted \
    --transport=sse \
    --sse-host=127.0.0.1 \
    --sse-port="$port" >/dev/null; then
    echo "  ! ${container} không khởi chạy được" >&2
    rc=1
    continue
  fi

  # Chờ bằng log thay vì curl vì endpoint /sse giữ kết nối mở mãi nên curl luôn timeout.
  started=0
  died=0
  logs=""
  for ((i = 0; i <= 40; i++)); do
    state="$(docker inspect -f '{{.State.Status}}|{{.RestartCount}}' "$container" 2>/dev/null || true)"
    if [[ "$state" != "running|0" ]]; then
      died=1
      break
    fi
    logs="$(docker logs "$container" 2>&1 || true)"
    if grep -Fq "Application startup complete" <<<"$logs"; then
      started=1
      break
    fi
    if (( i < 40 )); then
      sleep 0.5
    fi
  done

  if (( died == 1 )); then
    echo "  ! ${container} dừng sớm khi khởi động — xem: docker logs ${container}" >&2
    rc=1
  elif (( started == 0 )); then
    echo "  ! ${container} chưa sẵn sàng sau 20s — xem: docker logs ${container}" >&2
    rc=1
  elif grep -Fq "Successfully connected to database" <<<"$logs"; then
    echo "  + ${container} nghe trên 127.0.0.1:${port}, đã nối DB"
  else
    echo "  ! ${container} nghe trên 127.0.0.1:${port} nhưng chưa nối được DB — xem: docker logs ${container}" >&2
    rc=1
  fi
done

exit "$rc"
