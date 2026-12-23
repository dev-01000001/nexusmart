# ADR-0012: Nhà cung cấp gửi SMS OTP xác thực số điện thoại cho `services/notification` (UC-PAY02)

- **Trạng thái**: Đã duyệt: chủ dự án chọn SpeedSMS ngày 2026-12-23 (chưa gửi thử tin thật)
- **Ngày**: 2026-12-11

## Bối cảnh

- **Hiện trạng trong repo**:
  - `services/user/internal/service/phone_otp.go` (xác thực số điện thoại cho điều kiện đặt hàng COD — UC-PAY02/E19): tạo mã OTP 6 chữ số lưu Redis (`USER_PHONE_OTP_TTL_SECONDS=300`, giới hạn 5 lần đoán sai bằng Lua nguyên tử, cooldown `60s`, tối đa `5`/giờ) và phát sự kiện NATS `user.phone_otp_requested` kèm số điện thoại đích chuẩn `0xxxxxxxxx` (`phone`), `phone_masked`, `otp`, `email`, `expires_at` (`services/user/internal/events/publisher.go`).
  - `services/notification/internal/sms/sms.go` + `sms_test.go`: cung cấp interface `SMSSender` với 2 chế độ:
    - `SMS_MODE=mock` (mặc định): giữ nguyên luồng mock gửi OTP qua email/Mailpit (`mailer.FormatPhoneOTPEmail`) để dev, staging và toàn bộ bộ test E2E chạy ngoại tuyến không phát sinh chi phí.
    - `SMS_MODE=http`: adapter HTTP chung cấu hình được qua env (`SMS_HTTP_URL`, `SMS_HTTP_METHOD`, `SMS_HTTP_AUTH_HEADER`, `SMS_HTTP_AUTH_VALUE`, `SMS_HTTP_CONTENT_TYPE`, `SMS_HTTP_BODY_TEMPLATE`, `SMS_BRANDNAME`, `SMS_HTTP_TIMEOUT_SECONDS`), bọc bảo vệ timeout + retry exponential backoff + circuit breaker (`services/notification/internal/resilience/breaker.go`), che hoàn toàn số điện thoại đích, OTP và khoá API trong log và DLQ (`services/notification/internal/consumer/consumer.go`).
- **Vấn đề cần quyết định**:
  - Ở môi trường production tại Việt Nam, chế độ `SMS_MODE=mock` (gửi qua email) **không chứng minh người mua sở hữu số điện thoại thật**, tạo lỗ hổng cho kiểm soát rủi ro COD (UC-PAY02).
  - Cần đánh giá các nhà cung cấp SMS OTP thương mại tại Việt Nam và quốc tế để chủ dự án quyết định chọn nhà cung cấp thật khi triển khai production (không cài SDK độc quyền vào Go; cấu hình qua `SMS_MODE=http` hoặc giữ `mock` trên môi trường đồ án `$0`).
- **Ràng buộc kiến trúc**:
  - Nơi triển khai hiện chốt cục bộ `k3d` (`$0`) theo [ADR-0008](0008-kubernetes-cicd-and-backup.md); mọi dịch vụ trả phí hoặc cấp khoá thật cần chủ dự án duyệt.
  - Quy định chống tin nhắn rác tại Việt Nam (Nghị định 91/2020/NĐ-CP): gửi SMS OTP/CSKH cần đăng ký **SMS Brandname** và duyệt **mẫu nội dung OTP (template)** với các nhà mạng nội địa (Viettel, MobiFone, VinaPhone) nếu không muốn bị nhà mạng lọc/chặn.
  - Yêu cầu bảo mật: không gắn SDK nặng vào `services/notification` (Go 1.22), khoá bí mật nạp từ Kubernetes Secret/env, không log số điện thoại thô hay mã OTP.

## Ứng viên

