# T27g — Re-review độc lập T27 vòng 4 (chỉ đọc)

Đọc `CHUNG.md` cùng thư mục trước. Đây là review chỉ đọc:
- không sửa file nào trong repo, không commit;
- không chạy docker, `make test-db` hay `make e2e`;
- được chạy unit test (`go test`, `cargo test`) để kiểm một giả thuyết.

## Phạm vi

- Thư mục: `/Users/Apple/Document/nexusmart-on-dinh-dong-goi`.
- Đối tượng: toàn bộ uncommitted diff (T27 vòng 2, 3 và 4) so với HEAD. Trọng tâm là phần vòng 4 đổi.
- Tài liệu đối chiếu:
  - brief vòng 4: `.agents/briefs/r2-on-dinh-dong-goi/T27f-round4.md` trong worktree đó;
  - re-review vòng 3: `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t27e-review3-report.md`;
  - báo cáo vòng 4: `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t27f-round4-report.md`.

Không tin báo cáo vòng 4. Kiểm lại bằng cách đọc mã.

## Câu hỏi

1. **Từng phát hiện của T27e** (P1-1, P1-2, P2-1, P2-2, P3-1 đến P3-5): đã đóng thật chưa? Dựng lại đúng kịch bản số
   tiền của T27e và chạy qua mã mới.

2. **P1-2: `committedForPlan` và `externalCommitted`** (`services/order/internal/service/returns.go` khoảng 1430–1474):
   - R1 đang `PENDING_APPROVAL` rồi bị người duyệt từ chối (`REJECTED`/huỷ): lần quét sau có lập lại leg P1 đúng số
     tiền không, có kẹt không?
   - R1 được duyệt (sang `PENDING`) giữa lúc `fetchCommittedRefundsForOrder` chạy và lúc lập kế hoạch: có đếm hai lần
     R1 không?
   - Có một refund tay `PENDING_APPROVAL` khác (không phải leg của return) trên P1: kế hoạch có hoàn lố không?
   - Đơn MARKETPLACE có P1 dùng chung cho nhiều đơn con: số cộng thêm vào `ByPayment` có đúng phạm vi đơn con không?

3. **P3-5: `ExpectedRefundAttempt` và `RefundAmountVND = SumRefundLegsVND(merged)`:**
   - Liệt kê mọi chỗ đọc `RefundAmountVND` của return:
     - `coins_reward`;
     - điều kiện chốt `REFUNDED`;
     - thông báo, UI, BFF;
     - `BuyerReturnFeeDeductionVND`;
     - partial return dùng `RefundAmountVND` làm `operationTarget`.
   - Với trả hàng một phần, ghi đè bằng tổng legs có làm đổi số tiền mục tiêu không? Xét lúc mới tạo được một phần
     legs, và lúc legs có leg chưa tạo.
   - 5 chỗ gọi `SaveReturnRefundLegs` truyền `&attempt`. Khi bị từ chối vì attempt lệch:
     - caller xử lý ra sao: return có kẹt ở `REFUNDING` không;
     - có refund đã tạo ở payment mà order không bao giờ lưu không?

4. **P2-2: `payment_status_eligible_for_settlement`** (`services/payment/src/domain.rs`, `service.rs`
   `settle_order_to_pending_tx`):
   - Liệt kê mọi giá trị `payments.status` có thể có: migration, ZaloPay, VietQR, COD, payment phụ phí, đơn
     MARKETPLACE.
   - Có payment hợp lệ nào trước đây được settle mà giờ bị bỏ qua không, ví dụ `partially_refunded` hay COD đã
     `succeeded`?
   - Nếu bị bỏ qua thì tiền kẹt ở `escrow_liability` mãi.
   - Thứ tự khoá có còn `payments → payment_shop_allocations → ledger_accounts` không?

5. **Runbook mục 2 của báo cáo vòng 4** (bản này sẽ vào release notes, người vận hành chạy tay trên prod). Kiểm từng
   điểm bằng migration và mã:
   - **Cột và giá trị:** mọi cột và giá trị enum trong hai câu SQL đều có thật, đúng chữ hoa hay thường:
     - `orders`: `refunded_vnd`, `pending_cancel_compensation`, `updated_at`;
     - `order_address_changes`: `needs_surcharge_payment`, `surcharge_paid`, `surcharge_payment_id`,
       `surcharge_amount_vnd`, `state` cùng các giá trị `APPLIED`, `COMPLETED`;
     - `refunds`: `affects_escrow`, `is_late_payment`, cùng các giá trị status;
     - `payment_shop_allocations.shipping_fee_vnd`.
   - **Số tiền phụ phí:** allocation phụ phí có thật sự để số tiền phụ phí ở `shipping_fee_vnd` không?
   - **Body `POST /api/v1/admin/payments/{id}/refund`:**
     - gateway có nhận trường `order_id` không;
     - payment có kiểm `order_id` khớp với payment không;
     - quyền đúng tên chưa;
     - đường duyệt `POST /api/v1/admin/approvals/refund/{refund_id}/decide` có thật không.
   - **Kịch bản cửa sổ deploy** (order bản cũ chạy cùng payment bản mới, theo brief `T27d-round3.md` và
     `T27f-round4.md`):
     - runbook có bắt đúng các đơn bị ảnh hưởng không;
     - có bắt nhầm đơn mà bản mới sẽ tự xử lý, dẫn tới hoàn đúp không;
     - sau khi hoàn tay, watchdog hay luồng huỷ của bản mới có hoàn thêm lần nữa không?
   - **Đơn `COMPLETED`:** cảnh báo "không hoàn tiền cho đơn COMPLETED" có đúng không? Phụ phí người mua đã trả cho
     đơn hoàn tất thì sổ cái xử lý thế nào?

6. **Lỗi mới khác do vòng 4 sinh ra:** đọc toàn bộ phần diff vòng 4, nhất là `memory_returns.go`, `postgres_returns.go`,
   `store.go` và các test mới. Có test nào pass giả không?

## Báo cáo

Ghi `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t27g-review4-report.md`:
- kết luận đạt / chưa đạt;
- phát hiện xếp theo mức P0–P3, mỗi phát hiện có:
  - `file:dòng`;
  - kịch bản số tiền cụ thể;
  - độ tin cậy (đọc mã hay đã chạy test);
- bảng trạng thái từng phát hiện T27e;
- bản runbook đã sửa nếu runbook vòng 4 còn sai;
- những gì đã kiểm mà không thấy vấn đề.
