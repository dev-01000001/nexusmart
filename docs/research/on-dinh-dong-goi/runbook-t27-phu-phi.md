# Runbook xử lý tay phụ phí đổi địa chỉ khi deploy T27 (L-29)

Dùng cho release notes của chuyến tàu chở T27. Chỉ chạy khi có đơn bị huỷ trong cửa sổ deploy, lúc `order` bản cũ còn chạy cùng `payment` bản mới.
Bản này lấy từ re-review độc lập T27g (`.runs/on-dinh-dong-goi/agy/t27g-review4-report.md`, mục 4). Manager đã đối chiếu tên quyền, endpoint, body duyệt và cột `shipping_fee_vnd` của allocation phụ phí với mã nguồn.


> **CẢNH BÁO QUAN TRỌNG — TUYỆT ĐỐI KHÔNG HOÀN TIỀN CHO ĐƠN `COMPLETED`:**
> Quy trình hoàn tiền bên dưới **chỉ áp dụng cho đơn đã `CANCELLED`** có `pending_cancel_compensation = FALSE` phát sinh trong cửa sổ rolling deploy khi `order` bản cũ còn chạy cùng `payment` bản mới (và NATS `order.cancelled` xử lý `P1` trước lời gọi sync `CreateRefund`). **Không bao giờ** gọi hoàn tiền cho đơn có `status = 'COMPLETED'`: tiền phụ phí địa chỉ đã thu của đơn `COMPLETED` thuộc phần quyết toán phí vận chuyển (`shipping_fee_payable`), không phải khoản hoàn cho người mua.
>
> **Điều kiện trước khi chạy:** Thực hiện **sau khi** cả `payment` và `order` đã nâng cấp xong (đã áp migration `0028`).

### Bước 1 — Truy vấn danh sách ứng viên trên `order_db` (chỉ đọc)

```sql
-- Chạy trên order_db.
-- CHỈ lấy đơn CANCELLED mà watchdog KHÔNG còn theo dõi (pending_cancel_compensation = FALSE).
-- Các đơn có pending_cancel_compensation = TRUE hoặc order_address_changes.state = 'ABORTED'
-- sẽ được watchdog của bản mới tự thu hồi — KHÔNG xử lý tay.
SELECT
    o.id                         AS order_id,
    o.order_code,
    o.status,
    o.pending_cancel_compensation,
    o.total_payable_vnd,
    o.refunded_vnd,
    c.id                         AS change_id,
    'address-surcharge:' || c.id AS surcharge_order_ref,
    c.surcharge_payment_id,
    c.surcharge_amount_vnd,
    o.updated_at                 AS order_updated_at
FROM orders o
JOIN order_address_changes c
  ON c.order_id = o.id
WHERE o.status = 'CANCELLED'
  AND o.pending_cancel_compensation = FALSE
  AND o.updated_at >= '<deploy_start_utc>'::timestamptz
  AND c.needs_surcharge_payment = TRUE
  AND c.surcharge_paid = TRUE
  AND c.surcharge_payment_id <> ''
  AND c.state IN ('APPLIED', 'COMPLETED')
ORDER BY o.updated_at ASC;
```

*(Tùy chọn đối soát chỉ-đọc riêng cho đơn `COMPLETED` nếu nghi ngờ có đơn hoàn tất trong cửa sổ deploy bị rớt quyết toán phụ phí — **chỉ để kiểm tra `shipping_fee_payable`, tuyệt đối không chuyển sang Bước 3**: đổi `o.status = 'COMPLETED'` rồi kiểm tra `payment_shop_allocations.escrow_status = 'held'` trên `payment_db`.)*

### Bước 2 — Đối chiếu số tiền còn lại chưa hoàn trên `payment_db` (chỉ đọc)