1. **eSMS.vn (ViHAT Technology — Việt Nam)**
   - **Loại / giấy phép**: dịch vụ thương mại SMS Gateway tại Việt Nam (không OSS); kết nối trực tiếp nhà mạng Việt Nam (Viettel, MobiFone, VinaPhone, Vietnamobile).
   - **Giá**: miễn phí khởi tạo và duy trì hệ thống; SMS Quảng cáo từ ~520₫/SMS (gồm VAT, sản lượng nhỏ); SMS Brandname CSKH/OTP tính theo nhóm ngành (TMĐT/doanh nghiệp) và sản lượng cam kết (cần xác nhận báo giá cụ thể khi đăng ký Brandname; có gói dùng thử ~5.000₫ để test API).
   - **API & tích hợp Go**: HTTP/HTTPS REST JSON (`SendMultipleMessage_V4_post_json`) và SMPP, xác thực bằng `ApiKey` + `SecretKey`; hỗ trợ kiểm tra trạng thái giao tin (DLR) và callback webhook; gọi thẳng bằng `net/http` (`SMS_MODE=http`) không cần SDK riêng.
   - **Brandname & OTP template**: bắt buộc nộp giấy phép kinh doanh đăng ký Brandname CSKH và duyệt mẫu OTP cố định theo quy định nhà mạng Việt Nam (ví dụ: `Ma xac thuc OTP cua ban la {1}. Co hieu luc trong 5 phut.`).
   - **Độ tin cậy**: tuyến nội địa trực tiếp nhà mạng VN, tỷ lệ giao OTP cao và độ trễ thấp cho đầu số Việt Nam; hỗ trợ kỹ thuật tiếng Việt.

2. **SpeedSMS.vn (Việt Nam)**
   - **Loại / giấy phép**: dịch vụ thương mại SMS Gateway tại Việt Nam (không OSS); hỗ trợ SMS Brandname CSKH/OTP, đầu số ngẫu nhiên/Verify mặc định và Voice OTP.
   - **Giá (tham khảo gồm 10% VAT)**:
     - Đầu số ngẫu nhiên (`sms_type=2`, CSKH): ~250₫–300₫/SMS (Viettel ~300₫, MobiFone/VinaPhone ~250₫) — nhưng dễ bị lọc/kém tin cậy hơn Brandname.
     - Brandname Verify mặc định hệ thống (`sms_type=4`): ~750₫/SMS trên tất cả nhà mạng.
     - Brandname riêng doanh nghiệp: khoảng 350₫–850₫/SMS tùy nhà mạng và sản lượng.
   - **API & tích hợp Go**: REST JSON đơn giản (`POST https://api.speedsms.vn/index.php/sms/send`, `GET /user/info`), xác thực HTTP Basic (`<API_ACCESS_TOKEN>:x`), payload gồm `to`, `content`, `sms_type`, `brandname`; tương thích trực tiếp với adapter `SMS_MODE=http` bằng Go stdlib `net/http` không cần SDK.
   - **Brandname & OTP template**: có thể test nhanh bằng đầu số Verify mặc định (`sms_type=4`), nhưng gửi sản lượng lớn ổn định vẫn cần đăng ký Brandname riêng + giấy phép kinh doanh và tuân thủ mẫu CSKH/OTP của nhà mạng.
   - **Độ tin cậy**: tuyến nội địa tốt, API gọn nhẹ dễ tích hợp; thiếu tính năng quản lý vòng đời OTP tích hợp sâu như Twilio Verify (nhưng NexusMart đã tự quản lý OTP + Redis Lua ở `services/user`).

3. **Twilio (Programmable SMS / Verify API — Quốc tế)**
   - **Loại / giấy phép**: nền tảng CPaaS thương mại toàn cầu (không OSS); có SDK Go chính thức (`twilio-go`) và REST API chuẩn (HTTP Basic `AccountSID:AuthToken`).
   - **Giá tại Việt Nam**: rất cao so với cổng nội địa — phí SMS gửi ra đầu số Việt Nam khởi điểm khoảng **$0.2852 USD/đoạn SMS** (~7.200₫+/SMS cho 160 ký tự GSM-7), cộng thêm **$0.05 USD/lần xác thực thành công** nếu dùng Twilio Verify (tổng ~**$0.3352+ USD ≈ 8.500₫+/OTP**, gấp ~10 lần nhà cung cấp nội địa Việt Nam); phí xử lý tin lỗi ~$0.001/tin.
   - **API & tích hợp Go**: REST API chuẩn mực, tài liệu đầy đủ, có webhook trạng thái giao hàng và dashboard giám sát tốt; vẫn gọi được trực tiếp qua `SMS_MODE=http` (`application/x-www-form-urlencoded`) mà không cần thêm SDK.
   - **Brandname & OTP template**: quy định A2P vào Việt Nam cực kỳ nghiêm ngặt — bắt buộc đăng ký trước Alphanumeric Sender ID + mẫu tin qua bộ phận hỗ trợ Twilio (kèm giấy phép kinh doanh/con dấu) và nội dung SMS **bắt buộc mang tên thương hiệu trong ngoặc vuông** `[BrandName] ...`; đầu số chưa đăng ký sẽ bị nhà mạng Việt Nam chặn.
   - **Độ tin cậy**: SLA toàn cầu cao, hạ tầng bền bỉ, nhưng tuyến quốc tế vào Việt Nam vẫn phụ thuộc khâu tiền đăng ký nhà mạng nội địa và chi phí quá cao cho TMĐT Việt Nam.

