# T27d — T27 vòng 3: sửa theo test-db thật và re-review T27c

Đọc `CHUNG.md` cùng thư mục trước. Làm tiếp trên uncommitted diff T27 vòng 2 trong
`/Users/Apple/Document/nexusmart-on-dinh-dong-goi` (HEAD hiện là `64a885bc`, đã gồm bản sửa e2e P2_4; không đụng
`tests/e2e/20_payment_ops_test.go` P2_4). Giữ nguyên thiết kế A–E của `T27b-round2.md`. Không commit.

Nguồn phát hiện:
- `make test-db` thật do manager chạy trên vòng 2: `.runs/on-dinh-dong-goi/t27/testdb3.log` (đường dẫn gốc
  `/Users/Apple/Document/nexusmart/.runs/...`). Kết quả 9 passed, 2 failed (`order`, `payment`).
- Re-review độc lập: `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t27c-review2-report.md`.

Mỗi mục sửa phải có test tái hiện đỏ trước khi sửa, xanh sau khi sửa (ghi lại kết quả đỏ trong báo cáo).

## P0 — `refund_legs_json` bị ghi NULL vào cột NOT NULL (review không bắt được, test-db bắt được)

Lỗi thật trên Postgres:
- `postgres_w3a_test.go:1176` `ApplyReturnShipmentUpdate(delivering)`
- `postgres_w3a_test.go:1544` `D9Bis9_OutboxInsertHoldsOrderLockInterleaved/ApplyReturnShipmentUpdate`
- `r2_money_pg_test.go:479` `ApplyReturnShipmentUpdate(cancelled)`
- `tron_bo_0912_pg_test.go:183` `TransitionReturnExchange`

Tất cả: `null value in column "refund_legs_json" of relation "return_requests" violates not-null constraint`.
Đây là hàm store chạy ở prod, nên luồng cập nhật vận đơn trả hàng và đổi hàng sẽ vỡ nếu lên prod.

Việc phải làm:
1. Tìm đúng đường đọc nào đưa cho `UpdateReturnRequest` (whole-row update, `queries/orders.sql` khoảng dòng 677,
   `refund_legs_json = $31`) một struct thiếu cột này: mapper viết tay, scan riêng, chuyển đổi domain ↔ db, hay
   memory store. Ghi `file:dòng` vào báo cáo.
2. Chọn cách sửa và nêu lý do:
   - Nếu chỉ `SaveReturnRefundLegs` (query có `update_refund_legs`) được phép ghi legs, thì bỏ
     `refund_legs_json` khỏi whole-row update. Cách này cũng chặn việc một bản ghi cũ ghi đè legs vừa đóng băng.
   - Nếu có caller thật sự ghi legs qua `$31`, thì sửa mapper cho đủ và thêm `COALESCE`.
3. Rà mọi writer và mọi row mapper (Postgres và memory store) cho cả 3 cột mới của `0028`:
   `return_requests.refund_legs_json`, `orders.compensation_refund_legs_json`,
   `order_address_changes.surcharge_refund_done`. Mỗi update whole-row không được xoá hoặc làm NULL giá trị đã lưu.
   Ghi bảng rà vào báo cáo.
4. Test PG mới: đóng băng legs khác rỗng, rồi gọi `ApplyReturnShipmentUpdate`, `TransitionReturnExchange` và mọi
   đường whole-row update khác, rồi assert legs vẫn nguyên. 4 test cũ ở trên phải xanh mà không sửa test.

## P1-4 (T27c) — `RecordPaymentRefunded` và nghĩa của giá trị bool

Test `t27_ledger_c_pg_test.go:121,156,174` đòi `(true, nil)` cho event mới. Postgres store trả `(false, nil)` cho event
mới (`postgres.go:3382`) và `(true, nil)` cho event trùng (`postgres.go:3180`).

Trước khi sửa test, kiểm tra 3 điều và ghi kết quả:
1. Memory store `RecordPaymentRefunded` trả cùng nghĩa với Postgres không. Nếu memory trả `true` khi áp dụng lần
   đầu, thì unit test đang xanh trên nghĩa sai. Đó là lỗi code: sửa cho hai store cùng nghĩa.
