# T38: đơn trả hàng khách chịu phí ra `payment_status=REFUNDED` khi đã hoàn xong (L-38, tàu 7)

Nhánh `feat/r2-odg-t7` (tách từ `release/r2-t6` = `f3ffa54d`), worktree `/Users/Apple/Document/nexusmart-odg-t7`. Đọc `AGENTS.md`, skill `checkout-saga`.

## Lỗi

Đi trình duyệt trên audit, đơn VietQR 338.000 (hàng 320.000 + ship 18.000):
- trả hàng, admin phân xử khách chịu phí trả hàng 18.000;
- shop nhận hàng, lệnh hoàn 320.000 được tất toán.

Trạng thái cuối:
- return `REFUNDED`, `buyer_fee_withheld_vnd=18000`, `return_fee_recorded=true`, `refund_amount_vnd=320000`;
- đơn `RETURNED`, `refunded_vnd=320000`, `total_payable_vnd=338000`, `payment_status` vẫn `SUCCEEDED`;
- payment (Rust) đã coi khoản này hết (`payments.status=refunded`, allocation `escrow_status=refunded`).

Hậu quả: danh sách đơn của người mua ghi "Đang hoàn tiền" mãi. Đơn khách chịu phí nào cũng bị.

Nguyên nhân:
- `services/order/internal/store/postgres.go:3290-3300` (ApplyRefund, từ event `payment.refunded`) và `:3384` chỉ đặt `REFUNDED` khi `newRefunded >= TotalPayableVND`.
- Nhánh return → `REFUNDED` ở `postgres_returns.go:398-434` không làm gì với đơn đã `RETURNED`. Đơn chuyển `RETURNED` ngay lúc return sang `REFUNDING`.
- Bản bộ nhớ có cùng logic: `memory.go:2797`, `memory_returns.go`.

Điều phối chốt: sửa từ gốc ở `order`, không vá `web`.

## Yêu cầu

1. Khi return `REFUNDED`, phí khách chịu đã giữ lại (`BuyerFeeWithheldVND > 0`) và số đã hoàn + phí đã giữ >= `TotalPayableVND`, thì `orders.payment_status = "REFUNDED"`.
   - Dùng trạng thái có sẵn. Không thêm enum, proto hay migration.
   - Đồng bộ `checkout_groups.payment_status` bằng `shouldMarkGroupRefunded` (`store.go:45`), giống đường hoàn đủ hiện có (`postgres_returns.go:322-338`).
   - Dùng helper sẵn có: `ComputeEffectiveReturnRefunded` (`return_partial.go:274`), `BuyerReturnFeeDeductionVND`.
   - Viết điều kiện thành một hàm dùng chung, không chép hai lần.
2. Áp cho cả hai thứ tự sự kiện:
   - (a) return chuyển `REFUNDED` khi đơn đã `RETURNED`, hoặc vừa chuyển `RETURNED` trong cùng giao dịch;
   - (b) event `payment.refunded` tới sau khi return đã `REFUNDED` (consumer giao lại).
   - Nếu theo code thứ tự (b) không thể xảy ra, chứng minh bằng `file:dòng` trong báo cáo thay vì viết thêm code.
3. Giữ nguyên hành vi cũ, vẫn `SUCCEEDED`:
   - hoàn một phần thật sự: trả một phần sản phẩm và khách còn tiền chưa hoàn;
   - return còn `REFUNDING`, lệnh hoàn đang chờ chuyển khoản.
   Bên chịu phí `SELLER`/`PLATFORM` giữ đường hoàn đủ cũ.
4. Không thêm side effect so với đường hoàn đủ hiện có.
   - Liệt kê trong báo cáo mọi chỗ đọc `payment_status == REFUNDED` của đơn hoặc nhóm: outbox, thu hồi xu (`service/handlers.go:491`), thông báo, `payment_switch.go:465`, `lifecycle.go:606/1793`, `handlers.go:1072`, `memory.go:1160`…
   - Với mỗi chỗ, ghi rõ thay đổi này có kích hoạt nó không và vì sao không sai.
   - Không đổi trạng thái đơn, không đổi số tiền. Chỉ đổi `payment_status` của đơn và nhóm.
5. Idempotent: chạy lại hay sự kiện lặp không đổi thêm gì, không chèn thêm timeline.
6. Sửa cả bản Postgres lẫn bản bộ nhớ. Nếu cần đổi query thì sửa `queries/orders.sql` rồi chạy `sqlc generate`; không sửa tay file sinh. Có sẵn `UpdateOrderRefunded` (có tham số `PaymentStatus`) và `UpdateCheckoutGroupPaymentStatus`.

## Test (đỏ trước, rồi mới sửa)

- Unit test bản bộ nhớ, chạy được ngay:
  - (i) hoàn trừ phí → `REFUNDED`, nhóm `REFUNDED`;
  - (ii) thứ tự ngược ở yêu cầu 2(b), nếu có;
  - (iii) trả một phần thật sự → `SUCCEEDED`;
  - (iv) return còn `REFUNDING` → `SUCCEEDED`;
  - (v) bên bán chịu phí → `REFUNDED` như cũ;
  - (vi) chạy lại lần hai không đổi gì.
- PG test mới `services/order/internal/store/t38_buyer_fee_refunded_pg_test.go`, cùng các ca trên, theo mẫu `t36_timeline_order_pg_test.go` (bỏ qua khi thiếu `TEST_ORDER_DB_URL`, như các test PG khác). Manager chạy trên Postgres thật.
- Chạy unit test bản bộ nhớ khi chưa sửa và dán output đỏ vào báo cáo.

## Lệnh được chạy bây giờ (máy đang chạy gate)

`gofmt -l`, `go vet ./...`, `go build ./...`, `go test -count=1 ./internal/store/ ./internal/service/` trong `services/order`. Không `-race`, không DB.

**Cấm:** test PG (đặt `TEST_*_DB_URL`), `docker`, `make`, `cargo`, `npm run build`. Không commit.

## Phạm vi

- **Được sửa:** `services/order/**`. Không sửa migration đã có. Không thêm migration.
- **Cấm:** `services/payment`, `web/`, `proto/`, `gen/`, `docs/`. Hai swarm khác đang sửa `services/payment`, `web/src/app/api/admin/refunds`, `web/src/features/admin`, `docs/contracts.md`.
- Nếu `docs/contracts.md` cần thêm một câu, ghi đoạn đề xuất trong báo cáo, manager sẽ chuyển.

## Báo cáo

- Tóm tắt diff theo file, kèm `file:dòng`.
- Output đỏ trước khi sửa và xanh sau khi sửa.
- Danh sách side effect ở yêu cầu 4.
- Kết luận cho thứ tự (b).
- Lệnh đã chạy và kết quả.
- Đoạn đề xuất cho contracts, nếu có.
- Phần chưa xong.
