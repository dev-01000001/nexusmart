# T27j — người mua thấy và nhận đủ mọi lệnh hoàn, kể cả phụ phí đổi địa chỉ

Nhánh `feat/r2-odg-t27`, worktree `/Users/Apple/Document/nexusmart-on-dinh-dong-goi`, gốc `f02095ce`. Sửa tiếp T27 (L-29), không commit (manager commit).

## Đã thấy khi đi trình duyệt trên audit stack (f02095ce)

Dữ liệu thử: shop riêng `SiteE2E-mxlv0r4ods0x03`. Mỗi đơn trả trước VietQR 338.000₫ (P1); đổi sang địa chỉ phí cao hơn thì trả thêm 8.000₫ (P2); tổng 346.000₫.

**F1 (P1) — `ListRefunds` theo `order_id` bỏ sót lệnh hoàn phụ phí**
- Đơn C `NM-20261213-C9BBEE9E`, người mua huỷ:
  - payment_db có hai refund pending: `9a391edf` 338.000₫ trên P1 (order_id = id đơn) và `fdd21338` 8.000₫ trên P2 (order_id = `address-surcharge:d3931479-…`).
  - `orders.compensation_refund_legs_json` ghi đủ hai lệnh.
  - Nhưng `GET /api/v1/orders/{id}/refunds` chỉ trả lệnh 338.000₫. Trang đơn của người mua ghi "Hoàn tiền 1 lệnh · Chờ chuyển khoản 338.000₫", trong khi "Tổng thanh toán 346.000₫".
- Đơn A `NM-20261213-4934B7CA`, trả hàng, người bán chịu phí trả hàng 26.000₫:
  - DB có hai lệnh `d671db9d` 338.000₫ và `500116fc` 8.000₫.
  - Khối trả hàng ghi "Số tiền đang hoàn 346.000₫", còn danh sách lệnh chỉ có một lệnh 338.000₫.
- Admin (tab Hoàn tiền, lọc theo mã đơn) thấy đủ hai lệnh, vì lọc theo `order_code`.
- Nguyên nhân: điều kiện `$3` (order_id) trong `list_refunds` (`services/payment/src/service.rs`, cả câu đếm lẫn câu lấy danh sách, khoảng dòng 4996–5100) không khớp được refund có `r.order_id = 'address-surcharge:<change_id>'`. Allocation của phụ phí có `order_id = 'address-surcharge:<change_id>'` và `order_code` bằng mã đơn.

**F2 (P1, hệ quả của F1)** — người mua không có chỗ nhập tài khoản nhận cho lệnh 8.000₫, nên admin chỉ tất toán được lệnh đó bằng ghi chú chuyển tay.

**F3 (P3)** — ở trạng thái RECEIVED khi người mua chịu phí (đơn B `NM-20261213-63FE5B3A`, phí 26.000₫):
- hộp thoại trả hàng của người bán (`SellerReturnsClient.tsx`, "Hoàn dự kiến") hiện `refund_amount_vnd` = 346.000₫;
- trang người mua đã trừ phí và hiện 320.000₫ (`features/account/orderMeta.ts`);
- sang REFUNDING thì cả hai cùng ra 320.000₫.

Luồng B (người mua chịu phí) đã chạy hết trên UI và đúng: một lệnh 320.000₫ = 346.000 − 26.000, tất toán xong; sổ cái chuyển 26.000₫ từ escrow sang `shipping_fee_payable`. Không đụng logic này.

## Yêu cầu

1. **Sửa ở gốc, một chỗ.** `ListRefunds` theo `order_id` phải trả cả các leg phụ phí của đúng đơn đó.
   - Khớp bằng phép so bằng chắc chắn, không khớp lỏng theo chuỗi. Gợi ý: refund thuộc allocation phụ phí (`a.payment_id = r.payment_id AND a.order_id = r.order_id`) có `a.order_code` bằng `order_code` của allocation mà `order_id = $3`.
   - Chứng minh mọi allocation phụ phí luôn có `order_code` ngay khi tạo, chỉ ra code và test. Nếu không chứng minh được thì chọn cách khớp khác chắc chắn hơn và giải thích.
   - Sửa cả câu đếm `total` để phân trang đúng.
2. **Giữ nguyên phân quyền theo đối tượng.**
   - Người mua chỉ thấy refund của đơn mình (`owner_filter`, kiểm Forbidden hiện có).
   - Người bán không thấy refund của shop khác.
   - Admin cần `refunds.read`.
   - Test chứng minh người mua khác không thấy leg phụ phí, kể cả khi truy vấn theo id đơn hoặc theo `address-surcharge:<id>`.
3. **Rà mọi chỗ gọi `ListRefunds`** để kết quả mới (thêm leg phụ phí) không làm sai số:
   - order: `fetchCommittedRefundsForOrder` ở `address_update.go`, hiện khử trùng theo `refund_id`; giữ đúng và thêm test cho trường hợp truy vấn đơn chính đã trả leg phụ phí;
   - gateway: `handlers_payment.go` (`handleListOrderRefunds`, `handleAdminListRefunds`), `handlers_user.go:2305`, `audit_before.go:380`.

   Ghi kết luận cho từng chỗ.
