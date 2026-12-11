# Swarm `svc3` — shipping + notification + assistant cho đợt "trọn bộ" (09/12)

Đọc trước `.agents/briefs/tron-bo-0912/common.md`, skill `add-migration`, `add-event`, `integrate-provider`, `evaluate-oss`. Hợp đồng:
`docs/contracts.md` + proto do swarm `ct` chốt. Bảng việc: `.runs/tron-bo-0912/uc-*.tsv` (B26, SHIP06, B23, B14, PAY02, AI11, AI12, AI13).
Lưu ý: `notification` CHẠY LẠI mọi `.sql` khi khởi động ⇒ migration idempotent.

## Được sửa
`services/shipping/**`, `services/notification/**`, `services/assistant/**`, `docs/adr/` (CHỈ file ADR mới cho SMS + dòng mục lục trong
`docs/adr/README.md`). Cấm nơi khác; env mới ⇒ ghi báo cáo.

## Việc (theo thứ tự)
1. B26 `UpdateShipment` (service token `order`): interface Carrier thêm cập nhật địa chỉ; GHN/GHTK theo API cập nhật của hãng nếu có (không có ⇒
   `UNSUPPORTED`), mock carrier hỗ trợ; tính lại phí; idempotent; test bằng server HTTP giả.
2. SHIP06: khi lưu cấu hình vận chuyển của shop, kiểm địa chỉ kho với vùng lấy hàng của từng hãng (dữ liệu/heuristic sẵn có trong adapter: đảo xa,
   tỉnh không phục vụ…); hãng không phục vụ ⇒ tự tắt + `warnings` + `disabled_carrier_codes`.
3. B23/B14 Web Push: bảng `push_subscriptions` (unique endpoint), `GetPushConfig`/`Register`/`Unregister`; gửi push khi kênh push của nhóm được
   bật (đơn hàng, khuyến mãi, hệ thống, tin chat khi người nhận offline) theo chuẩn Web Push (RFC 8291 mã hoá + VAPID RFC 8292). ĐƯỢC PHÉP thêm
   đúng MỘT thư viện `github.com/SherClockHolmes/webpush-go` (hoặc tự cài bằng `crypto/ecdh` stdlib nếu thư viện không hợp); khoá VAPID qua env
   `WEB_PUSH_VAPID_PUBLIC_KEY`/`WEB_PUSH_VAPID_PRIVATE_KEY`/`WEB_PUSH_SUBJECT` (thiếu ⇒ push tắt, `enabled=false`); 404/410 từ push service ⇒ xoá
   subscription; timeout + retry + circuit breaker. Test bằng push service giả `httptest`. Ghi cách sinh khoá VAPID vào báo cáo (lệnh).
4. PAY02 SMS: chạy skill `evaluate-oss`, viết ADR mới trạng thái "Đề xuất" (so sánh ≥ 3 nhà cung cấp SMS VN/quốc tế: giá, API, brandname, OTP
   template, độ tin cậy) — KHÔNG chốt. Code: interface `SMSSender` + `SMS_MODE=mock` (mặc định, giữ gửi qua email/Mailpit như hiện tại) + một
   adapter HTTP chung cấu hình được (URL, header khoá, mẫu body) bật khi `SMS_MODE=http`; consumer OTP SĐT dùng SĐT đích mới trong payload; che
   SĐT/OTP trong log + DLQ; timeout/retry/circuit breaker; test bằng server giả.
5. AI11: bảng `assistant_policy_docs` (migration), `AdminList/Upsert/DeletePolicyDoc` (capability quản trị nội dung), sửa xong nạp lại RAG ngay
   (gộp tài liệu DB với tài liệu embed; DB thắng theo slug); lọc nội dung như guardrail; giới hạn kích thước.
6. AI12 `GetSupportTicket` (admin hỗ trợ đọc phiếu; trả status/assignee/chat_conversation_id), outbox + event `assistant.handoff.created|assigned|
   closed`; notification consumer tạo thông báo cho nhân viên được phân công + người mua (idempotent theo event_id).
7. AI13 `AdminGetQualityStats` (từ `assistant_feedback` + phiên bản prompt/model đã ghi); thêm nhãn `prompt_version`/`model` cho metric chất lượng
   nếu chưa có (báo cho swarm `obs`).

## Kiểm
Mỗi module: `gofmt -l`, `golangci-lint run --allow-parallel-runners -c ../../.golangci.yml ./...`, `go test -race -count=1` đích danh gói.
`go mod tidy` CHỈ trong `services/notification` nếu thêm thư viện webpush (ghi rõ), không chạy ở module khác.

## Bổ sung sau khi `ct` chốt (03cb1c54)
- Event `assistant.handoff.*` cần subject `assistant.>` trên stream `NEXUSMART`: được sửa THÊM `pkg/common/jetstream/stream.go` (chỉ thêm
  `"assistant.>"` cuối `CanonicalPrimarySubjects()`) + test trong `pkg/common/jetstream/`; chạy `cd pkg/common && go test ./jetstream/` và
  test `services/shipping/internal/events` + `services/product/internal/events` (dùng hàm này). Bản Rust trong `services/payment/src/workers.rs`
  do swarm `pay` sửa — không đụng. Stream đã tồn tại được union-merge (`MergeSubjects`), không xoá subject cũ.
