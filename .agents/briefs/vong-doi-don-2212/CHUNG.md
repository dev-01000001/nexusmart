# Vòng "vòng đời đơn hàng" 22/12/2026: hợp đồng và quy tắc chung

Làm trực tiếp trong `/Users/Apple/Document/nexusmart` (nhánh `main`). Năm agy chạy song song, mỗi luồng một vùng sở hữu, không sửa ngoài vùng.

| Luồng | Sở hữu |
|---|---|
| A | `services/order`, `services/user`, `proto/nexusmart/order`, `proto/nexusmart/user`, `gen/go/nexusmart/{order,user}`, `services/gateway/internal/router/handlers_order.go` + test, `docs/contracts.md`, dòng `ORDER_*` trong `docker-compose.yml`, `.env.example`, `deploy/helm/order` |
| B | `services/shipping`, `proto/nexusmart/shipping`, `gen/go/nexusmart/shipping`, `services/gateway/internal/router/handlers_shipping.go` + test |
| C | `services/notification` |
| D | `web/src/features/{account,commerce,admin}`, `web/src/lib`, `web/src/app/api/{orders,shipping}`, `web/src/app/(site)` |
| E | `web/src/features/seller`, `web/src/app/api/seller`, `web/src/app/(seller)` |

## Hợp đồng dùng chung (đã chốt, không đổi tên)

1. **Hạn xử lý của người bán.** `order.v1.Order` thêm `google.protobuf.Timestamp action_deadline_at = 43`; REST: `action_deadline_at` (RFC3339, bỏ trống thì omit).
   - `CONFIRMED`: `COALESCE(confirmed_at, updated_at) + ORDER_SELLER_CONFIRM_HOURS` (48).
   - `PREPARING`, chưa có `tracking_code`, `shipment_job_status != QUEUED`: cùng mốc xác nhận + `ORDER_SELLER_SHIP_HOURS` (mặc định 96, tính từ lúc xác nhận; `0` = tắt).
   - Còn lại: rỗng. Chỉ trả cho người bán sở hữu đơn và quản trị; người mua không thấy.
2. **Tự hủy khi quá hạn tạo vận đơn.** `cancel_reason = "seller_ship_timeout"`, vi phạm `ORDER_SHIP_TIMEOUT`.
   - Chữ cho người dùng: "Cửa hàng quá thời hạn bàn giao đơn hàng cho đơn vị vận chuyển".
   - Đơn đã có mã vận đơn KHÔNG BAO GIỜ bị tự hủy.
3. **Sự cố kiện hàng.** `shipping.v1.Shipment` thêm `string exception_kind = 17`: `""`, `"LOST"`, `"DAMAGED"`; REST và payload `shipment.updated` cùng tên `exception_kind`. Trạng thái vận đơn vẫn là `failed`. Có `exception_kind` thì không cho yêu cầu giao lại.
   - Chữ: "Kiện hàng bị thất lạc", "Kiện hàng bị hư hỏng".
4. **`due_before`** của `GET /api/v1/seller/orders`: lọc đơn có `action_deadline_at <= due_before` (chỉ đơn đang có hạn). Nhãn UI: "Hạn xử lý trước".

## Quy tắc

- Đọc `CLAUDE.md`, `AGENTS.md`, `.agents/briefs/thuat-ngu-chuan/glossary.md` (chữ UI).
- Không commit, không docker compose, không `make up|seed|e2e|test-db`, không `git stash|checkout|reset|clean`. Không chạy dev server.
- Hai luồng A và B đều chạy `make proto`: file sinh ra giống nhau, nếu build Go lỗi thoáng qua do file đang ghi thì chạy lại.
- Cách đơn giản nhất chạy đúng; không thêm dependency, không refactor ngoài phạm vi. Comment code tiếng Anh.
- Viết test đỏ trước. Không nới lỏng hay xoá assertion cũ; test cũ đổi vì đổi hành vi có chủ đích thì ghi rõ trong báo cáo.
- Test Postgres chạy với DB thật; `grep -iE 'skipping'` trên log phải rỗng. Postgres tạm: `postgres://nexusmart:testdb_ephemeral_pw@127.0.0.1:57122/<db>?sslmode=disable` với `<db>` là `order_db`, `user_db`, `shipping_db`, `notification_db`. Tên biến `TEST_*` xem `scripts/test-db.sh`. Mỗi luồng chỉ dùng DB của service mình.
- `export PATH="$HOME/.local/bin:$HOME/go/bin:$HOME/.cargo/bin:/opt/homebrew/bin:$PATH"`. Máy Mac: `sed -i ''`.
- Báo cáo vào `.runs/vong-doi-don-2212/<A|B|C|D|E>-report.md`: file:dòng đã sửa, test thêm, output lệnh kiểm, phần chưa làm, chỗ lệch brief.