4. **UI người mua** (`web/src/features/account/`, trang chi tiết đơn):
   - Hiện đủ mọi leg; tổng các leg bằng số tiền hoàn của đơn.
   - Leg phụ phí có nhãn dễ hiểu, ví dụ "Hoàn phụ phí đổi địa chỉ" (đối chiếu `.agents/briefs/thuat-ngu-chuan/glossary.md`). Không bao giờ hiện chuỗi `address-surcharge:`.
   - VietQR: **một** form tài khoản nhận áp cho mọi leg PENDING chưa có tài khoản của cùng đơn. Dùng route BFF hiện có `web/src/app/api/refunds/[id]/bank-account`, gọi cho từng leg. Nếu một leg lỗi thì báo rõ leg nào, không báo thành công giả.
   - Sau khi người mua nhập, admin tất toán từng leg mà không cần ghi chú tay.
5. **F3:** phần hiện số tiền của người bán dùng cùng quy tắc trừ phí như người mua trước REFUNDING. Dùng chung helper, không viết lại.
6. **Test:**
   - payment: test PG thật cho `list_refunds`. Phải có: người mua chủ đơn thấy 2 leg và `total` = 2; người mua khác bị Forbidden; admin thấy 2 leg; bộ lọc status vẫn đúng. Nếu có bản InMemory thì sửa cả bản đó.
   - order: unit test như mục 3.
   - web: unit test gộp leg và gửi tài khoản cho nhiều leg.
   - e2e Go, file mới `tests/e2e/59_t27j_surcharge_refund_legs_test.go`, dùng lại helper đổi địa chỉ có sẵn (xem `tests/e2e/46_a8_buyer_seller_w3b3_test.go`):
     - huỷ đơn VietQR đã trả phụ phí;
     - `GET /api/v1/orders/{id}/refunds` trả 2 leg, tổng = `total_payable_vnd`;
     - người mua khác nhận 403;
     - gửi tài khoản cho từng leg, admin tất toán từng leg, order `payment_status` sang REFUNDED.

## Phạm vi

- **Được sửa:** `services/payment/`, `services/order/`, `services/gateway/` (chỉ nếu cần), `web/src/features/account/`, `web/src/features/seller/` (F3), `web/src/app/api/refunds/` (chỉ nếu cần), `tests/e2e/`, `docs/contracts.md` (ghi rõ `ListRefunds(order_id)` có trả leg phụ phí).
- **Cấm:**
  - `web/src/features/seller/SellerFinanceClient.tsx`, `SellerFinancePayoutHelpers.ts`, `SellerFinancePayoutHelpers.test.mjs`, của phiên 3 (tàu 5); F3 chỉ sửa file trả hàng (`sellerReturns.ts`, `SellerReturnsClient.tsx` và test của chúng);
  - `web/src/app/(site)/`, của phiên 4;
  - `web/src/lib/server/error-map.ts`, của phiên 5;
  - sửa migration đã có;
  - `gen/go` sửa tay.

  Không cần migration mới hay đổi proto; nếu thấy bắt buộc thì dừng và báo trước.

## Lệnh phải xanh trước khi báo xong

```bash
cd services/payment && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
cd services/order && gofmt -l . && golangci-lint run ./... && go test -race ./...
cd services/gateway && go test -race ./...   # nếu có sửa
cd tests/e2e && go vet ./...                 # chỉ biên dịch; manager chạy e2e
cd web && npm run lint && npm run format:check && npm run test:unit
cd web && NEXT_DIST_DIR=.next-t27j npm run build   # xong thì hoàn nguyên web/tsconfig.json
```

**Test PG phải chạy trên Postgres thật, 0 skipping.** Postgres tạm:
```bash
docker run -d --name t27j-pg -e POSTGRES_USER=nexusmart -e POSTGRES_PASSWORD=testdb_ephemeral_pw -e POSTGRES_DB=postgres -p 127.0.0.1::5432 --tmpfs /var/lib/postgresql/data:rw postgres:16-alpine postgres -c max_connections=200
# tạo payment_db và order_db, đặt TEST_PAYMENT_DB_URL / TEST_ORDER_DB_URL rồi chạy:
cd services/payment && cargo test --no-fail-fast -- --nocapture 2>&1 | tee /tmp/t27j-pay.log
cd services/order && go test -count=1 -p 1 ./... 2>&1 | tee /tmp/t27j-order.log
grep -c "skipping\|--- SKIP" /tmp/t27j-pay.log /tmp/t27j-order.log   # phải ra 0
docker rm -f t27j-pg
```
Riêng `pg_f10_parallel_watchdogs...` có thể fail do tải máy (L-36). Nếu fail thì chạy lại riêng test đó và ghi kết quả.

## Báo cáo

Liệt kê:
- file đã sửa;
- cách khớp đã chọn, kèm lý do;
- kết luận cho từng chỗ gọi `ListRefunds`;
- output các lệnh trên, kèm số skipping;
- phần chưa làm.
