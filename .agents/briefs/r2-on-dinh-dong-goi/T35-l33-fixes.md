# T35 — sửa 3 mục L-33 còn sống: REF-03, REF-04(b), COD-02

- Nhánh `feat/r2-odg-l33`, worktree riêng (manager tạo và ghi đường dẫn trong prompt). Không commit, manager commit.
- Nguồn phân tích: `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t32-l33-triage.md`, mục 4.1, 4.3 và 4.8. Đọc kỹ trước khi sửa.
- Manager đã kiểm lại code tại `7742bf7c` và cấu hình prod (chỉ đọc):
  - ZALOPAY bật (mock);
  - `PAYMENT_SELLER_HOLD_HOURS=72`;
  - phí COD 0 bps;
  - toàn bộ đơn là STOREFRONT.

## Cách làm, bắt buộc theo thứ tự cho từng mục

1. Viết test tái hiện lỗi, chạy trên Postgres thật, thấy **đỏ**. Ghi output đỏ vào báo cáo.
2. Sửa tối thiểu.
3. Chạy lại test, thấy **xanh**.
4. Grep `skipping` và `--- SKIP` trong log: phải ra 0 dòng. Test báo "ok" nhưng không có DB thì không tính.

Postgres tạm:
```bash
docker run -d --name t35-pg-$$ -e POSTGRES_USER=nexusmart -e POSTGRES_PASSWORD=testdb_ephemeral_pw -e POSTGRES_DB=postgres \
  -p 127.0.0.1::5432 --tmpfs /var/lib/postgresql/data:rw postgres:16-alpine postgres -c max_connections=200
# psql ... -d postgres -c "create database payment_db" (bắt buộc -d postgres); tương tự order_db
# TEST_PAYMENT_DB_URL / TEST_ORDER_DB_URL trỏ vào cổng vừa map
```
Dọn container khi xong. Dùng `DOCKER_CONFIG=$HOME/.docker-nocreds`.

## REF-03 (`services/order`)

**Lỗi:** trả hàng do người mua chịu phí, hoàn qua VietQR hoặc COD. Lệnh hoàn nằm `PENDING` chờ chuyển khoản. Trong lúc đó `executeRefundingSideEffects` trả về sớm (`returns.go` khoảng dòng 1725) trước `recordReturnShippingFeeIfNeeded`, nên `payment` chưa biết phần phí người mua chịu.

**Sửa:**
- Ngay khi mọi leg hoàn đã được tạo, và yêu cầu không ở `PENDING_APPROVAL`, gọi `recordReturnShippingFeeIfNeeded` khi đủ ba điều kiện: `ReturnFeeBearer == BUYER`, `ReturnFeeVND > 0`, `!ReturnFeeRecorded`.
- Làm tương tự cho nhánh legacy nếu có.
- `RecordReturnShippingFee` idempotent theo `return_id`. Kiểm lại điều đó trong `services/payment` trước khi dựa vào nó.
- Mở rộng `FindReturnsPendingFeeRecord` (`services/order/queries/orders.sql`) để quét cả `REFUNDING` + `BUYER` + không `PENDING_APPROVAL`, đủ để watchdog gọi lại khi lần đầu lỗi mạng.
- Sinh lại bằng `cd services/order && sqlc generate`. Không sửa tay file sinh.
- Cập nhật `memory_returns.go` cho khớp.

**Không được đổi:**
- Phí do người bán chịu (`SELLER`): giữ nguyên thời điểm và tài khoản `seller_fee_receivable:<shop>`.
- Tổng tiền hoàn và số leg.
- Trạng thái `REFUNDED` chỉ đến khi mọi leg đã settle.

**Test đỏ trước:**
- Store PG: `FindReturnsPendingFeeRecord` bỏ qua `REFUNDING` + `BUYER`. Đặt trong `services/order/internal/store/r2_money_pg_test.go` hoặc file PG cùng gói.
- Service: với VietQR, refund trả `PENDING` thì `RecordReturnShippingFee` hiện không được gọi; sau khi sửa phải được gọi đúng một lần và đúng số tiền.
- Ca seller chịu phí: hành vi không đổi.

## REF-04(b) (`services/payment`)

**Lỗi:** `REQUEST_TOPUP` nhận cả payment `ZALOPAY` (`service.rs` khoảng dòng 7270 ở bước kiểm trước và 7519 ở bước kiểm trong transaction), sau đó sinh mã chuyển bù `VIETQR`.

**Sửa:**
- Chỉ cho chuyển bù khi `method == "VIETQR"`. Method khác trả `PaymentError::ReconciliationTopupNotApplicable` với thông điệp rõ ràng.
- Sửa ở cả hai chỗ kiểm.

**Test đỏ trước:** đặt trong `services/payment/tests/r2_money_pg_integration.rs`.
- Payment `ZALOPAY` 500.000, item thiếu tiền `provider='zalopay'`, gọi `RequestTopup`: hiện tại `Ok`, sau khi sửa phải `Err(ReconciliationTopupNotApplicable)`.
- Ca VIETQR thiếu tiền vẫn chuyển bù được như cũ.

