# Phân tích 3 test đỏ tại gate `g-r4` (`7d005f2c`)

## Bối cảnh chung

- `git log 62680f75..7d005f2c` không sửa bất kỳ file nào trong `services/promotion`, `services/payment`, `services/gateway`, `services/search` hay `tests/e2e` (chỉ sửa `services/assistant`, `evals/assistant`, `web/src/features/{assistant,site}`, `docs/contracts.md`, `bao-cao-do-an`).
- Trùng đúng khung giờ `gate-g-r4` (`14:49–15:17` ngày 12/12 trên `nexusmart-audit`), một stack thứ hai là `nexusmart-fix1212` chạy đồng thời trên cùng Docker Desktop VM (`.runs/walkthrough-1212/verify/`: `build.log` xong `14:54`, `e2e.log` chạy `14:53–15:04` mất `631.1s`, `e2e-web.log` `15:04–15:06`, `e2e-rerun.log` `15:07`, Playwright `l6-recheck` `15:09–15:12`). Hệ quả: cả `gate-g-r4/e2e.log` tăng từ `422.8s` (`g-chatux`) lên `927.5s` và `gate-g-r4/e2eweb.log` tăng từ `97.4s` lên `231.2s`.
- Tuy nhiên, tranh chấp I/O chỉ là **tác nhân kích hoạt**: Test 1 lộ **lỗi race thật trong test**, còn Test 2 và Test 3 lộ **điểm nghẽn/timeout thật trong code sản phẩm** khi dữ liệu tích luỹ trên volume chung (`payment_db` 8 lượt E2E ngày `2026-12-11`; `product_db` ~23.000+ sản phẩm). Cả 3 đều xanh lại ngay khi chạy đơn lẻ (`gate-g-r4/testdb-rerun.log`, `gate-g-r4/e2e-rerun.log` `42.2s`).

| # | Test | Phân loại nguyên nhân gốc | Đỏ ở gate cũ (trước `g-r4`) |
|---|---|---|---|
| 1 | `TestOrderCompletedConsumer_E1_RealNATS_MaxDeliverHeadroomAllowsDLQRetry` | **Lỗi test (race condition)** | **0 / 7** gate `testdb` |
| 2 | `TestE2E_PaymentOps_Review3EdgeCases/5_TransactionDateAliasCrossMidnight_NoFalseMissingProvider` | **Lỗi sản phẩm thật** (Gateway timeout 10s + O(N) tx/fsync tuần tự) + dữ liệu tích luỹ & tải I/O | **0 / 15** gate E2E chạy tới subtest (3 gate khác `up=2` fail ở `adminLogin`) |
| 3 | `TestE2E_W3B3_B1_ReindexAndRBAC` | **Lỗi sản phẩm thật** (O(N) row-lock đơn lẻ + ~116 batch Meilisearch đồng bộ trên ~23k SP) + `batch_size=200` trong test & tải I/O | **0 / 14** gate lành mạnh (**4** lần fail `0.00–0.04s` do `up=2`/service lỗi trước bước reindex) |

---

## 1. `services/promotion/internal/events`: `TestOrderCompletedConsumer_E1_RealNATS_MaxDeliverHeadroomAllowsDLQRetry`

- **Phân loại**: **Lỗi test (race condition)**, không phải lỗi sản phẩm.
- **Bằng chứng log** (`/Users/Apple/Document/nexusmart/.runs/dem-0812/gate-g-r4/testdb.log:36-38`):
  ```text
  === RUN   TestOrderCompletedConsumer_E1_RealNATS_MaxDeliverHeadroomAllowsDLQRetry
      consumer_internal_test.go:556: E1: expected 1 new message in NEXUSMART_DLQ after attempt-6 DLQ retry, got delta=0 (total=0 before=0)
  --- FAIL: TestOrderCompletedConsumer_E1_RealNATS_MaxDeliverHeadroomAllowsDLQRetry (1.20s)
  ```
