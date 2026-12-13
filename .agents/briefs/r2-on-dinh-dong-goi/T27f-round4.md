# T27f — T27 vòng 4: sửa theo re-review T27e và test-db vòng 3

Đọc `CHUNG.md` cùng thư mục trước. Làm tiếp trên uncommitted diff T27 (vòng 2 và vòng 3) trong
`/Users/Apple/Document/nexusmart-on-dinh-dong-goi`. Giữ nguyên thiết kế A–E (`T27b-round2.md`) và các bản sửa vòng 3.
Không commit. Không chạy docker, `make test-db` hay `make e2e`.

Nguồn:
- Re-review vòng 3: `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t27e-review3-report.md`.
- test-db vòng 3: `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/t27/testdb4.log`.
  - Kết quả: 10/11 service xanh.
  - `order` chỉ còn một test đỏ: `TestPostgres_T27_AppliedSurchargesAndRefundAttribution`, lỗi
    `column "reason_code" ... does not exist`.
  - Hai bài kiểm nâng cấp (a), (b) và bài whole-row đều PASS.

Mỗi bản sửa code cần một test chạy đỏ trước khi sửa và xanh sau khi sửa.

## P1-1 — fixture SQL sai cột

Sửa `t27_ledger_c_pg_test.go:267-275`: dùng `reason`, khớp với các `INSERT INTO return_requests` khác trong cùng file.
Chạy được tới các assertion phía sau, nên đọc lại chúng cho đúng.

## P1-2 — mất leg P2 khi R1 ở `PENDING_APPROVAL` trong lúc hydrate

Kịch bản xem T27e mục P1-2:
- P1 = 1.000.000, P2 = 20.000;
- R1 đã `PENDING_APPROVAL` trong payment, nhưng order crash trước khi lưu;
- watchdog lập kế hoạch dồn 20.000 vào P1 nên mất leg P2.

Sửa ở `returns.go` khoảng 1423-1470 và phần dùng `committed`:
- Leg đã hydrate ở `PENDING_APPROVAL` phải được tính là đã giữ chỗ trên payment của nó khi lập kế hoạch phần còn
  thiếu (`committedForPlan`).
- `externalCommitted` chỉ trừ những leg thật sự đã nằm trong `ByPayment`.

Rà các chỗ khác cũng dùng `committed.ByPayment` cùng với `ByIdemKey`, xem có cùng lỗi lệch `PENDING_APPROVAL` không,
và ghi kết quả rà vào báo cáo.

Test cho cả full return và partial return (assert `coins_reward`), bằng unit test và bằng test PG nâng cấp: thêm
biến thể 3 vào `t27d_upgrade_pg_test.go` với R1 ở `PENDING_APPROVAL`.

## P2-2 — `settle_order_to_pending_tx` thiếu lọc `p.status` cho dòng legacy

`service.rs` khoảng 14518-14579. Khi settle, chỉ nhận allocation có payment ở `succeeded` hoặc `refunded`, hoặc COD
`pending` (dùng các `PaymentRecord` đã khoá ở `_locked_groups`). Nhánh `OR` chỉ để backfill `order_code`, không được
settle. Test PG: payment cũ `expired` hoặc `superseded` có allocation `held` và `order_code` NULL đứng cạnh payment
`succeeded` thì chỉ được backfill, không được settle.

## P2-1 — runbook xử lý tay (chỉ sửa báo cáo, không sửa code)

Viết lại runbook trong báo cáo vòng 4:
- Endpoint đúng `POST /api/v1/admin/payments/{payment_id}/refund`, có header `Idempotency-Key` và body đúng
  `handlers_payment.go`.
- Khoá idempotency dùng prefix không nằm trong danh sách cấm, ví dụ `manual-deploy-cancel-surcharge:...`.
- SQL 1 hiện `pending_cancel_compensation` và loại các đơn mà watchdog sẽ tự xử lý. Cảnh báo rõ: không hoàn tiền cho
  đơn `COMPLETED`.
- SQL 2 tính `committed_refund_vnd` từ bảng `refunds` và chỉ hoàn phần còn lại.
- Kiểm tên bảng và cột bằng migration.

## P3 (sửa nếu rẻ, mỗi mục một dòng trong báo cáo)

1. `ExtendReturnDeadline` trong test whole-row đang là no-op. Truyền `now.Add(49*time.Hour)` và assert `extended`.
2. Upgrade (b):
   - gọi thêm writer `SaveOrderCompensationRefundLegs` trên dòng đã nâng cấp;
   - đưa kiểm `ParseRefundLegs` vào test PG, hoặc sửa câu trong báo cáo cho đúng.
   Upgrade (a): thêm một tick `ScanRefundingReturns` trong lúc R1 và R2 còn PENDING, assert không có thêm lời gọi
   `CreateRefund`.
3. Cho memory store xoá legs giống Postgres trên mọi `REFUNDING -> ESCALATED`.
4. Log warn khi `SaveOrderCompensationRefundLegs` lỗi (`address_update.go:2451`).
5. `SaveReturnRefundLegs`:
   - kiểm thêm `RefundAttempt` đúng attempt của caller (từ chối ghi khi attempt đã đổi);
   - `RefundAmountVND` lấy từ tổng legs đã lưu, không lấy từ tổng caller truyền vào.

## Kiểm tra phải xanh

- `services/order`: `gofmt -l .` rỗng, `golangci-lint run ./...`, `go test -race -count=1 ./...`,
  `go test -c ./internal/store/ ./internal/service/`.
- `services/payment`: `cargo fmt --all -- --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`,
  `cargo test --no-run`.
- `buf lint` nếu đụng proto (không nên).

## Báo cáo

Ghi `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t27f-round4-report.md`:
- từng mục: nguyên nhân, sửa ở `file:dòng`, test đỏ rồi xanh;
- runbook đã sửa (bản để đưa vào release notes tàu 4);
- kết quả các lệnh kiểm.
