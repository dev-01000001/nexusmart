# T27i — Test: phụ phí ABORTED đã hoàn ở bản cũ không bị hoàn lần hai sau 0028

Đọc `CHUNG.md` cùng thư mục trước. Chỉ thêm test, không sửa mã sản phẩm.

## Bối cảnh

Trên `main`, khi một thay đổi địa chỉ đã trả phụ phí bị `ABORTED`, order gọi `refundAddressChangeSurchargeBestEffort`
(`main:services/order/internal/service/address_update.go:1861-1870`). Lời gọi `CreateRefund` gồm:
- `payment_id = surcharge_payment_id`;
- `order_id = "address-surcharge:<change_id>"`;
- `amount = surcharge_amount_vnd`;
- `idempotency_key = "address-surcharge-refund:<change_id>"`.

Migration `0028` thêm `surcharge_refund_done BOOLEAN NOT NULL DEFAULT FALSE`, nên các dòng cũ đã hoàn có
`surcharge_refund_done = FALSE`. Sau nâng cấp, watchdog `ScanPendingAddressChanges` nhặt các dòng này
(`queries/orders.sql:1363`) và gọi lại `CreateRefund` với đúng bộ tham số trên (`address_update.go:1891`).

Payment tra `refunds` theo `idempotency_key` trước mọi kiểm trần (`services/payment/src/service.rs:3362-3374`,
`validate_existing_refund_replay` ở `service.rs:12565`), rồi trả refund cũ với `already_existed = true`.

Điều phối đã duyệt cách giữ nguyên, không backfill. Việc còn lại là thêm test khoá hành vi này.

## Test cần thêm

1. **order, test PG nâng cấp**, đặt cùng chỗ với các biến thể nâng cấp trong
   `services/order/internal/service/t27d_upgrade_pg_test.go`. Dùng cùng cách dựng schema `0027` rồi chạy `0028`.
   - Seed một đơn có dòng `order_address_changes` `ABORTED`, `surcharge_paid = TRUE`, `surcharge_payment_id = P2`,
     `surcharge_amount_vnd = 20000`.
   - Fake payment client đã có sẵn refund `R_old` với key `address-surcharge-refund:<change_id>`, số tiền 20.000,
     `order_id = "address-surcharge:<change_id>"`. Gặp đúng key đó thì trả `R_old` (already_existed), không tạo mới.
   - Chạy một tick `ScanPendingAddressChanges`. Kiểm:
     - đúng 1 lời gọi `CreateRefund`, với đúng 4 tham số trên;
     - fake ghi nhận 0 refund mới;
     - dòng sang `surcharge_refund_done = TRUE`.
   - Chạy thêm một tick: 0 lời gọi `CreateRefund`.
   - Thêm ca đối chứng: dòng ABORTED đã trả mà bản cũ hoàn lỗi (fake chưa có refund với key đó).
     - Tick đầu tạo đúng 1 refund 20.000 rồi `done = TRUE`.
     - Tick sau 0 lời gọi.
2. **payment, test PG** trong `services/payment/tests/pg_t27_ledger_c_integration.rs`.
   - Payment phụ phí `P2` 20.000 đã có refund `address-surcharge-refund:<id>` 20.000 ở trạng thái `completed`.
   - Gọi lại `create_refund` với đúng bộ tham số đó. Kỳ vọng:
     - trả `already_existed = true` cùng `refund_id` cũ;
     - bảng `refunds` không thêm dòng;
     - không báo `RefundExceedsPaid`, dù `P2` đã hoàn đủ.
   - Gọi cùng key nhưng số tiền khác, ví dụ 15.000: phải bị từ chối như hiện nay. Ghi trong báo cáo mã lỗi thật.

Nếu một test không đỏ được, vì hành vi đã đúng từ trước, thì ghi rõ trong báo cáo. Đây là test khoá hành vi, không phải
test sửa lỗi.

## Thư mục

- Được sửa: file `*_test.go` trong `services/order/internal/`, `services/payment/tests/pg_t27_ledger_c_integration.rs`.
- Cấm sửa mã sản phẩm: `git diff -- services ':!*_test.go' ':!services/payment/tests'` phải rỗng.
- Không commit, không chạy docker, `make test-db` hay `make e2e`.

## Kiểm

Các lệnh sau phải chạy xanh:
- order: `gofmt -l`, `golangci-lint run ./...`, `go test -race ./...`, `go test -c ./internal/service/`;
- payment: `cargo fmt --all -- --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test --no-run`.

## Báo cáo

Ghi `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t27i-legacy-replay-report.md`:
- tên test, `file:dòng`;
- test nào đỏ hay không đỏ trước khi có test, và vì sao;
- kết quả các lệnh kiểm.
