# Swarm `pay` — service payment (Rust) cho đợt "trọn bộ" (09/12)

Đọc trước `.agents/briefs/tron-bo-0912/common.md`, `services/payment/CLAUDE.md`, skill `add-migration`. Hợp đồng: `docs/contracts.md` +
`proto/nexusmart/payment/v1/payment.proto` do swarm `ct` chốt (đã có stub `unimplemented` trong `grpc.rs`). Bảng việc:
`.runs/tron-bo-0912/uc-admin.tsv` (A13, A14), `uc-seller-ship-pay.tsv` (PAY03, PAY07, SHIP08).

## Được sửa
`services/payment/**` trừ khối allowlist trong `src/auth.rs` (đã do `ct` sửa — không đụng). Migration mới `0022_…` trở đi (sqlx kiểm checksum:
KHÔNG sửa file cũ). Tiền `i64` VND, sổ cái ghi kép cân bằng.

## Việc (theo thứ tự)
1. A13 khoá cổng thanh toán qua giao diện (ĐƯỜNG BẢO MẬT — làm kỹ):
   - Lưu mã hoá AES-256-GCM (nonce ngẫu nhiên mỗi lần ghi) bằng khoá cấu hình riêng `PAYMENT_CREDENTIALS_KEY` (32 byte base64; theo đúng cách
     `BANK_ACCOUNT_KEY` đang được kiểm theo môi trường: production thiếu/dùng khoá dev ⇒ không khởi động). Tái dùng hàm mã hoá có sẵn nếu có.
   - Ghi chỉ-ghi: response và mọi log/audit KHÔNG BAO GIỜ chứa khoá; chỉ `credential_previews` (4 ký tự cuối) + `credentials_updated_at`.
   - Ưu tiên: có khoá trong DB cho cổng ⇒ dùng; không ⇒ env như cũ. Đổi khoá có hiệu lực cho giao dịch mới không cần khởi động lại (đọc theo lần
     dùng hoặc cache ngắn có xoá khi ghi). Ghi audit (ai, lúc nào, cổng nào — không giá trị).
   - Quyền ghi theo capability thanh toán đúng contracts. Test: không lộ khoá trong response/Debug/log; nonce khác nhau; giải mã sai khoá ⇒ lỗi
     rõ; ưu tiên DB > env.
2. A14 phát `payment.reconciliation.resolved` (outbox, trong transaction) ở MỌI nhánh giải quyết (ASSIGN, LinkedPayment REFUND, MarkManualRefund).
3. PAY03/PAY07 `GetReconciliationRunItems`; job đối soát ngày: quét bù các ngày trong 7 ngày gần nhất chưa có run `completed` (chu kỳ 15–30 phút,
   backoff khi cổng chưa có dữ liệu); thêm ZaloPay và payOS vào đối soát ngày ở mức API của cổng cho phép (payOS không có API liệt kê ⇒ đối soát
   từng payment-request của ngày bằng API tra cứu sẵn có); mock adapter cho test. Cần khoá thật để chạy live — test bằng server giả.
4. SHIP08 `RecordReturnShippingFee` (service token `order`, idempotent theo `return_id`): bút toán cân bằng theo `bearer` — BUYER: trừ vào khoản
   hoàn của người mua; SELLER: nợ ví người bán; PLATFORM: chi phí sàn; đối ứng phải trả hãng vận chuyển. Dùng tài khoản sổ cái có sẵn, thêm mới
   nếu thiếu (migration). Test số dư cân.

## Kiểm
`cd services/payment && rustfmt --check <file sửa>`, `cargo clippy --all-targets -- -D warnings`, `cargo test <tên>` đích danh (test PG tự skip;
manager chạy đủ trên Postgres thật ở Mac trước khi commit). Lệnh build Rust có thể > 2 phút lần đầu: chạy `cargo check` trước để ấm cache.

## Bổ sung sau khi `ct` chốt (03cb1c54)
- Thêm `"assistant.>"` cuối `CANONICAL_PRIMARY_SUBJECTS` trong `src/workers.rs` (đồng bộ với `pkg/common/jetstream/stream.go` do `svc3` sửa);
  cập nhật test merge subject nếu có đếm cứng.
- Thay 2 stub `Status::unimplemented` (`get_reconciliation_run_items` PAY03, `record_return_shipping_fee` SHIP08) bằng logic thật.
- B26: `order` gọi `CreatePayment` bằng JWT người mua cho phụ thu đổi địa chỉ (không dùng service token) — đảm bảo luồng người dùng nhận
  `idempotency_key = "address-surcharge:<intent_id>"` (contracts.md dòng `PATCH /api/v1/orders/{id}/address`); validate phía payment phải nhận đúng tiền tố này từ JWT người mua.