- **Nguyên nhân gốc (`file:dòng`)**:
  - Code sản phẩm `services/promotion/internal/events/consumer.go:760-806` (`sendToDLQ`) ghi 2 sink DLQ **tuần tự**:
    1. Ghi DB trước: `c.dlqStore.InsertDeadLetterEvent(...)` (`consumer.go:762-778`). Trong test, `dlqDB` là stub in-memory (`services/promotion/internal/events/consumer_internal_test.go:51-70`) nên attempt 6 trả `nil` và append vào `dlqDB.records` tức thì.
    2. Sau đó mới tạo header và gọi `c.dlq.PublishDLQ(...)` (`consumer.go:780-804`) → `jetStreamDLQ.PublishDLQ` → `p.js.PublishMsg(...)` (`consumer.go:813-827`) qua TCP sang container NATS thật (`NEXUSMART_DLQ`).
  - Vòng chờ của test tại `services/promotion/internal/events/consumer_internal_test.go:531-540` **chỉ chờ `len(dlqDB.records) >= 1`** rồi `break` ngay.
  - Ngay sau khi `break` (`consumer_internal_test.go:545` đã pass `dbRecs`), test gọi `js.StreamInfo(DefaultDLQStream)` **một lần duy nhất không poll** tại `consumer_internal_test.go:551-558` — trước cả vòng `deadlineAck` chờ consumer `Ack()` ở `consumer_internal_test.go:571-578`.
  - Khi goroutine test tỉnh dậy sau `time.Sleep(25ms)` đúng khoảng giữa lúc `dlqDB.InsertDeadLetterEvent` xong (`consumer.go:778`) và trước khi `js.PublishMsg` ghi xong vào stream `NEXUSMART_DLQ` (`consumer.go:819`), `StreamInfo` trả `Msgs=0` (`delta=0`).
- **Lịch sử gate cũ**: **0 lần đỏ** trên 7 gate có `testdb.log` trước `g-r4` (`gate-g2`, `gate-g3`, `gate-g4`, `gate-g5`, `gate-g6`, `gate-r9-1211`, `gate-g-chatux` đều `PASS services/promotion`). Rerun tại `gate-g-r4/testdb-rerun.log:16` xanh (`283` ca); `gate-r2-s6-main-testdb` sau đó cũng xanh.
- **Cách sửa nhỏ nhất**:
  - Tại `services/promotion/internal/events/consumer_internal_test.go:531-540`, chờ cả 2 sink đều xong (`len(dlqDB.records) >= 1` **và** `len(dlqPub.subjects) >= 1`, vì `stubDLQPub.PublishDLQ` chỉ append `s.subjects` sau khi `realNatsDLQ.PublishDLQ` nhận `PubAck` tại `consumer_internal_test.go:92-107`), hoặc đưa vòng chờ consumer `Ack()` (`consumer_internal_test.go:571-578`) lên trước khi kiểm tra `StreamInfo`.
- **Test tái hiện ổn định**:
  - Chèn `if headers["X-DLQ-Attempts"] == "6" { time.Sleep(80 * time.Millisecond) }` (hoặc đồng bộ qua channel chặn) trước `realNatsDLQ.PublishDLQ` trong `dlqPub.fn` (`consumer_internal_test.go:506-511`): bản hiện tại **fail 100%** tại dòng 556 (`delta=0`) vì vòng lặp dòng 532 thoát sau ≤25ms; bản đã sửa **pass 100%**.

---

## 2. `tests/e2e`: `TestE2E_PaymentOps_Review3EdgeCases/5_TransactionDateAliasCrossMidnight_NoFalseMissingProvider`

- **Phân loại**: **Lỗi sản phẩm thật** (Gateway timeout 10s quá ngắn cho đối soát batch + `payment` chạy O(N) transaction/fsync tuần tự), bị kích hoạt bởi **dữ liệu tích luỹ ngày hôm qua trên stack dùng chung + tranh chấp I/O**. Không phải lỗi logic múi giờ/nửa đêm.
- **Bằng chứng log** (`/Users/Apple/Document/nexusmart/.runs/dem-0812/gate-g-r4/e2e.log:2165-2172`):
  ```text
  === RUN   TestE2E_PaymentOps_Review3EdgeCases/5_TransactionDateAliasCrossMidnight_NoFalseMissingProvider
      20_payment_ops_test.go:2436: POST /api/v1/admin/payments/reconcile returned HTTP 504 (want [200]) trace_id="fbd983c7eaaa4e8f1321ff9158776008" body={"error":{"code":"DEADLINE_EXCEEDED","message":"upstream service timed out","trace_id":"fbd983c7eaaa4e8f1321ff9158776008"}}
  --- FAIL: TestE2E_PaymentOps_Review3EdgeCases (31.91s)
      --- PASS: TestE2E_PaymentOps_Review3EdgeCases/4_PendingQueueAutoClosesWhenAccountedViaAnotherPath (6.16s)
      --- FAIL: TestE2E_PaymentOps_Review3EdgeCases/5_TransactionDateAliasCrossMidnight_NoFalseMissingProvider (16.54s)
  ```
  (Lượt gọi `todayStr` ở `tests/e2e/20_payment_ops_test.go:2423` pass trong ~6.1s — khớp với `6.16s` của subtest 4; lượt gọi `yesterdayStr` = `2026-12-11` ở `20_payment_ops_test.go:2436` chạm trần 10s → tổng `16.54s`.)
