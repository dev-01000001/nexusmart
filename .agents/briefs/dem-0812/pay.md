# Swarm `pay` — payment: làm xanh gate + UC-PAY06

Luật chung: `.agents/briefs/dem-0812/common.md`. Đọc `services/payment/CLAUDE.md`, `.claude/rules/payments.md`.

## Được sửa
`services/payment/**` (src, tests), `tests/e2e/13_payment_money_test.go`, `docs/contracts.md` (chỉ mục payment). Cấm sửa nơi khác.

## P1 — e2e `TestE2E_PaymentMoney_PAY_B2_RefundAndEscrowInvariant` đỏ (tiền, làm kỹ)
Hiện tượng (gate 08/12, `.runs/gate13/e2e.log:727`): hoàn tiền sau tất toán vượt số dư còn lại của người bán 1000₫
(`tests/e2e/13_payment_money_test.go:420-430`, kỳ vọng 409) nay trả 200, refund `PENDING`, `approved_by` rỗng.
Nguyên nhân khả dĩ: commit `309f1ba1` (tác giả khác) thay `compute_post_settlement_clawback` bằng `compute_post_settlement_refund_split`
trong `services/payment/src/service.rs` (create_refund ~2972 và nhánh duyệt/tất toán ~3397): đảo seller net trước, rồi `platform_fee_revenue`
tới phần hoa hồng còn lại, rồi `shipping_fee_payable`. Như vậy 1000₫ vượt có thể lấy từ hoa hồng nền tảng — là đổi thiết kế có chủ đích (H-08)
hay hồi quy?
Việc:
1. Đọc `compute_post_settlement_refund_split` (domain.rs) và mọi chỗ gọi. Viết ra bất biến hiện có: tổng các phần = số hoàn; phần hoàn hoa hồng
   ≤ hoa hồng còn lại của đơn con; phần phí ship ≤ phí ship còn lại; phần người bán ≤ seller net còn lại; **số dư `seller_pending`/`seller_available`
   không bao giờ âm** (thiếu ⇒ 409); tổng hoàn ≤ số đã trả của đơn con. Chỉ ra file:dòng nơi từng bất biến được ép, ở bước tạo, duyệt và tất toán
   (refund tạo ở `PENDING` rồi mới duyệt/tất toán — guard ở bước sau cũng được, nhưng phải có).
2. Bất biến nào không được ép ở bất kỳ bước nào ⇒ hồi quy: khôi phục guard (409) tại bước đúng.
3. Nếu thiết kế mới đúng và đủ guard: sửa e2e PAY_B2 theo luật mới — ca vượt seller net nhưng nằm trong phần hoa hồng ⇒ 200 + kiểm bút toán đảo
   `platform_fee_revenue` đúng số; thêm ca số dư người bán thật sự không đủ cho phần của người bán (ví dụ người bán đã rút/đã bị trừ) ⇒ 409 tại
   bước guard đứng. Ghi rõ trong báo cáo luật cũ vs luật mới.
4. Thêm test PG thật (theo mẫu `services/payment/tests/pg_integration.rs`, file mới `tests/pg_post_settlement_refund_split.rs`): tạo refund lớn
   hơn số dư người bán, đi hết tạo → duyệt → tất toán, khẳng định 409 đúng chỗ và số dư không âm; một ca hợp lệ kiểm từng bút toán cân.
5. Cập nhật `docs/contracts.md` mục hoàn tiền nếu luật đổi.

## P2 — test-db đỏ: `pg_qa_ops_09_seller_ledger_uses_order_code_from_events` (`tests/pg_integration.rs:7235`)
Kỳ vọng fallback "Tiền đơn hàng <UUID đầy đủ>" nhưng code (commit `5cfe37a2`, có chủ đích: diễn giải sổ cái hiện mã ngắn `#xxxxxxxx`) ra
"Tiền đơn hàng #50665ebb". Chỉ sửa kỳ vọng của test theo hành vi mới (kèm `assert!(!desc.contains(<uuid đầy đủ>))`). Rà cùng file các test khác
còn kỳ vọng UUID đầy đủ trong diễn giải và sửa luôn. `cargo test` dừng ở binary đầu tiên lỗi, nên các file test sau `pg_integration` chưa chạy:
đọc chúng tìm kỳ vọng tương tự.

## P3 — UC-PAY06 (Cao): cổng không phản hồi thì chưa huỷ
Đặc tả: "Cổng không phản hồi: chưa huỷ, thử lại ở lượt sau." Hiện `scan_expired_payments` (`src/service.rs` ~6542-6551) gặp lỗi mạng khi hỏi
ZaloPay `/v2/query` vẫn cho hết hạn. Sửa: lỗi mạng/timeout/circuit mở ⇒ giữ nguyên, lượt sau hỏi lại; cần một trần (ví dụ sau N lượt hoặc quá hạn
X giờ thì đẩy vào `reconciliation_queue` để xử lý tay, không tự huỷ, không tự xác nhận). Chọn trần đơn giản, ghi lý do. Có test unit (mock
ZaloPay lỗi) + nếu chạm SQL thì test PG.
Nút "Mua lại" trong thông báo huỷ thuộc `services/notification` — KHÔNG sửa, chỉ ghi vào báo cáo.

## Kiểm trước khi báo xong
`cd services/payment && cargo fmt --all -- --check && cargo clippy --all-targets -- -D warnings && cargo test --lib` (+ đúng tên test mới).
Test PG: manager chạy trên Mac. `cd tests/e2e && gofmt -l . && go vet ./...`.
