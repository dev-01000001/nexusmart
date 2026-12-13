# T39: admin hoàn tay vượt mức nhận mã `REFUND_EXCEEDS_PAID` và câu báo rõ (L-39, tàu 7)

Nhánh `feat/r2-odg-t7` (tách từ `release/r2-t6` = `f3ffa54d`), worktree `/Users/Apple/Document/nexusmart-odg-t7`. Đọc `AGENTS.md`, `services/payment/CLAUDE.md`, `web/CLAUDE.md`.

## Lỗi

Đơn VietQR 338.000, trả hàng, khách chịu phí 18.000. Lệnh hoàn 320.000 đang chờ. Admin tạo lệnh hoàn tay 18.000 ở "Đối soát & sổ cái" → "Hoàn tiền" → "Tạo lệnh hoàn tiền".

- **Chặn đúng.** Allocation đã `escrow_status='refunded'` vì đã hoàn + phí khách chịu = số phải trả.
- **Câu báo sai:** "Thông tin đã tồn tại trong hệ thống. Vui lòng kiểm tra lại."

Chuỗi gây lỗi:
- `validate_refund_eligibility` (`services/payment/src/domain.rs`, nhánh `Some("refunded")` ở cả COD lẫn online) trả `PaymentError::Conflict("sub-order allocation is already fully refunded")`.
- Lỗi này thành gRPC `AlreadyExists`, rồi gateway trả 409 `ALREADY_EXISTS`.
- `web/src/app/api/admin/refunds/route.ts` không có câu riêng cho mã đó.

## Thiết kế đã chốt (manager)

- **Không thêm mã mới.** Dùng lại `REFUND_EXCEEDS_PAID`:
  - `PaymentError::RefundExceedsPaid { remaining_vnd, requested_vnd }` đã có, là mã của nhánh vượt mức `validate_suborder_refund_cap` (`domain.rs:3967`);
  - gRPC trả `FailedPrecondition("REFUND_EXCEEDS_PAID: …")` (`error.rs:140`);
  - gateway đã đưa mã này qua thành 409 `REFUND_EXCEEDS_PAID` (`services/gateway/internal/httpx/response.go:221`), không phải sửa gateway.
- **Chỉ đổi khi người gọi là người dùng** (`CreateRefundInput.created_by_service == false`, xem `services/payment/src/grpc.rs:405-460`): allocation đích đã `refunded` thì trả `RefundExceedsPaid { remaining_vnd: 0, requested_vnd: input.amount_vnd }`.
- **Token service giữ nguyên `Conflict` → `AlreadyExists`.** Order dựa vào mã này để coi là đã làm (`services/order/internal/service/lifecycle.go:618`, `handlers.go:818`, `checkout.go:1176`).
- Các nhánh `Conflict` khác của `validate_refund_eligibility` giữ nguyên với mọi người gọi: payment 0 đồng, COD chưa thu, allocation `awaiting_collection`/`cancelled`, trạng thái payment sai.
- **Chỗ sửa:** chỗ gọi `validate_refund_eligibility` trong `create_refund_with_operation_total` (`service.rs` khoảng dòng 3455). Không đổi chữ ký hàm domain dùng chung, trừ khi cách đó gọn hơn hẳn. Ghi lý do trong báo cáo.

## Việc

1. **Payment:** như trên. Thêm test Rust:
   - unit test, hoặc test trong `services/payment/tests/` theo mẫu `r2_money_pg_integration.rs`;
   - người dùng gọi khi allocation `refunded` → `RefundExceedsPaid`, có `remaining_vnd = 0`;
   - token service gọi cùng trạng thái → vẫn `Conflict`;
   - allocation còn `held` mà số yêu cầu vượt → `RefundExceedsPaid`, như cũ.
2. **Web:** trong `messages` của POST ở `web/src/app/api/admin/refunds/route.ts`, thêm câu cho `REFUND_EXCEEDS_PAID`.
   - Câu gợi ý: "Số tiền hoàn vượt quá số tiền còn có thể hoàn của đơn hàng này (đã trừ các khoản đã hoàn và phí trả hàng khách hàng chịu)."
   - Đối chiếu từ ngữ với `.agents/briefs/thuat-ngu-chuan/glossary.md` (chủ sở hữu là phiên 5, chỉ đọc).
   - Kiểm câu này tới được form "Tạo lệnh hoàn tiền thủ công": `AdminReconciliationClient.tsx` dùng `getErrorMessage`.
   - Thêm ca vào `web/src/app/api/admin/refunds/route.test.mjs`. Ca này đỏ trước khi sửa.
   - Giữ nguyên câu chung cho `ALREADY_EXISTS`.
3. **Tài liệu:** sửa dòng `POST /api/v1/admin/payments/{id}/refund` ở `docs/contracts.md` (dòng 448), thêm hai ý:
   - 409 `REFUND_EXCEEDS_PAID` khi số yêu cầu vượt số còn có thể hoàn (đã thu − lệnh hoàn `pending`/`completed`/`manual_review` − phí khách chịu), hoặc khi đơn con đã hết số có thể hoàn;
   - token service vẫn nhận `AlreadyExists` cho trường hợp đã hoàn đủ.
   Viết bằng tiếng Anh như phần còn lại của file.

## Lệnh được chạy bây giờ (máy đang chạy gate)

- **Payment:** `cargo fmt` trong `services/payment`.
- **Web:** `npx prettier --check` và `npx eslint` trên file đã sửa, `node --test src/app/api/admin/refunds/route.test.mjs` (hoặc lệnh test đúng mẫu của thư mục `web`).
- **Cấm bây giờ:** `cargo build`, `cargo check`, `cargo test`, `cargo clippy`, test PG, `docker`, `make`, `npm run build`. Manager chạy cargo và PG sau gate rồi gửi lỗi lại nếu có, nên phải viết code Rust thật cẩn thận.
- Không commit.

## Phạm vi

- **Được sửa:** `services/payment/**`, `web/src/app/api/admin/refunds/**`, `docs/contracts.md`.
- **Cấm:**
  - `services/order` (T38 đang sửa);
  - `web/src/features/admin/**` (T40 đang sửa `AdminReconciliationHelpers.ts`);
  - `services/gateway`, `proto/`, `gen/`.

## Báo cáo

- Tóm tắt diff theo file, kèm `file:dòng`.
- Output test web đỏ rồi xanh.
- Danh sách test Rust đã thêm và kết quả mong đợi của từng test.
- Lệnh đã chạy.
- Phần chưa xong.