## Tiêu chí

| Tiêu chí | eSMS.vn (Việt Nam) | SpeedSMS.vn (Việt Nam) | Twilio (Quốc tế) |
| --- | --- | --- | --- |
| Giá ước tính / 1 SMS OTP tại VN | ~520₫–850₫ (Brandname CSKH/OTP theo ngành & sản lượng; cần kiểm báo giá thực tế) | ~750₫ (Verify hệ thống) hoặc ~350₫–850₫ (Brandname riêng); ~250₫–300₫ (đầu số ngẫu nhiên) | ~$0.2852/SMS (~7.200₫+); nếu thêm Verify: ~$0.3352+ (~8.500₫+/OTP) |
| Giao thức API & khớp Go (`SMS_MODE=http`) | REST JSON (`POST`) + SMPP; `ApiKey`/`SecretKey`; khớp `SMS_MODE=http`, 0 SDK mới | REST JSON (`POST /sms/send`) + Basic Auth; rất gọn, khớp trực tiếp `SMS_MODE=http`, 0 SDK mới | REST form-urlencoded + Basic Auth (hoặc SDK `twilio-go`); khớp `SMS_MODE=http` |
| Brandname & thủ tục VN | Đăng ký Brandname CSKH + GPKD với nhà mạng VN; hỗ trợ tiếng Việt | Có sẵn Brandname Verify mặc định để khởi chạy nhanh; hỗ trợ đăng ký Brandname riêng | Bắt buộc tiền đăng ký Alphanumeric Sender ID + mẫu tin qua Twilio Sales, thủ tục lâu hơn |
| Mẫu nội dung OTP | Duyệt mẫu cố định theo Nghị định 91/2020/NĐ-CP | Duyệt mẫu cố định với Brandname riêng; linh hoạt hơn ở giai đoạn thử nghiệm | Bắt buộc `[BrandName]` khớp Sender ID, cấm URL/SĐT trong nội dung |
| Độ tin cậy tại Việt Nam | Cao (kết nối trực tiếp nhà mạng nội địa, có DLR webhook) | Khá–Cao (tuyến nội địa, có phương án Voice OTP dự phòng) | Cao toàn cầu, nhưng dễ bị lọc nếu chưa đăng ký tuyến A2P VN đầy đủ |
| Khớp `k3d` cục bộ & quay lui | Tốt — dùng `SMS_MODE=mock` ở dev/staging, bật `SMS_MODE=http` ở prod | Tốt — dùng `SMS_MODE=mock` ở dev/staging, bật `SMS_MODE=http` ở prod | Tốt ở tầng code, nhưng chi phí không phù hợp lưu lượng VN |

## Quyết định