2. Mọi caller mà T27 thêm hoặc sửa có rẽ nhánh theo giá trị bool này không, và rẽ theo nghĩa nào.
3. Nghĩa đúng ("đã áp dụng" hay "đã xử lý trước đó") theo tên biến và theo caller cũ ở `5989ec86`.

Sau đó mới sửa test (hoặc code) cho khớp nghĩa đúng, và kiểm cả trường hợp event trùng.

## P1-3 (T27c) — backfill `order_code` bỏ sót allocation phụ phí

`services/payment/src/service.rs` khoảng 14504, 14535, 14554: điều kiện backfill dùng `a.order_id == order_id` / `$4`.
Sửa cho backfill trên toàn bộ `match_refs` (`[order_id, ...surcharge_refs]`), giữ nguyên thứ tự khoá đã đạt.
Test đỏ sẵn: `pg_t27_inv4_order_completed_aborted_isolation_and_null_order_code_backfill` (dòng 825).

## P1-1 (T27c) — leg chưa từng tạo bị đóng băng số tiền cũ, kẹt `RefundExceedsPaid` vĩnh viễn

Kịch bản trong báo cáo T27c (F11 chờ duyệt, có hoàn tay 5.000₫ trên P2 xen giữa; và nhánh
`compensation_refund_legs_json` khi `CreateRefund(P2)` timeout). Sửa trong khuôn khổ thiết kế B:
- Chỉ leg chưa từng tồn tại trong `payment_db` (key chưa có trong `ListRefunds`) được phép tính lại.
- Khi `CreateRefund` của leg đó trả `RefundExceedsPaid`, đọc lại `ListRefunds`, tính lại đúng leg đó theo số còn
  hoàn được của payment ấy (giảm, hoặc bỏ nếu còn 0), lưu legs mới, rồi tiếp tục.
- Leg đã tạo (có refund_id, hoặc key đã có trong payment) giữ nguyên số tiền.
- `rr.RefundAmountVND` và `ComputeEffectiveReturnRefunded` phải khớp tổng legs sau khi tính lại. Ghi timeline nếu
  số tiền giảm.
Test: cả nhánh return (F11) và nhánh compensation, assert return/đơn không kẹt và tổng hoàn đúng.

## P1-2 (T27c) — return đang REFUNDING qua cửa sổ nâng cấp làm rơi leg R1

`returns.go:1270-1275, 1306-1324`. Luôn hợp nhất kết quả `hydrateCommittedReturnLegs` (refund đã có trong payment
khớp key của attempt này) với các leg còn thiếu do `planFrozenOrderRefundLegs` lập, cho cùng attempt. Không dừng sớm
khi `rr.RefundID != ""` mà legs rỗng, nếu đơn có phụ phí đã áp dụng và đã trả. `rr.RefundAmountVND` không bị ghi
đè thành số của riêng leg phụ phí. Test cho cả trường hợp A và B trong báo cáo T27c, gồm partial return, và assert
không chốt REFUNDED khi R1 còn PENDING.

## P2-1 (T27c) — phụ phí abort rồi mới được trả nhưng `surcharge_payment_id` rỗng

`handlers.go:77-101`, `address_update.go` (khoảng 1633-1938), `queries/orders.sql` (khoảng 1359-1409). Khi
`payment.succeeded` khớp `address-surcharge:<ch_id>` mà `surcharge_payment_id` rỗng, lưu `in.PaymentID` vào
`surcharge_payment_id` (chỉ khi đang rỗng), rồi hoàn như nhánh thường. Áp dụng cho cả nhánh
`AWAITING_SURCHARGE_PAYMENT` rồi abort. Test: hoàn đúng một lần, watchdog nhặt được nếu hoàn inline lỗi.

## P2-2 (T27c) — test pass giả

`t27b_round2_test.go:678-757` subtest `SurchargeOnly_AboveThreshold_RequiresApproval`: nối
`h.payment.onListRefunds = pm.handleListRefunds`, assert có gọi `CreateRefund` tới P2 và
`pm.byIdemKey[surKey].Status == PENDING_APPROVAL`.

