# Release notes: chuyến T27 (L-29, hoàn phụ phí đổi địa chỉ)

Chuyến riêng, chạy ngay sau khi tàu 4 deploy healthy. Chỉ chở T27: thay đổi tiền, có migration `0028`, nên đi riêng để
khoanh lỗi và quay lui dễ hơn.

## Thay đổi gì

Đơn đã trả phụ phí đổi địa chỉ bằng một payment thứ hai (`address-surcharge:<change_id>`) giờ được hoàn đúng:
- **Hoàn theo từng payment:** huỷ đơn, giao thất bại và trả hàng (toàn phần hoặc một phần) hoàn từ payment chính và từ
  payment phụ phí, đúng số tiền của từng payment.
  - Trước đây order đòi `TotalPayableVND` (đã cộng phụ phí) trên payment chính.
  - Payment từ chối vì vượt số đã trả, nên người mua thiếu phần phụ phí.
- **Kế hoạch hoàn được đóng băng:** kế hoạch hoàn theo từng payment ghi vào `return_requests.refund_legs_json` và
  `orders.compensation_refund_legs_json`.
  - Order chết giữa chừng thì lần sau đọc lại `ListRefunds` của payment, không lập lại kế hoạch.
  - Nhờ vậy không hoàn đúp, không hoàn thiếu.
- **Duyệt hoàn tiền lớn hai người (F11):** tính trên tổng cả thao tác (`operation_total_vnd`), không tính riêng từng
  payment.
- **Quyết toán khi đơn hoàn tất:**
  - Phụ phí đã thu được quyết toán vào `shipping_fee_payable` (`order.completed` mang `surcharge_refs`).
  - Dòng payment cũ hết hạn hoặc bị thay thế chỉ được điền `order_code`, không bị quyết toán.
- **Thay đổi bị huỷ sau khi đã trả phụ phí** (`ABORTED`):
  - Watchdog hoàn lại tới khi xong (`surcharge_refund_done`).
  - Lỗi tạm thời thì thử lại có backoff.

Proto chỉ thêm trường:
- `Refund.affects_escrow = 24`;
- `CreateRefundRequest.operation_total_vnd = 8`;
- `RecordReturnShippingFeeRequest.surcharge_refs = 7`.

`docs/contracts.md` đã cập nhật. Không có migration payment.

## Migration `0028` (order)

Thêm 3 cột, đều có mặc định:
- `return_requests.refund_legs_json JSONB NOT NULL DEFAULT '[]'`;
- `orders.compensation_refund_legs_json JSONB NOT NULL DEFAULT '[]'`;
- `order_address_changes.surcharge_refund_done BOOLEAN NOT NULL DEFAULT FALSE`.

Kèm một partial index cho watchdog. Forward-only, không backfill.

- **Không backfill `surcharge_refund_done`:** dòng `ABORTED` đã trả phụ phí và đã được bản cũ hoàn thì watchdog gọi lại
  `CreateRefund` với đúng khoá `address-surcharge-refund:<change_id>`. Payment trả lại refund cũ (`already_existed`) trước
  mọi kiểm trần, rồi order đánh dấu xong. Dòng mà bản cũ hoàn lỗi thì giờ được hoàn thật. Đó là tiền người mua đang bị
  nợ, backfill `TRUE` sẽ khoá mất.
- **Tương thích ngược:** bản order cũ dùng danh sách cột tường minh (sqlc), nên đọc và ghi được schema `0028`. Cột mới
  nhận giá trị mặc định.

## Kiểm trên prod trước deploy (13/12, chỉ đọc)

Chạy với `default_transaction_read_only=on`:
- `order_address_changes`: 0 dòng;
- `orders`: 5 dòng, là 5 đơn COD demo;
- `return_requests` đang `REFUNDING`: 0 dòng;
- `payment_db.refunds` có khoá `address-surcharge-refund:%`: 0 dòng.

Vậy trên prod hiện không có đơn nào rơi vào các ca nâng cấp. Runbook xử lý tay dự kiến không có ứng viên.

## Bằng chứng

- **Review:** re-review độc lập vòng 4 (T27g) ĐẠT, 0 P0/P1/P2 trong code. Các P3 về test đã bổ sung ở vòng 5 và T27i.
- **test-db:**
  - pre-flight trên `d1681c11`: 11/11, 0 skip;
  - trên nhánh rebase lên tàu 4: chạy lại đầy đủ;
  - test nâng cấp dựng schema `0027`, seed dữ liệu, rồi chạy `0028`. Gồm:
    - return đang `REFUNDING` với R1 đã tạo;
    - R1 còn `PENDING_APPROVAL` lúc order chết;
    - dòng cũ có cột mới rỗng;
    - phụ phí `ABORTED` đã hoàn ở bản cũ.
- **Pre-flight e2e và e2e-web trên `d1681c11`:** phiên điều phối chạy.

## Sau deploy (chỉ đọc)

1. Log order có `database migrations applied`, và cả 3 cột đều có:
   ```sql
   SELECT table_name, column_name FROM information_schema.columns
   WHERE (table_name, column_name) IN (('return_requests','refund_legs_json'),
         ('orders','compensation_refund_legs_json'), ('order_address_changes','surcharge_refund_done'));
   ```
   Kỳ vọng 3 dòng.
2. Chạy Bước 1 của runbook với `<deploy_start_utc>` là giờ bắt đầu deploy. Kỳ vọng 0 dòng.
3. Log order không có `failed to refund prepaid address-change surcharge` lặp lại.

## Cửa sổ deploy và xử lý tay

Trong lúc đổi bản, `order` cũ có thể chạy cùng `payment` mới. Một đơn đã trả phụ phí bị huỷ đúng lúc đó có thể chỉ được
hoàn phần payment chính.

Cách xử lý: `docs/research/on-dinh-dong-goi/runbook-t27-phu-phi.md`. Runbook chỉ áp dụng cho đơn `CANCELLED`, không bao
giờ cho đơn `COMPLETED`.

## Quay lui

- Auto-deploy tự quay về bản trước nếu không healthy.
- `0028` giữ nguyên, vì forward-only và bản cũ chạy được trên schema mới.
- Nếu quay lui sau khi bản mới đã chạy, các return hay đơn hoàn tiền nhiều payment đang dở sẽ quay về logic cũ, tức là có
  thể lại thiếu phần phụ phí. Lúc đó:
  - kiểm danh sách bằng Bước 1–2 của runbook, nhưng bỏ điều kiện `o.status = 'CANCELLED'` để xem cả return;
  - báo chủ dự án trước khi hoàn tay.
  - Prod hiện có 0 dòng như vậy.
