# T18 — Gia cố hai cổng vận hành (v-13 phần `/readyz`, v-36)

Đọc `CHUNG.md` trước. Hai sửa một dòng, mỗi sửa một test.

## Được sửa
- `pkg/common/metrics/metrics.go` (và test cùng package).
- `web/src/lib/server/metrics.ts` (và test cùng thư mục; nếu đã có test của `isMetricsRequestAuthorized` thì thêm ca vào đó).

## Yêu cầu
1. `/readyz` (`metrics.go` khoảng dòng 168–176): khi chưa sẵn sàng, body không chứa `err.Error()` nữa, chỉ trả trạng thái chung (giữ HTTP 503 và các khoá JSON khác). Ghi lỗi chi tiết vào log bằng logger hiện có của package (nếu package không có logger thì dùng `slog` mặc định như các chỗ khác trong `pkg/common`).
2. `isMetricsRequestAuthorized` (`metrics.ts:343`): khi `METRICS_TOKEN` có giá trị, thiếu hoặc sai bearer thì trả `false` ngay, không rơi xuống nhánh kiểm IP. Khi `METRICS_TOKEN` rỗng, giữ nguyên hành vi hiện tại.
3. Kiểm `deploy/observability/prometheus/prometheus.yml`, `deploy/helm/web`, `docker-compose.yml`: nếu nơi nào đặt `METRICS_TOKEN` cho web mà job scrape không gửi bearer thì ghi vào báo cáo (không sửa).
4. Test: `/readyz` với hàm ready trả lỗi chứa chuỗi giả `dummy-secret-host:6379` → 503 và body không chứa chuỗi đó. Metrics: token đặt, `x-forwarded-for: 127.0.0.1`, bearer sai → `false`; bearer đúng → `true`; token rỗng + XFF nội bộ → `true` như cũ.
5. Chạy test của `pkg/common` và `npm run test:unit` phần liên quan. `pkg/common` được nhiều service dùng: chạy thêm `go build ./...` ở `services/gateway`.

Mã việc cho báo cáo: `t18-ops-endpoints`.