Không sửa `web/`.

## COD-02 (`services/payment`)

**Lỗi:** `collect_cod_order_allocations_tx` (`service.rs` khoảng dòng 12914) ghi đè `tracking_code` và `carrier_code` dù allocation đã đối soát CSV (`cod_reconciled_at IS NOT NULL`).

**Sửa:** khi đã đối soát thì giữ nguyên mã cũ; khi chưa đối soát thì giữ hành vi hiện tại.

**Test đỏ trước:** đặt trong `services/payment/tests/pg_integration.rs` hoặc `r2_money_pg_integration.rs`.
- Thứ tự sự kiện: collect COD chưa có tracking → import CSV khớp theo `order_code` với `TRK-CSV-1` → `order.delivered` đến muộn với `TRK-OLD` → import lại đúng CSV đó.
- Hiện tại ra `missing_local`. Sau khi sửa phải ra `already_reconciled` và `tracking_code == "TRK-CSV-1"`.

## Điều kiện nghiệm thu thêm (điều phối duyệt 13/12)

**REF-03**
1. Test cả hai đường:
   - phí BUYER ghi ngay ở `REFUNDING`, rồi return chuyển sang `REFUNDED`;
   - watchdog quét cả `REFUNDING` lẫn `REFUNDED`.

   Trong cả hai đường, phí chỉ được ghi **đúng một lần**: `payment` chỉ có 1 bút toán `shipping_fee_payable` cho return đó, và mức trần chỉ bị trừ một lần. Chứng minh `RecordReturnShippingFee` idempotent theo return bằng test, không chỉ đọc code.
2. Liệt kê mọi chuyển trạng thái đi ra từ `REFUNDING` trong `services/order/internal/statemachine` và `returns.go`.
   - Có đường nào khác `REFUNDED` (huỷ, từ chối, quay về xử lý tay...): xử lý phí đã ghi sớm trên đường đó, kèm test.
   - Không có đường nào: ghi rõ trong báo cáo, kèm `file:dòng`.
3. Test đúng kịch bản lỗi gốc: admin hoàn tay chen vào khoảng chờ chuyển khoản. Sau khi sửa, tổng tiền hoàn không vượt (đã thu − phí người mua chịu). Có thể là test PG ở `payment` (CreateRefund thủ công bị chặn khi đã ghi phí), kết hợp test service ở `order` cho thứ tự gọi.

**REF-04(b)**
4. Không sửa web. Message của lỗi mới phải giữ tiền tố `RECONCILIATION_TOPUP_NOT_APPLICABLE:` như lỗi hiện có, để BFF vẫn map ra 409 (`a14-topup.route.test.mjs`) và admin hiện đúng câu báo (`web/src/features/admin/AdminReconciliationHelpers.ts:115`). Kiểm `Display` của `PaymentError` và cách chuyển sang gRPC status để chắc chắn.

**COD-02**
5. Test đủ chuỗi: nhập CSV đối soát → `order.delivered` đến muộn → nhập lại đúng file đó. Lần nhập lại ra 0 `cod_missing_local`; `tracking_code` và `carrier_code` giữ nguyên.

**Chung**
6. Test PG trên Postgres thật, grep `skipping` ra 0. Chạy thêm:
   - `cargo test` và clippy `-D warnings` cho payment;
   - `go test -race` cho order;
   - `sqlc generate`, sau đó `git status` chỉ được có diff ở chỗ query đã sửa.

## Phạm vi

- **Được sửa:** `services/order/internal/service/`, `services/order/internal/store/`, `services/order/queries/orders.sql`, `services/order/internal/db/` (chỉ qua `sqlc generate`), `services/payment/src/service.rs`, `services/payment/tests/`.
- **Cấm:**
  - migration, `proto/`, `gen/go`;
  - `web/`, `services/gateway`, các service khác;
  - `docs/` trừ `docs/contracts.md`, và chỉ khi hành vi API đổi. REF-04(b) đổi lỗi trả về của `REQUEST_TOPUP`: ghi một dòng trong contracts nếu ở đó có mô tả `REQUEST_TOPUP`.

## Lệnh phải xanh

```bash
cd services/order && gofmt -l . && go vet ./... && golangci-lint run ./... && go test -race -count=1 ./...
cd services/order && TEST_ORDER_DB_URL=... go test -race -count=1 -v ./internal/store/ ./internal/service/ 2>&1 | grep -cE 'skipping|--- SKIP'   # phải ra 0
cd services/payment && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
cd services/payment && TEST_PAYMENT_DB_URL=... cargo test --test r2_money_pg_integration --test pg_integration -- --nocapture 2>&1 | grep -ciE 'skipping|ignored;'   # 0 skip, 0 ignored
```

## Báo cáo

- Mỗi mục: output đỏ trước khi sửa, diff, output xanh sau khi sửa.
- Tổng số test PG đã chạy và số skip (phải là 0).
- Rủi ro còn lại, nếu có.
