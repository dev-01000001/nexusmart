# Tự xác nhận VietQR thẳng cửa hàng bằng webhook SePay

## Mục tiêu
Prod chạy `VIETQR_MODE=shop` (ADR-0013): QR trỏ vào tài khoản của cửa hàng, người bán bấm "Đã nhận tiền".
Thêm: khi SePay báo tiền vào đúng tài khoản, đúng mã, đúng số tiền thì payment `shop_direct` tự chuyển `succeeded`.
Nút bấm tay giữ nguyên làm đường dự phòng. KHÔNG đổi sang `VIETQR_MODE=sepay`, không thêm mode, không migration, không thêm biến môi trường.

Đọc trước: `AGENTS.md`, `services/payment/CLAUDE.md`, `web/CLAUDE.md`, `docs/adr/0013-vietqr-direct-to-shop.md`,
`services/payment/src/{http,webhook_security,service,vietqr,domain}.rs`, `services/payment/tests/pg_direct_shop_payment.rs`,
`web/src/app/api/webhooks/shipping/ghn/route.ts` và `route.test.mjs`.

## Phạm vi
Được sửa: `services/payment/`, `web/src/app/api/webhooks/vietqr/`, `web/src/lib/site/site.test.mjs` (và danh sách route/chặn liên quan nếu cần),
`docs/contracts.md`, `docs/adr/0013-vietqr-direct-to-shop.md`, `docs/INSTALL.md`. Không sửa chỗ khác. Không commit, không push.

## Payload SePay (tài liệu chính thức)
`Authorization: Apikey <khoá>`, body JSON:
`{"id":92704,"gateway":"Techcombank","transactionDate":"2024-07-02 11:08:33","accountNumber":"1017588888","subAccount":"","code":null,"content":"NM0123ABCDEF chuyen tien","transferType":"in","description":"","transferAmount":5000000,"accumulated":0,"referenceCode":""}`
- `id` không đổi qua mọi lần gửi lại. `code` có thể null; `referenceCode`, `description` có thể rỗng.
- SePay chỉ coi là thành công khi nhận HTTP 200/201 VÀ body JSON có `"success": true`. Khác đi thì nó gửi lại.

## Yêu cầu
1. `http.rs`: xác thực `Apikey` của SePay chạy cả khi mode là `Shop` và đã có `api_token` thật (env hoặc khoá admin lưu trong DB qua `effective_vietqr`).
   So sánh thời gian hằng như hiện có. Khoá sai: 401. Khoá mẫu ở production: từ chối như hiện có.
   Xác nhận màn hình admin cấu hình VIETQR lưu được `api_token` khi mode là `Shop`; nếu bị chặn hoặc trạng thái hiển thị sai thì sửa.