- **Nguyên nhân gốc (`file:dòng`)**:
  1. **Gateway áp timeout mặc định 10s cho đối soát online**: `services/gateway/internal/router/handlers_payment.go:1068-1074` (`handleAdminReconcilePayments`) dùng `h.clients.OutgoingContext(r.Context())` → `GRPC_CALL_TIMEOUT = 10s` (`services/gateway/internal/config/config.go:131`, `services/gateway/internal/clients/clients.go:59-61,161-174`). Trong khi đó ngay cùng file, đối soát COD CSV (`handlers_payment.go:1459,1750-1792`) đã phải cấp riêng `codImportGRPCTimeout = 110s` kèm `SetWriteDeadline` (server `WriteTimeout = 30s` ở `services/gateway/cmd/gateway/main.go:179`).
  2. **O(N) transaction + WAL fsync tuần tự trong `payment`**: `services/payment/src/service.rs:9863-10241` (`execute_online_reconciliation_run`) lặp từng giao dịch `ptx` đọc từ `webhook_events` (`service.rs:10323-10390`). Với **mỗi** giao dịch — kể cả giao dịch đã `succeeded`/`refunded` khớp sẵn (`acct.is_accounted() == true`, `service.rs:9959-9993`) — code mở **1 DB transaction riêng** (`self.pool.begin()`, dòng 9873), chạy tuần tự `lock_provider_tx_xact` (`pg_advisory_xact_lock`, dòng 9875/12678), `lock_payment_group_tx` (`FOR UPDATE`, dòng 9943/12148), `check_provider_tx_accounting_tx` (3 `EXISTS`, dòng 9960/12689), `insert_reconciliation_item` (dòng 9977/14616) rồi **`tx.commit().await?`** (dòng 9991, ép 1 lần WAL fsync/dòng). Ngoài ra khi Tonic nhận gRPC cancel từ Gateway lúc 10s, future bị drop ngay nên khối `UPDATE reconciliation_runs SET status = 'failed'` ở `service.rs:9574-9580` không kịp chạy, để lại run kẹt `running`.
  3. **Dữ liệu tích luỹ & I/O**: `tests/e2e/20_payment_ops_test.go:2403-2438` đối soát `yesterdayStr` (`2026-12-11`), ngày đã gom **8 lượt E2E liên tiếp** trên volume `nexusmart-audit` (`g1112c` → `r11-1211`). Thời gian subtest 5 tăng tuyến tính qua từng lượt ngay cả khi máy rảnh (`0.06s` → `0.10s` → `0.25s` → `0.30s` → `0.55s` → `0.58s` ở `g-chatux`); gặp tải I/O đồng thời từ `nexusmart-fix1212` ở `g-r4`, hàng trăm `COMMIT` tuần tự vượt 10s → 504.
