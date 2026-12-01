# SEC2-PAY — Sửa 3 lỗi bảo mật đợt 1 trong `services/payment`

Đọc trước: `.agents/briefs/shopify-e2e/common.md`, `AGENTS.md`, `services/payment/CLAUDE.md`, `.claude/rules/payments.md`,
`.claude/rules/migrations.md`, skill `add-migration`, và báo cáo `.runs/shopify-e2e/sec-wave1.md` (mục SEC-03, SEC-06, SEC-07 + "Câu 1", "Câu 2").

## Phạm vi ĐƯỢC sửa
CHỈ `services/payment/**` (kể cả `services/payment/CLAUDE.md` nếu liệt kê migration). Cấm `services/gateway`, `web/`, `proto/`, `gen/go`,
`pkg/common`, `tests/`, `docker-compose.yml`. Một phiên khác đang sửa file khác trên CÙNG working tree: không `git add/commit/stash/checkout/reset`,
không `make up/e2e/e2e-web/test-db` đầy đủ, không docker compose, không rebuild container.

## Việc
1. **SEC-06 — giải ngân sớm chỉ đúng một đơn con.** `release_escrow` (`src/service.rs` ~`:4617-4728`) đang lọc `a.order_id = $1 OR p.order_id = $1
   OR p.order_group_id = $1` ⇒ nhập mã nhóm checkout (MARKETPLACE) giải ngân cho mọi cửa hàng trong nhóm. Sửa: chỉ giải ngân phân bổ (allocation)
   của ĐÚNG đơn con được chỉ định (đọc kỹ cách `payment_shop_allocations.order_id` lưu cho STOREFRONT 1 cửa hàng và MARKETPLACE nhiều cửa hàng —
   `services/order/internal/service/checkout.go` ~`:2436` — rồi chọn điều kiện đúng cho cả hai; ghi giải thích trong báo cáo). Mã nhóm hoặc mã không
   tồn tại ⇒ `NotFound` (không trả `200 released:false`). Giữ nguyên: idempotent (`already_released`), chặn `held`/`awaiting_collection`, chặn hoàn tiền
   chờ duyệt, thứ tự khóa.
2. **SEC-07 — idempotency payout theo cửa hàng.** Migration mới `services/payment/migrations/0020_seller_payout_idempotency_per_shop.sql`: bỏ ràng
   buộc UNIQUE toàn cục trên `seller_payouts.idempotency_key` BẰNG TÊN (`ALTER TABLE ... DROP CONSTRAINT IF EXISTS <tên thật>` — tra tên trong
   `0001_init.sql`/quy ước Postgres; TUYỆT ĐỐI KHÔNG khối `DO` quét `pg_constraint`/`pg_get_constraintdef`: lần trước cách đó làm 5 test outbox vỡ
   "could not open relation with OID"), thêm `UNIQUE (shop_id, idempotency_key)`. Sửa truy vấn trong `src/service.rs` (~`:4908-4941`) và
   `src/domain.rs` (~`:1095`) tra theo cả `shop_id` lẫn key; bỏ thông điệp "idempotency_key belongs to another shop" (không còn oracle chéo cửa hàng).
3. **SEC-03 (phần tối thiểu).** `decide_seller_payout` (~`:5090-5197`): từ chối khi `decided_by == requested_by` (`PermissionDenied`). Phê duyệt 2
   người cho khoản lớn: KHÔNG làm đợt này (chi trả đang là `MOCKBANK-`), thêm `// ponytail: maker-checker bắt buộc trước khi nối ngân hàng thật`.

## Test + lệnh kiểm (dán phần cuối output)
- Unit/PG test mới cho cả 3 việc: giải ngân bằng mã nhóm ⇒ NotFound và KHÔNG đổi số dư cửa hàng khác; đơn con đúng ⇒ chỉ phân bổ của nó; mã lạ ⇒
  NotFound; hai cửa hàng dùng cùng một idempotency key ⇒ cả hai tạo được payout riêng; cùng cửa hàng gửi lại key ⇒ trả payout cũ (idempotent);
  `decided_by == requested_by` ⇒ PermissionDenied.
- `cd services/payment && cargo fmt --all -- --check && cargo clippy --all-targets -- -D warnings && cargo test` (unit) — chạy `cargo test --no-run`
  trước để biên dịch ngoài phạm vi trần RAM của bước PG.
- PG (0 ignored cho test liên quan), ĐÚNG lệnh (khóa chung cả máy, trần 2G):
  `systemd-run --user --scope --quiet --slice=nm3b.slice -p MemoryMax=2G flock .runs/shopify-e2e/testdb.lock scripts/test-db.sh --run bash -c 'cd services/payment && cargo test'`
  Toàn bộ test payment phải xanh (không chỉ test mới) — migration mới chạy trên DB sạch qua `sqlx::migrate!`.

## Báo cáo cuối
File sửa, điều kiện lọc mới của `release_escrow` + lý do đúng cho STOREFRONT/MARKETPLACE, tên ràng buộc đã bỏ, output kiểm, việc phía gateway/web
cần làm sau (vd gateway trả 404 thay 200 — chỉ liệt kê, không sửa).
