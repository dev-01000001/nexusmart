# SMS OTP thật qua SpeedSMS (UC-PAY02, ADR-0012)

Chủ dự án chọn SpeedSMS ngày 2026-12-23. Giữ `SMS_MODE=http` với adapter HTTP chung; KHÔNG thêm mode mới, env mới, SDK hay interface mới. Diff nhỏ nhất đạt tiêu chí.

## Hợp đồng SpeedSMS (https://speedsms.vn/sms-api/, đọc 2026-12-23)

- `POST https://api.speedsms.vn/index.php/sms/send`, `Content-Type: application/json`, HTTP Basic (user = access token, password = `x`).
- Body: `{"to":["0912345678"],"content":"...","sms_type":4,"sender":""}`. Loại 4 = brandname mặc định Notify/Verify, `sender` chỉ bắt buộc với loại 3 và 5.
- Thành công: `{"status":"success","code":"00","data":{"tranId":1,"totalSMS":1,"totalPrice":250,"invalidPhone":[]}}`.
- Lỗi: `{"status":"error","code":"300","message":"..."}`. Tài liệu không nói mã HTTP khi lỗi, nên phải coi như có thể là 200. Mã: 007, 008, 009 (tài khoản/IP), 101, 105, 110, 113 (tham số, số, nội dung), 300 (hết tiền), 500 (lỗi nội bộ, thử lại).

## File được sửa

1. `services/notification/internal/sms/sms.go` + `sms_test.go`
   - Với HTTP 2xx, đọc body có giới hạn kích thước, parse JSON `status`, `code`, `data.invalidPhone`.
   - `status` = `error` (không phân biệt hoa thường) → lỗi. `code` = `500` là lỗi tạm thời (được retry); mọi mã khác là `NonRetryableError`. `code` có thể là chuỗi hoặc số.
   - `status` = `success` mà `data.invalidPhone` không rỗng → `NonRetryableError`.
   - Body rỗng, không phải JSON, không phải object hoặc không có `status` → giữ hành vi hiện tại (2xx là thành công).
   - Lỗi chỉ chứa mã, và chỉ khi mã gồm 1–8 ký tự chữ/số ASCII; ngoài ra ghi `unknown`. KHÔNG đưa `message`, body, SĐT, OTP hay khoá vào lỗi hoặc log.
   - Test với httptest: (a) template SpeedSMS dưới đây tạo đúng body JSON và header; (b) 200 success → nil; (c) 200 + code 300 → lỗi, đúng 1 lần gọi, không mở circuit breaker; (d) 200 + code 500 rồi success → 2 lần gọi, nil; (e) `invalidPhone` không rỗng → lỗi, 1 lần gọi; (f) body `OK` và body rỗng → nil; (g) `message` chứa SĐT/OTP không lọt vào lỗi hay log.
2. `deploy/k3s/gen_secrets.py` + `gen_secrets_test.py`: `--rehearsal` ép `notification` `SMS_MODE=mock`. COMPOSE mẫu trong test có `SMS_MODE: http`; kiểm cả rehearsal (mock) và thường (giữ http).
3. `tools/test-agent/provision-prod.sh`: lúc chuyển mail sang Mailpit thì đặt thêm `SMS_MODE=mock`; `restore_mail` gỡ thêm `SMS_MODE-`. `deploy/k3s/up.sh` dòng `set env deploy/notification SMTP_HOST- ...` cũng gỡ `SMS_MODE-`, sửa comment cho khớp.
4. `web/src/features/account/AccountClientView.tsx` (khoảng dòng 577 và 1495): câu nói mã gửi tới email tài khoản sẽ sai khi bật SMS. Web không biết chế độ, nên đổi thành câu đúng ở cả hai: sau khi gửi `Đã gửi mã OTP 6 chữ số để xác minh số <số>. Vui lòng kiểm tra tin nhắn SMS hoặc email của bạn, rồi nhập mã bên dưới.`; phần giới thiệu `Mã OTP được gửi qua tin nhắn SMS hoặc email tài khoản của bạn.` Tìm bằng `rg` các chỗ khác trong `web/src` nói OTP **số điện thoại** gửi qua email và sửa tương tự. Không đụng OTP email và OTP ngân hàng.
5. Tài liệu:
   - `.env.example`: thêm ví dụ SpeedSMS dạng comment: URL trên, `SMS_HTTP_AUTH_VALUE` = `Basic <base64 của "token:x">`, và `SMS_HTTP_BODY_TEMPLATE='{"to":["{{phone}}"],"content":"{{text}}","sms_type":4,"sender":""}'` (nháy đơn). Giá trị mặc định vẫn là mock.
   - `docs/adr/0012-sms-otp-provider.md`: trạng thái đã duyệt, chủ dự án chọn SpeedSMS 2026-12-23, adapter đã kiểm body JSON, cập nhật rủi ro tương ứng. Ghi rõ CHƯA gửi thử tin thật. Cập nhật `docs/adr/README.md` nếu nó ghi trạng thái.
   - `docs/contracts.md` dòng `user.phone_otp_requested`: thêm ngắn gọn rằng `status=error` trong body 2xx là gửi thất bại.

## Cấm

Không sửa file khác. Không commit, push. Không chạy `make up|seed|e2e|e2e-web|test-db`, không bật dev server, không gọi SpeedSMS thật, không ssh, không chạy provision-prod.sh hay up.sh, không đọc `.env` hay kho `cred`.

## Kiểm tra phải xanh

- `cd services/notification && gofmt -l . && golangci-lint run ./... && go test -race ./...`
- `python3 deploy/k3s/gen_secrets_test.py`
- `bash -n tools/test-agent/provision-prod.sh deploy/k3s/up.sh` (chạy từng file)
- `cd web && npm run lint && npm run format:check && npm run test:unit`

Báo cáo: file đã sửa, kết quả từng lệnh, phần chưa làm.
