# Swarm P — payment: mock path mới + chữ hiển thị

Đọc trước: `common.md`, `glossary.md` (cùng thư mục), `services/payment/CLAUDE.md`, `AGENTS.md`.

## Được sửa
`services/payment/src/**`, `services/payment/tests/**`. KHÔNG sửa `services/payment/migrations/**` (forward-only, có checksum), không sửa
file ngoài `services/payment/` (swarm B đang sửa các service Go khác, S1 đang sửa web).

## Việc
1. `services/payment/src/zalopay.rs`: mock `order_url` đổi `/thanh-toan/mock-zalopay?…` → `/checkout/mock-zalopay?…` (giữ nguyên tham số).
   Nếu có chỗ kiểm/allowlist path mock hoặc return URL: nhận cả path mới lẫn path cũ (giao dịch cũ trong DB). Sửa test tương ứng
   (`zalopay_tests.rs`, `tests/w3b2_pg_integration.rs`…) — giữ các ca chống open redirect (`//evil.com/...`) với path mới.
2. Chuỗi tiếng Việt trả cho người dùng (lỗi gRPC `Status::…` message, mô tả giao dịch hiển thị, nội dung VietQR addInfo nếu là chữ hiển thị)
   theo glossary §2–§3. KHÔNG đổi: mã lỗi, enum, chữ ký/HMAC payload, chuỗi gửi sang provider mà provider so khớp, log.
3. Link sang web (nếu có) theo glossary §1.

## Kiểm
`cd services/payment && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test` (unit; test cần Postgres thật nếu không chạy
được thì ghi rõ, KHÔNG chạy make test-db). Không rebuild/restart container. Nhật ký `.runs/thuat-ngu/changes-p-payment.tsv`. Báo cáo theo common.md.
