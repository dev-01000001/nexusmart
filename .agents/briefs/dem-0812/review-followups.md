# Việc tiếp theo từ review commit thai (`.runs/dem-0812/review-thai.md`) — giao khi swarm sở hữu xong vòng đầu

## ai (services/assistant)
- (Cao) `internal/service/stream_redactor.go:74-97` drain() ghi `filtered` (đã có `[REDACTED]`) ngược vào buffer ⇒ phần đuôi secret (JWT signature,
  mật khẩu DSN) không còn khớp regex và bị phát ra. Giữ buffer thô cho tới ký tự ngắt token; test stream chunk 3–6 ký tự cho JWT/DSN/sk-ant.
- (Cao) `migrations/embed.go:22-33` unlock advisory lock không timeout và trả conn còn giữ lock về pool khi unlock lỗi: làm như
  `services/user/internal/db/migrate.go:55-57` (timeout + đóng conn khi unlock lỗi).
- (Thấp) `internal/httpserver/server.go:287-300` XFF toàn IP private ⇒ lấy phần tử trái (client tự chèn): fallback IP phải nhất/remoteHost.

## be (services/user, services/order)
- (Cao) `services/user/internal/config/config.go` Validate() không gọi `secretbox.ValidateKeyForEnv(c.BankAccountKey, isProd)` ⇒ prod chấp nhận
  khoá dev công khai. Thêm + test.
- (Vừa) `services/user/internal/service/server.go:327-359` Register thu hồi PENDING theo `created_at` bỏ qua ResendOTP gia hạn OTP ⇒ xoá nhầm
  đăng ký đang chờ hợp lệ. Kiểm OTP còn hạn (Redis) trước khi thu hồi. Test.
- (Vừa) `services/user/internal/service/sessions_email.go:197-227,546-554` ghi Redis lệch transaction: `SetRevokedBefore` trước commit; RevokeSession
  commit trước RevokeJTI ⇒ retry trả NotFound, JTI còn sống. Sửa thứ tự (Redis sau commit; RevokeSession idempotent vẫn blacklist JTI). Test.
- (Vừa) `services/order/internal/service/lifecycle.go:1509-1580` RetryPayment recover payment SUCCEEDED không kiểm `probedPay.GetMethod()` ⇒ ghi
  sai phương thức/phí. Và `:1336-1376` replay cùng idempotency key sau khi đã CONFIRMED ⇒ FailedPrecondition thay vì trả kết quả cũ. Test.

## pay (services/payment)
- (Vừa) `src/service.rs:5388-5397` duyệt rút tiền chỉ so `bank_account_masked`, bỏ `bank_name`, `account_holder_name` ⇒ đổi sang tài khoản khác
  trùng 4 số cuối vẫn được chi. So đủ 3 trường (trim). Test.

## ops (deploy, tools)
- (Thấp) `deploy/k8s/create-secrets.sh:162-211,251-252` thiếu `require_prod_var GHN_TOKEN/GHTK_TOKEN` cho production.
- (Thấp) `tools/backup/backup.sh:446-447` truyền khoá HMAC qua tham số CLI (`/proc/<pid>/cmdline`) và đọc khoá khác cách `openssl enc -pass file:`.