- **Lịch sử gate cũ**: **0 lần đỏ** trên 15 gate E2E chạy tới subtest 5 (`g1`, `g2`, `g3`, `g4`, `g5`, `g6b`, `g1112c`, `g1112d`, `g1112e2`, `r4-1211`, `r4b-1211`, `r7-1211`, `r10-1211`, `r11-1211`, `g-chatux` đều PASS `0.06s–0.58s`). 3 gate khác (`g1112`, `g1112b`, `g6`) `up=2` nên test cha fail ngay `adminLogin` (`20_payment_ops_test.go:2009`), chưa vào subtest 5.
- **Cách sửa nhỏ nhất**:
  1. `services/gateway/internal/router/handlers_payment.go:1068`: dùng `OutgoingContextWithTimeout(r.Context(), onlineReconcileGRPCTimeout)` (ví dụ `60s`) kèm `http.NewResponseController(w).SetWriteDeadline(...)` tương tự `handleAdminImportCodReconciliation` (`handlers_payment.go:1750-1792`).
  2. `services/payment/src/service.rs:9863-9993`: thêm fast-path không mở transaction riêng cho các cặp `ptx` + `local` đã khớp hoàn toàn (`local.status IN ('succeeded','refunded')`, `local.provider_tx_id == Some(ptx.provider_tx_id)`, `local.amount_vnd == ptx.amount_vnd`), gom toàn bộ bản ghi `matched` đó vào 1 transaction chung ở cuối hàm (`service.rs:10243-10306`) cùng với `missing_provider` và `UPDATE reconciliation_runs`.
- **Test tái hiện ổn định**:
  - **Gateway** (`services/gateway/internal/router/w3b_routes_test.go` theo đúng mẫu dòng `1464-1490` của COD import): đặt `Clients.Timeout = 80ms`, `Server.WriteTimeout = 200ms`, mock `Payment.RunReconciliation` sleep `350ms` → trước sửa trả `504 DEADLINE_EXCEEDED` ổn định 100%, sau sửa trả `200 OK`.
  - **Payment PG integration** (`services/payment/tests/`): seed 500 cặp `payments(VIETQR, succeeded)` + `webhook_events` trên cùng 1 ngày VN rồi chạy `run_reconciliation(day, None)` với `statement_timeout`/ngưỡng thời gian (trước sửa chạy 500 transaction/fsync riêng; sau sửa chỉ 1 transaction chốt cuối, hoàn tất <1s).

---

## 3. `tests/e2e`: `TestE2E_W3B3_B1_ReindexAndRBAC` (308.45s)

- **Phân loại**: **Lỗi sản phẩm thật (nút cổ chai throughput khi reindex toàn bộ ~23.000+ SP)** kết hợp **`batch_size=200` trong test + tải I/O chạy song song**. Không phải deadlock hay vòng lặp vô hạn.
- **Bằng chứng log** (`/Users/Apple/Document/nexusmart/.runs/dem-0812/gate-g-r4/e2e.log:2708-2710`):
  ```text
  === RUN   TestE2E_W3B3_B1_ReindexAndRBAC
      47_search_b1_w3b3_test.go:990: timed out after 5m0s waiting for reindex job COMPLETED; last state: status=RUNNING indexed=22000
  --- FAIL: TestE2E_W3B3_B1_ReindexAndRBAC (308.45s)
  ```
  (`308.45s` = ~8.4s setup/RBAC + đúng `reindexWaitTimeout = 5 * time.Minute` tại `tests/e2e/47_search_b1_w3b3_test.go:950`; `indexed=22000` = `110 × 200`, tức job đã chạy đều tới lô 110/~117 trên ~23.300+ sản phẩm của `nexusmart-audit`, xem `_ledgers/2026-12-11-tiep-tron-bo/HANDOFF.md:48-49,71` ghi nhận `23.060` sản phẩm từ 11/12.)
