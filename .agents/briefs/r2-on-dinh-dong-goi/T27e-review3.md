# T27e — Re-review độc lập T27 vòng 3 (chỉ đọc)

Đọc `CHUNG.md` cùng thư mục trước. Đây là review chỉ đọc. Không sửa file nào trong repo, không commit, không chạy
docker, `make test-db` hay `make e2e`. Được chạy unit test (`go test`, `cargo test`) để kiểm một giả thuyết.

## Phạm vi

- Thư mục: `/Users/Apple/Document/nexusmart-on-dinh-dong-goi`.
- Đối tượng: toàn bộ uncommitted diff (T27 vòng 2 và vòng 3) so với HEAD. HEAD gồm `5989ec86` cùng các commit chỉ có
  tài liệu và bản sửa e2e P2_4.
- Tài liệu đối chiếu:
  - `.agents/briefs/r2-on-dinh-dong-goi/T27b-round2.md` (thiết kế A–E);
  - `T27d-round3.md`;
  - re-review trước: `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t27c-review2-report.md`;
  - báo cáo vòng 3: `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t27d-round3-report.md`.

Không tin báo cáo vòng 3. Kiểm lại bằng cách đọc mã.

## Câu hỏi

1. **Từng phát hiện của T27c** (P1-1, P1-2, P1-3, P1-4, P2-1, P2-2) và P0 `refund_legs_json` NULL: đã đóng thật chưa?
   Dựng lại đúng kịch bản số tiền trong T27c và chạy qua mã mới.
2. **Lỗi mới do vòng 3 sinh ra:**
   - `ReconcileUncreatedRefundLegs` và `recomputeUncreatedLegAmount`:
     - có trường hợp nào giảm hoặc bỏ nhầm một leg đã tạo ở payment (key đã có trong `ListRefunds` nhưng order chưa
       lưu refund_id)?
     - đơn MARKETPLACE có P1 dùng chung cho nhiều đơn con thì cap có đúng không?
   - `mergeHydratedAndPlannedReturnLegs` và đường nâng cấp (P1-2):
     - có hoàn lố, hoàn thiếu hoặc chốt REFUNDED sớm không;
     - partial return có tính đúng `coins_reward` không.
   - Bỏ `refund_legs_json` khỏi whole-row update:
     - còn đường nào cần xoá legs mà giờ không xoá được (reject F11, retry attempt mới, re-escalate);
     - có đường nào để legs cũ của attempt trước lẫn sang attempt sau không.
   - `FindRefundingReturnRequests` thêm điều kiện mới: có quét vô hạn, hay gọi `ListRefunds` dồn dập mỗi tick cho cùng
     một return không? Ước lượng số lời gọi mỗi tick.
   - P2-1: điền `surcharge_payment_id` khi rỗng. Có thể điền nhầm payment của intent khác không? Khớp theo key nào?
3. **Thứ tự khoá và cân đối sổ cái** ở các đường payment đã đổi trong vòng 3: `settle_order_to_pending_tx` backfill
   theo `ANY($1)`.
4. **Hai test nâng cấp** `t27d_upgrade_pg_test.go` và `TestPostgres_T27d_Upgrade0027To0028_LegacyRowsReadAndWriteCleanly`:
   - có thật sự dựng schema `0027` rồi chạy `0028`, hay chạy sẵn toàn bộ migration;
   - assertion có đủ chặt cho 4 bất biến (a) không;
   - có lỗi nào làm test pass giả không.
5. **Runbook xử lý tay** trong mục 4 của báo cáo vòng 3 (SQL và lời gọi hoàn tiền tay):
   - SQL có đúng tên cột và bảng không;
   - khoá idempotency đề xuất có đụng khoá mà order sẽ dùng sau đó không;
   - làm theo runbook có thể gây hoàn đúp không.

## Báo cáo

Ghi `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t27e-review3-report.md`:
- kết luận đạt / chưa đạt;
- phát hiện xếp theo mức P0–P3, mỗi phát hiện có `file:dòng`, kịch bản số tiền cụ thể, độ tin cậy (đọc mã hay đã chạy
  test);
- bảng trạng thái từng phát hiện T27c;
- những gì đã kiểm mà không thấy vấn đề.