2. Trong mode `Shop`, giao dịch SePay đi một đường riêng, nhỏ, KHÔNG dùng `decide_webhook_action` và không rơi vào các nhánh của nền tảng:
   - `transferType` khác `in`, hoặc không có mã `NM` + 10 ký tự hex: trả 200, KHÔNG ghi DB. Đây là tài khoản cá nhân, giao dịch riêng của chủ tài khoản không được lưu hay ghi vào log (nội dung, số tiền, số tài khoản).
   - Tìm mã `NM[0-9A-F]{10}` ở bất kỳ vị trí nào trong `content`, không phân biệt hoa thường, kể cả khi ngân hàng chèn chữ dính liền trước hoặc sau; chỉ dùng `code` khi `content` không có mã.
   - Khoá chống trùng là `sepay:<id>` (không dùng `referenceCode`), `webhook_events.provider_tx_id` UNIQUE. Thiếu `id` hoặc số tiền không phải số nguyên dương: 400.
   - Mã không khớp payment nào, hoặc payment không phải `shop_direct`: không xác nhận, không đưa vào `reconciliation_queue`.
   - `accountNumber` phải bằng đúng số tài khoản trong QR đã lưu của payment đó (lấy từ `payments.qr_url`, viết hàm đọc cạnh `shop_account_qr_base`, có test đi–về). Khác tài khoản: không xác nhận.
   - `transferAmount` phải bằng `amount_vnd`. Khác: payment giữ `pending`, người bán vẫn bấm tay được.
   - Payment đã `succeeded`/`refunded` (người bán bấm tay trước): coi là đã xác nhận, KHÔNG tạo refund, KHÔNG bút toán mới, KHÔNG event mới.
   - Payment hết hạn, đã hủy, bị thay thế, hoặc allocation đã hủy, hoặc nhóm đã có payment khác thành công: chỉ ghi nhận webhook và log cảnh báo. KHÔNG refund của nền tảng, KHÔNG đụng `gateway_clearing`, KHÔNG vào `reconciliation_queue`, vì tiền ở chỗ cửa hàng.
   - Hợp lệ: dùng lại `confirm_online_payment_tx` như `confirm_direct_payment`, cùng thứ tự khoá (`lock_provider_tx_xact` rồi `lock_payment_group_tx`), giữ `provider='shop_direct'`, bút toán vào `seller_direct:<shop>`, phát `payment.succeeded`, emit SSE. Tách phần dùng chung với `confirm_direct_payment` nếu gọn hơn, đừng chép.
   - Bấm tay sau khi webhook đã xác nhận: thành công, idempotent, không ghi thêm.
   - Mọi kết quả đã xử lý xong (kể cả bỏ qua) trả 200 với `"success": true`. Lỗi tạm thời (DB) trả 5xx để SePay gửi lại, và lần gửi lại phải xử lý được.
   - Đối soát hằng ngày không được báo sai vì các dòng `webhook_events` mới này; kiểm tra và nói rõ trong báo cáo.
3. Webhook SePay ở mode `Sepay` và PayOS: giữ nguyên hành vi, chỉ thêm `"success": true` vào phản hồi 200 (thêm trường, không bỏ trường cũ).
4. Web: `POST /api/webhooks/vietqr`, theo mẫu route GHN: giới hạn 64 KiB, thiếu `Authorization` thì 401, chuyển nguyên body và `Authorization` tới `${GATEWAY_URL}/webhooks/vietqr`, hết giờ khoảng 20 giây, gateway lỗi thì 503.
   Khác GHN: PHẢI trả lại status và body JSON của upstream. Không log khoá hay body. Bị chặn trên host cửa hàng, thêm vào `site.test.mjs`.
5. Tài liệu: `docs/contracts.md` (mục VietQR shop và 4.9), phần bổ sung trong ADR-0013 (tự xác nhận là tuỳ chọn; giới hạn: một khoá SePay cho cả nền tảng, chỉ tự xác nhận cho cửa hàng có tài khoản đã nối vào SePay đó), `docs/INSTALL.md` (URL, API Key, chỉ tiền vào, nơi nhập khoá ở trang admin).

## Test bắt buộc
Postgres thật, thêm vào `services/payment/tests/pg_direct_shop_payment.rs`, đi qua router HTTP với header `Apikey`:
hợp lệ (kiểm bút toán, provider, đúng 1 event); gửi lại 5 lần; hai webhook đồng thời; bấm tay rồi webhook; webhook rồi bấm tay; sai số tiền rồi bấm tay;
sai tài khoản; đã hết hạn; đã hủy; tiền ra; không có mã; mã lạ; `code` null; mã dính chữ; khoá sai; thiếu id.
Mỗi ca âm phải khẳng định: 0 refund, 0 dòng `reconciliation_queue`, 0 bút toán mới. Ca tiền ra/không mã: 0 dòng `webhook_events`.
Web: test route như `route.test.mjs` của GHN.

## Lệnh phải xanh
`cd services/payment && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`
Test Postgres: tự dựng container `postgres:16-alpine` riêng tên `sepay-2312-pg`, cổng 55499, xoá khi xong; xem cách đặt DSN trong `scripts/test-db.sh`. Đầu ra không được có dòng bỏ qua ("skipping").
`cd web && npm run lint && npm run format:check && npm run test:unit`
Không chạy `make up|seed|e2e|e2e-web|test-db|down`. Không chạy dev server. Máy là macOS: không có `timeout`.

## Báo cáo
File đã sửa, kết quả từng lệnh (dán dòng tổng kết), phần chưa làm, và chỗ nào hiểu khác brief.