- **Nguyên nhân gốc (`file:dòng`)**:
  1. **N+1 SQL `FOR UPDATE` / `UPSERT` từng dòng trong `processReindexBatch`**: trên `nexusmart-audit`, ~23.032 sản phẩm có `product_embeddings.source_updated_at > products.updated_at` (`HANDOFF.md:48-49`), nên rơi vào nhánh `refreshFromPGOnly = true` (`services/search/internal/indexer/indexer.go:1459-1475`). Trong `idx.reindexRepo.WithTx` (`indexer.go:1536-1649`), code lặp gọi **từng dòng một** `q.LockLiveProductForMeiliRefresh(ctx, p.input.ProductID)` (`indexer.go:1550`, `services/search/queries/search.sql:492-505`) — tức **200 query `SELECT ... FOR UPDATE` tuần tự mỗi lô (~23.000+ round-trip PG)**; các dòng còn lại chạy 200 query `UpsertProductFromReindex` đơn lẻ (`indexer.go:1568`, `search.sql:381-436`) trên bảng có index HNSW `vector(1536)` + GIN (`services/search/migrations/000002_w3b3_search_schema.sql:99-106`).
  2. **~117 lần commit Meilisearch đồng bộ (`wait=true`) nằm bên trong PG transaction**: cuối mỗi lô `200` sản phẩm, trong khi vẫn giữ transaction PG mở, `indexer.go:1645` gọi `idx.meili.UpsertProducts(meiliCtx, docsToPush, true)` → `AddDocuments` + `WaitForTask` (`services/search/internal/meili/client.go:626-637,764`). Với `batch_size = 200` (`tests/e2e/47_search_b1_w3b3_test.go:962`, mặc định `defaultReindexBatchSize = 200` ở `indexer.go:31`), Meilisearch (`mem_limit: 512m`, `MEILI_MAX_INDEXING_MEMORY: 256Mb`, `docker-compose.yml:41,46`) phải dựng và fsync LMDB **~117 lần nối tiếp nhau**. Thêm nữa, phía `product`, mỗi trang 200 SP lại gọi `s.store.ListCategories(ctx, "")` toàn bảng (`services/product/internal/server/search_index.go:90`).
  3. **Biên an toàn mỏng gặp tranh chấp VM**: lúc máy rảnh, reindex đã tốn `28–52s` (~0.32s/lô); khi Docker Desktop VM bị chậm ~6–10× trong khung `gate-g-r4` (do tranh chấp với `nexusmart-fix1212`), mỗi lô tăng lên ~2.73s nên sau `300s` mới đạt `110` lô (`indexed=22000`) và timeout sát đích (~6–7 lô cuối).
- **Lịch sử gate cũ**: **0 lần đỏ** do timeout/reindex trên 14 gate lành mạnh trước `g-r4` (`26.02s–51.82s`, trong đó `g-chatux` là `37.94s`). Có **4 lần đỏ do lỗi hạ tầng/stack `up=2`** trước khi vào bước reindex: `gate-g1112`, `gate-g1112b`, `gate-g6` (`0.00s`, `search /healthz` lỗi DNS `no such host` tại `47_search_b1_w3b3_test.go:897`) và `gate-r4-1211` (`0.04s`, `POST /api/v1/admin/staff` trả 500 tại `47_search_b1_w3b3_test.go:903`).
- **Cách sửa nhỏ nhất**:
  1. Gộp `LockLiveProductForMeiliRefresh` trong `services/search/queries/search.sql:492-505` và `services/search/internal/indexer/indexer.go:1549-1560` thành 1 truy vấn batch `WHERE product_id = ANY($1::text[]) AND deleted = FALSE AND status IN ('APPROVED', 'OUT_OF_STOCK') ORDER BY product_id ASC FOR UPDATE` (1 round-trip PG/lô thay vì 200).
  2. Nâng `defaultReindexBatchSize` từ `200` lên `500` tại `services/search/internal/indexer/indexer.go:31` (khớp trần `maxReindexBatchSize = 500` ở `indexer.go:32` và `maxIndexPageSize = 500` ở `services/product/internal/server/search_index.go:24`) và đổi `"batch_size": 200` → `500` tại `tests/e2e/47_search_b1_w3b3_test.go:962`, giảm ~2.5× số lần Meilisearch commit LMDB đồng bộ và số lần `ListCategories` mà vẫn giữ nguyên bất biến S1/S4 (chống hồi sinh tombstone trong cùng TX).
  3. Quy trình vận hành: không chạy 2 stack `make e2e` song song trên cùng Docker Desktop VM (đúng `CLAUDE.md:42`).
- **Test tái hiện ổn định**:
  - Unit/benchmark test trong `services/search/internal/indexer/` (dựa trên `reindex_refresh_test.go`): tạo `stubProductIndexClient` trả `2.000` sản phẩm có `source_updated_at > updated_at` + fake `meili.Engine` ghi nhận số lần `UpsertProducts` (chèn `time.Sleep(30ms)` mỗi lần gọi) và `reindexBatchTx` đếm số lần gọi `LockLiveProduct*`. Trước sửa với `batch_size=200`: `2.000` lần lock PG + `10` lần gọi Meili (`≥300ms`). Sau sửa (batch lock + `batch_size=500`): `4` lần lock PG + `4` lần gọi Meili (`~120ms`, giảm 500× số query PG và 2.5× số commit Meili).
