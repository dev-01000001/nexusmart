# T40: chỉ mục VietQR có lựa chọn "Yêu cầu chuyển bù" (L-40, tàu 7)

Nhánh `feat/r2-odg-t7` (tách từ `release/r2-t6` = `f3ffa54d`), worktree `/Users/Apple/Document/nexusmart-odg-t7`. Đọc `web/CLAUDE.md`.

## Lỗi

Đơn ZaloPay 198.000, callback ký đúng nhưng chỉ chuyển 188.000. Mục đối soát `zalopay_mock` / `amount_mismatch`. Admin mở mục ở "Đối soát & sổ cái" → "Giao dịch lệch".

UI đưa lựa chọn "Yêu cầu chuyển bù (thiếu 10.000₫)", kèm ghi chú "Hệ thống sẽ tạo mã thanh toán VietQR…". Bấm gửi thì server trả 409 `RECONCILIATION_TOPUP_NOT_APPLICABLE`. Server chặn đúng: chỉ VietQR mới được chuyển bù (`services/payment/src/service.rs`, T35 REF-04(b)).

Hệ quả là admin bị mời làm một việc không làm được.

## Việc

1. Trong `canRequestReconciliationTopup` (`web/src/features/admin/AdminReconciliationHelpers.ts:210-227`), thêm điều kiện: chỉ trả `true` khi `item.provider` là VietQR.
   - Chuẩn hoá: `trim().toLowerCase()`, bắt đầu bằng `vietqr`. Phủ cả `vietqr` và `vietqr_mock`.
   - Tra danh sách giá trị `provider` thật trong `services/payment` để chắc không bỏ sót.
   - Hàm này đã được dùng cho lựa chọn mặc định khi mở mục (`AdminReconciliationClient.tsx:2477`, `2592`) và cho `topupEligible` trong form. Kiểm cả hai chỗ đều theo cùng điều kiện. Nếu chỗ nào tự tính riêng thì cho dùng hàm này.
   - Kiểu dữ liệu: `GatewayReconciliationQueueItem.provider` (`web/src/lib/gateway-types.ts:934`). Thêm `"provider"` vào `Pick` của tham số.
2. Thêm ca test vào `web/src/features/admin/AdminReconciliationHelpers.test.mjs`. Ca ZaloPay đỏ trước khi sửa.
   - ZaloPay chuyển thiếu → `false`.
   - `vietqr_mock` chuyển thiếu → `true`.
   - `VIETQR` viết hoa → `true`.
   - Thiếu `provider` → `false`.
   - Các ca cũ vẫn xanh.
3. Không đổi câu `RECONCILIATION_TOPUP_NOT_APPLICABLE_MESSAGE`. Server vẫn trả câu đó khi đơn không còn chờ thanh toán.

## Lệnh được chạy

- `npx prettier --check` và `npx eslint` trên file đã sửa.
- `node --test src/features/admin/AdminReconciliationHelpers.test.mjs`, hoặc lệnh test đúng mẫu của thư mục `web`.
- **Cấm:** `npm run build`, `docker`, `make`, test PG.
- Không commit.

## Phạm vi

- **Được sửa:** `web/src/features/admin/AdminReconciliationHelpers.ts`, test của nó, và `AdminReconciliationClient.tsx` chỉ khi bắt buộc.
- **Cấm:**
  - `web/src/app/api/admin/refunds/**`, `services/**`, `docs/` (T38 và T39 đang sửa);
  - `web/src/components/**`, `web/src/styles/**` (phiên 3).

## Báo cáo

- Diff, kèm `file:dòng`.
- Output test đỏ rồi xanh.
- Danh sách giá trị `provider` đã tra.
- Lệnh đã chạy.
