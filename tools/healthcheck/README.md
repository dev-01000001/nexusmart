# Health-check production (`nexusmartai.store`)

`prod_healthcheck.py` (Python 3 stdlib) chạy một lượt, log JSON từng dòng ra stdout, thoát `0` khi khỏe / `1` khi lỗi:
- **HTTP ngoài** (timeout 15s, thử lại 1 lần): `GET /` phải 200; `GET /api/site-templates` phải 200 JSON với `source == "gateway"` và `templates` khác rỗng.
- **k3s cục bộ** (`--kubeconfig <file>`, prod dùng cách này): mọi Deployment/StatefulSet/DaemonSet ở `nexusmart-production` và `monitoring` phải đủ bản sẵn sàng, số lần container khởi động lại không tăng. Lỗi chỉ báo khi vẫn còn sau 60 giây, để một lần deploy không gây báo động giả.
- **Docker cục bộ** (khi không có `--kubeconfig`): `docker compose -p nexusmart-prod ps -a --format json` (chỉ xét container đã tạo) + `docker inspect -f '{{.RestartCount}} {{.State.Status}}'` — lỗi nếu không `running`, health `unhealthy`, hoặc `RestartCount` tăng so với lần trước (`~/.local/state/nm-prod-healthcheck.json`).
- **Đĩa**: dung lượng trống phân vùng chứa `--compose-dir` < `--min-free-gib` (mặc định 10 GiB; SeaweedFS ngừng upload dưới ~3,4 GiB).
- **Backup**: symlink `latest` trong `--backup-dir` (mặc định `~/nexusmart-prod-backups/daily`) phải tồn tại, trỏ tới thư mục snapshot `%Y%m%dT%H%M%SZ` (UTC) hợp lệ và không cũ quá `--max-backup-age-hours` (mặc định 26 giờ).
- **Cảnh báo**: email SMTP (STARTTLS cổng 587, SSL cổng 465) khi đổi trạng thái (khỏe↔hỏng) và nhắc lại mỗi 6 giờ khi vẫn hỏng; `--dry-run` không gửi thư và không ghi state.

## Route 1a đã chọn và bằng chứng
Chọn `GET /api/site-templates` (công khai trên host gốc, không cần cookie — không thuộc `BUYER_API_PREFIXES` tại `web/src/lib/site/host.ts:323-342`, đi qua `web/src/middleware.ts:313-316`):
- BFF gọi gateway không cache: `web/src/app/api/site-templates/route.ts:45-51` (`gw("/api/v1/site-templates", { auth: "none" })`, `cache: "no-store"` ở `web/src/lib/server/gateway.ts:283`).
- Gateway gọi `user` service: `services/gateway/internal/router/handlers_t.go:14,62-82` → `services/user/internal/service/site_templates.go:133-152` (truy vấn `user_db`).
- Khi khỏe: trả 200 với `source: "gateway"` (`route.ts:54-62`). Khi gateway hoặc `user`/`user_db` chết: `gw()` ném `GatewayError("unavailable")` (`gateway.ts:296`, `errors.ts:129,161`), route bắt và trả 200 với `source: "fallback"` (`route.ts:73-81`), hoặc mã khác 2xx nếu lỗi khác/web chết — phân biệt dứt khoát.

## Cấu hình cảnh báo (`<compose-dir>/.env`)
Chỉ đọc các khóa `SMTP_*` (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM`) và `HEALTHCHECK_*`:
- `HEALTHCHECK_ALERT_TO=ops@example.com,admin@example.com` (nhiều địa chỉ cách nhau dấu phẩy). Chưa đặt ⇒ chỉ in `ALERT (chưa cấu hình người nhận): …` ra stdout.

## Cài đặt systemd user timer (mỗi 5 phút)
```bash
mkdir -p ~/.config/systemd/user
cp ~/Document/nexusmart/tools/healthcheck/systemd/nm-prod-healthcheck.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now nm-prod-healthcheck.timer
loginctl enable-linger "$USER"
journalctl --user -u nm-prod-healthcheck.service -n 50 --no-pager
```

## Chạy thử & kiểm thử
```bash
/usr/bin/python3 -I tools/healthcheck/prod_healthcheck.py --dry-run
python3 -I -m unittest discover -s tools/healthcheck -p 'test_*.py' -v
```

## Giới hạn đã biết
Check chạy trên chính máy production nên **không thể phát hiện khi cả máy tắt hoặc mất mạng** — cần probe giám sát từ bên ngoài (việc của chủ dự án).