- **Đề xuất**: **Chưa chốt nhà cung cấp trả phí trong giai đoạn hiện tại** (giữ mặc định `SMS_MODE=mock` qua Mailpit cho dev/staging/E2E). Khi chủ dự án duyệt bật SMS thật cho production tại Việt Nam, khuyến nghị ưu tiên **eSMS.vn** (cho vận hành chính thức bằng Brandname riêng kèm DLR) hoặc **SpeedSMS.vn** (nếu cần bật thử nhanh bằng Brandname Verify mặc định trước khi hoàn tất hồ sơ Brandname riêng), và **không khuyến nghị Twilio** cho lưu lượng OTP thuần Việt Nam do chi phí cao gấp ~10 lần.
- **Thiết kế tránh khóa nhà cung cấp**: `services/notification/internal/sms` cài đặt interface `SMSSender` + adapter HTTP cấu hình tổng quát (`SMS_MODE=http` với `SMS_HTTP_URL`, `SMS_HTTP_AUTH_HEADER`, `SMS_HTTP_AUTH_VALUE`, `SMS_HTTP_BODY_TEMPLATE`, `SMS_BRANDNAME`) kèm timeout, retry backoff và circuit breaker. Việc chuyển đổi giữa eSMS.vn, SpeedSMS.vn hay nhà cung cấp khác (hoặc quay lui về `SMS_MODE=mock`) chỉ cần đổi biến môi trường/Secret mà không phải viết lại luồng consumer.
- **Điều kiện kích hoạt xem xét lại / chuyển đổi**:
  - Trước khi mở production cho người dùng thật bật thanh toán COD yêu cầu xác thực SĐT thật.
  - Khi lưu lượng OTP vượt > 50.000 tin/tháng (cân nhắc ký hợp đồng trực tiếp nhà mạng/Zalo ZNS làm kênh chính giá ~200₫–300₫ và SMS làm fallback).
- **Phụ thuộc**: [ADR-0008](0008-kubernetes-cicd-and-backup.md) (quản lý Secret trên `k3d`/K8s); giấy phép kinh doanh để đăng ký SMS Brandname theo Nghị định 91/2020/NĐ-CP; phê duyệt ngân sách của chủ dự án.
- **Chủ dự án quyết** (2026-12-23): dùng **SpeedSMS.vn**, loại tin 4 (brandname mặc định Notify/Verify) qua `SMS_MODE=http`, không thêm mode hay SDK. Mẫu cấu hình ở `.env.example`. Dev, staging, E2E và diễn tập k3s vẫn dùng `SMS_MODE=mock`.
- **Còn phải kiểm khi gửi thử tin thật**: loại 4 có nhận `sender` rỗng và nội dung mở đầu `[NexusMart]` không, và tin có tới đủ các nhà mạng không. Nếu nội dung bị từ chối, ghi mẫu được duyệt kèm `{{otp}}` thẳng vào `SMS_HTTP_BODY_TEMPLATE`.

## Hệ quả

- **Tích cực**:
  - Giữ chi phí `$0` và đảm bảo toàn bộ kiểm thử tự động/E2E chạy ngoại tuyến với `SMS_MODE=mock`.
  - Sẵn sàng bật SMS thật chỉ bằng cấu hình env (`SMS_MODE=http`), bảo vệ bởi timeout, retry backoff, circuit breaker và che PII (SĐT/OTP) trong log lẫn DLQ.
  - Không thêm thư viện/SDK độc quyền của nhà cung cấp nào vào `services/notification/go.mod`.
- **Tiêu cực & rủi ro cần theo dõi**:
  - Trong khi `SMS_MODE=mock`, xác thực SĐT COD vẫn đi qua email nên chưa chứng minh sở hữu SĐT thật ngoài production.
  - Adapter đọc body JSON của phản hồi `2xx` theo định dạng SpeedSMS (`status`, `code`, `data.invalidPhone`). Cổng dùng định dạng khác (như eSMS với `CodeResult`) cần bổ sung khi chuyển nhà cung cấp.
  - "Đã gửi" chỉ có nghĩa SpeedSMS đã nhận tin; hệ thống chưa nhận báo cáo tin tới máy (delivery report).
  - Giới hạn gửi tính theo tài khoản (5 mã/giờ), không theo số điện thoại đích hay tổng chi phí. Chỉ nạp trước số tiền nhỏ để chặn thiệt hại khi bị lạm dụng.

## Ngày kiểm tra trạng thái ứng viên

- **Ngày kiểm tra**: 2026-12-11
- **Nguồn**:
  - eSMS.vn (trang chủ, bảng giá & tài liệu API): https://esms.vn , https://developers.esms.vn
  - SpeedSMS.vn (API & bảng giá SMS Brandname/OTP): https://speedsms.vn , https://api.speedsms.vn/index.php/
  - Twilio Vietnam SMS & Verify pricing / regulatory guidelines: https://www.twilio.com/en-us/sms/pricing/vn , https://www.twilio.com/en-us/verify/pricing , https://www.twilio.com/en-us/guidelines/vn/sms