Bảng rolling deploy (mục 4 báo cáo vòng 2) có 3 ô chưa chính xác theo T27c mục P2-2.2. Không sửa code cho các ô đó.
Viết lại bảng đúng vào báo cáo vòng 3, kèm hướng xử lý tay cho ca "old order + new payment, cancel: P2 nằm ở held"
để đưa vào release notes tàu 3.

## Test e2e assert hành vi cũ

Bài học P2_4: test e2e có thể assert hành vi mà T27 cố ý đổi. Grep `tests/e2e` và `tests/e2e-web` cho các assert về
hoàn tiền nhiều payment, phụ phí đổi địa chỉ, ngưỡng duyệt F11, `order_code`, `refunded_vnd`, trạng thái return
REFUNDING/REFUNDED, `RecordReturnShippingFee`. Liệt kê từng bài có thể bị ảnh hưởng (file:dòng, vì sao). Chỉ sửa
assert khi chứng minh được bằng số tiền rằng hành vi mới đúng; ghi rõ trong báo cáo. Không chạy e2e.

## Hai bài kiểm nâng cấp trên Postgres thật (điều kiện lên tàu)

T27 đổi luồng hoàn tiền đang chạy ở prod. Viết thành test PG (chạy trong `make test-db`, dùng DB tạm của test,
không đụng prod):

- **(a) Return đang REFUNDING ngay lúc nâng cấp.** Dựng DB ở schema `0027` (trước `0028`) với dữ liệu kiểu
  `5989ec86`: đơn có P1 và phụ phí P2 đã áp dụng và đã trả; return ở REFUNDING. Làm cả hai biến thể:
  `refund_id = R1` đã lưu, và `refund_id` rỗng nhưng R1 đã có ở payment (PENDING). Chạy migration `0028`, rồi
  chạy đường mới (`executeRefundingSideEffects` hoặc watchdog `ScanRefundingReturns`, mock payment `ListRefunds`
  và `CreateRefund` theo đúng ledger). Assert:
  - không chốt REFUNDED khi R1 còn PENDING;
  - P2 được hoàn đúng một lần;
  - chỉ chốt REFUNDED khi mọi leg đã settle;
  - `refunded_vnd` và `RefundAmountVND` đúng tổng.
- **(b) Dòng cũ có trước `0028`.** Trên DB `0027` có `return_requests`, `orders`, `order_address_changes` ở nhiều
  trạng thái (REQUESTED, APPROVED, REFUNDING có hoặc không có `refund_id`, REFUNDED, EXCHANGED; đơn có hoặc không
  có `pending_*_compensation`; phụ phí ABORTED đã trả và chưa trả). Chạy `0028`. Sau đó binary mới phải đọc và ghi
  mọi dòng đó qua mọi writer (gồm các hàm ở mục P0) mà không lỗi NOT NULL hay parse JSON.
  - Assert cột mới có giá trị mặc định đúng (`'[]'`, `FALSE`).
  - Assert dòng cũ đi đúng nhánh fallback (`rr.RefundID` cũ).
  - Nếu code có chỗ nào chấp nhận `refund_legs_json` là NULL hoặc chuỗi rỗng khi đọc, thì xử lý như `[]`.

## Kiểm tra phải xanh trước khi báo xong

- `make proto` không đổi gì thêm (hoặc đổi đúng phần của T27), `buf lint`.
- `services/order`: `gofmt -l .` rỗng, `golangci-lint run ./...`, `go test -race ./...`.
- `services/payment`: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`.
- `services/gateway`, `pkg/common`: lint và test nếu có đổi.
- `tests/e2e`: `gofmt -l .`, `go vet ./...`, `go build ./...` nếu có đổi.
- Không chạy `make test-db`, `make e2e`, docker. Manager chạy test-db sau.

## Báo cáo

Ghi `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t27d-round3-report.md`:
- Từng mục: nguyên nhân (`file:dòng`), cách sửa, test đỏ → xanh.
- Bảng rà 3 cột của `0028`.
- Kết quả 3 câu hỏi của P1-4.
- Danh sách e2e có thể bị ảnh hưởng và việc đã làm với từng bài.
- Bảng rolling deploy đã sửa, kèm ghi chú xử lý tay cho release notes.
- Kết quả từng lệnh kiểm tra.
- Phần chưa xong, nếu có.