```sql
-- Chạy trên payment_db. Thay danh sách UUID từ cột surcharge_payment_id của Bước 1.
WITH target_ids AS (
    SELECT unnest(ARRAY[
        '<surcharge_payment_id_1>',
        '<surcharge_payment_id_2>'
    ]::uuid[]) AS payment_id
),
committed AS (
    SELECT
        r.payment_id,
        COALESCE(SUM(r.amount_vnd), 0)::BIGINT AS committed_refund_vnd
    FROM refunds r
    JOIN target_ids t ON t.payment_id = r.payment_id
    WHERE r.status IN ('pending', 'completed', 'manual_review', 'pending_approval')
      AND r.affects_escrow = TRUE
      AND r.is_late_payment = FALSE
    GROUP BY r.payment_id
)
SELECT
    p.id                                                                            AS surcharge_payment_id,
    p.order_id                                                                      AS surcharge_order_ref,
    p.method                                                                        AS payment_method,
    p.status                                                                        AS payment_status,
    a.escrow_status,
    a.shipping_fee_vnd                                                              AS surcharge_paid_vnd,
    COALESCE(c.committed_refund_vnd, 0)::BIGINT                                     AS committed_refund_vnd,
    GREATEST(0, a.shipping_fee_vnd - a.buyer_return_fee_vnd - COALESCE(c.committed_refund_vnd, 0))::BIGINT
                                                                                    AS remaining_vnd
FROM payments p
JOIN target_ids t
  ON t.payment_id = p.id
JOIN payment_shop_allocations a
  ON a.payment_id = p.id
LEFT JOIN committed c
  ON c.payment_id = p.id
WHERE p.status = 'succeeded'
  AND a.escrow_status = 'held'
  AND a.order_id LIKE 'address-surcharge:%'
  AND GREATEST(0, a.shipping_fee_vnd - a.buyer_return_fee_vnd - COALESCE(c.committed_refund_vnd, 0)) > 0
ORDER BY p.created_at ASC;
```

Chỉ thực hiện Bước 3 cho các dòng trả về có **`remaining_vnd > 0`** và đã xác nhận ở Bước 1 có **`order_db.status = 'CANCELLED'`**, **`pending_cancel_compensation = FALSE`**.

### Bước 3 — Tạo yêu cầu hoàn tiền tay qua Gateway (hoàn đúng `remaining_vnd`)

- **Endpoint:** `POST /api/v1/admin/payments/{surcharge_payment_id}/refund`
- **Quyền yêu cầu:** **`refunds.create`** (`super_admin`, `admin`, `cskh`, `accountant`).
- **Header bắt buộc:** `Idempotency-Key: manual-deploy-cancel-surcharge:<order_id>:<surcharge_payment_id>`
  - **Không dùng** bất kỳ prefix nội bộ nào bị chặn (`order-cancel-refund:`, `order-return-refund:`, `superseded-late-refund:`, `late-webhook:`, `recon-refund:`, `recon-overpay:`, `refund-settle:`), vì `payment` sẽ từ chối `400 InvalidArgument` với mọi JWT người dùng/admin.
- **Body JSON:**
  ```json
  {
    "order_id": "address-surcharge:<change_id>",
    "amount_vnd": <remaining_vnd>,
    "reason": "Manual deploy reconciliation for cancelled order surcharge (<order_code>)"
  }
  ```

### Bước 4 — Duyệt 2 bước (nếu F11 kích hoạt) và xác nhận giải ngân

1. **Nếu response Bước 3 trả về `refund.status == "PENDING_APPROVAL"`** (phụ phí hoặc tổng hoàn tay 24h trên cùng `payment_id` đạt ngưỡng `PAYMENT_LARGE_REFUND_APPROVAL_VND`):
   - Nhân sự thứ hai (khác người tạo) có quyền **`refunds.approve`** (`super_admin`, `admin`, `accountant`) duyệt qua:
     - **Endpoint:** `POST /api/v1/admin/approvals/refund/{refund_id}/decide`
     - **Body JSON:** `{"approve": true, "note": "Approved manual deploy reconciliation for cancelled surcharge (<order_code>)"}`
2. **Hoàn tất giải ngân theo phương thức thanh toán:**
   - **ZaloPay:** `run_zalopay_refund_poller` tự động gửi `/v2/refund` và settle; sau khi settle, `order_db` tự cộng `orders.refunded_vnd` lên `P1 + P2` và đổi `orders.payment_status = 'REFUNDED'`.
   - **VietQR (hoàn tiền 2 bước):** Sau khi kế toán chuyển khoản thực tế cho người mua, xác nhận hoàn tất bằng quyền **`refunds.settle`** (`super_admin`, `admin`, `accountant`):
     - **Endpoint:** `POST /api/v1/admin/refunds/{refund_id}/settle`
     - **Header bắt buộc:** `Idempotency-Key: manual-deploy-settle-surcharge:<order_id>:<refund_id>`
     - **Body JSON:** `{"provider_refund_id": "<mã giao dịch ngân hàng nếu có>", "note": "Settled manual deploy surcharge refund (<order_code>)"}`
