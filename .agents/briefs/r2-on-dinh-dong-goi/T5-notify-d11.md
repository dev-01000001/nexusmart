# T5 — L-18 (P1) Web Push mất khi SMTP thử lại, D11 (assistant gọi ListBannedKeywords)

Đọc `CHUNG.md` trước.

## Được sửa
- `services/notification/internal/service/notification.go`: **chỉ điều kiện ở khoảng dòng 498.** Phiên 5 đang sửa chữ và phần chọn người nhận trong file này, không đụng chỗ nào khác. Test đặt trong file test mới.
- `pkg/common/auth/auth.go` (dòng 128), `pkg/common/auth/grpc_trust_test.go` (khoảng dòng 236), `pkg/common/auth/review_r3_uca15_test.go`
- `docker-compose.yml`: chỉ khối service `assistant`
- `deploy/k8s/create-secrets.sh` và `deploy/helm/assistant/`: chỉ khi các service khác có mục tương ứng

## L-18
Tình huống:
1. Lần xử lý đầu, notification ghi in-app, gửi SMTP lỗi, xoá `processed_events` để NATS gửi lại.
2. Lần gửi lại: in-app đã có (`insertedNotif=false`), email gửi thành công.
3. Push bị bỏ vì điều kiện `!pushAlreadySent && (insertedNotif || !shouldSendInApp(...))`.

Việc chống gửi trùng push đã có riêng (`sentPushDedupKey`). Sửa điều kiện để lần gửi lại vẫn gửi push đúng 1 lần.

Test:
- Lần 1: SMTP lỗi, push chưa gửi.
- Lần 2 cùng `event_id`: push gửi đúng 1 lần.
- Lần 3: không gửi thêm.

## D11
Assistant cần lấy danh sách từ cấm từ `ProductService/ListBannedKeywords` bằng token service. Hiện chỉ `chat-service` được gọi (`auth.go:128`). Phiên 2 đã viết client phía assistant.
- Thêm `"assistant-service"` vào allowlist của RPC này. Cập nhật `expectedServiceAllowlist` trong `grpc_trust_test.go`.
- Thêm ca test trong `review_r3_uca15_test.go`: token assistant-service được gọi, token order-service vẫn bị từ chối.
- Trong `docker-compose.yml`, service `assistant` nhận `SERVICE_JWT_PRIVATE_KEY: ${ASSISTANT_SERVICE_JWT_PRIVATE_KEY:?ASSISTANT_SERVICE_JWT_PRIVATE_KEY is required}`, theo mẫu của chat ở khoảng dòng 725. `.env.example:103` đã có biến này.
- Kiểm xem khối ở khoảng dòng 958-965 (service nào nhận đủ khoá) có cần thêm khoá assistant không. Chỉ thêm khi service đó thật sự ký token cho assistant.
- Helm và `create-secrets.sh`: làm theo đúng cách chat-service đang làm.
- Kiểm tra: `cd pkg/common && go test -race ./auth/...`. Chạy `docker compose config -q` **chỉ với `--env-file .env.example`**: lệnh này không khởi động container, được phép.

Mã việc cho báo cáo: `t5-notify-d11`.
