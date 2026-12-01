# W2-A-be — Khách hàng của cửa hàng (`services/order`), giai đoạn P2

Luật chung BẮT BUỘC: `.agents/briefs/shopify-e2e/w2-be-common.md`. Hợp đồng: `.runs/shopify-e2e/wave2-contract-v2.md` §2.2, §2.5 (3 dòng order),
§3.1, §3.4 (dòng `shop_customer_notes`), §4.1 (để hiểu DTO), §7.1 (dòng order), §9.

Service: `services/order` (đọc `services/order/internal/{grpcserver,service,store,db}` để theo đúng mẫu).

Cầu nối P2: `service.OrderService` giữ `store store.Store` (interface, cài bởi `*store.PostgresStore` và `*store.MemoryStore`). Khai interface hẹp
`store.CustomerStore` trong file mới của package `store`, cài trên `*PostgresStore` ở file mới; trong `service` lấy bằng
`cs, ok := s.store.(store.CustomerStore)` — không ok (MemoryStore) ⇒ `codes.Unimplemented`; kèm `// ponytail: bridge P2, gộp vào store.Store ở P3`.
`GetShopCustomerResponse.recent_orders` là `ShopCustomerOrderSummary` (KHÔNG PII) — xem §9.4 hợp đồng.

## Việc
1. `services/order/migrations/0022_shop_customer_notes.sql` đúng §3.1.
2. `services/order/queries/customers.sql`: truy vấn compute-on-read §3.1 (CTE `agg` + `latest`, LEFT JOIN notes, lọc keyword tên ILIKE có escape /
   đúng 4 chữ số cuối SĐT, lọc tag, min_spent/min_orders, 4 kiểu sort, phân trang, đếm total), `available_tags` (≤ 50), lấy 1 khách, đơn gần đây của
   (shop, buyer) có phân trang, kiểm tồn tại đơn, upsert notes. `sqlc generate`.
3. RPC `ListShopCustomers`, `GetShopCustomer`, `UpdateShopCustomerCRM` trên `grpcserver.Server` (file mới), logic ở file mới trong `service/`:
   - seller: `shop_id` lấy từ claims (bỏ qua giá trị client); admin/staff có capability `orders.read` (xem `pkg/common/auth/capabilities.json`)
     mới được truyền `shop_id`; Update chỉ seller chủ cửa hàng.
   - `GetShopCustomer`/`Update…` trả `NotFound` khi buyer chưa từng mua ở shop (chống dò khách cửa hàng khác).
   - Validate: page_size trần 100 (orders_page_size trần 50), note ≤ 2000 rune và cấm `\x00`, tags ≤ 20 × 1..32 rune (trim, lowercase, dedup),
     keyword ≤ 100 rune; cấm tìm theo SĐT đầy đủ.
   - `phone_masked`, `last_shipping_address.recipient_phone` che bằng `logger.MaskPhone`. `display_name` = `recipient_name` của đơn gần nhất.
   - `total_spent_vnd` đúng công thức §3.1 (loại PENDING/CANCELLED/RETURNED, trừ `refunded_vnd`, không âm).
4. Test: unit (validate, mask, quyền) + PG `TestPG_W2Customers*` theo §7.1 dòng order (5 đơn đủ trạng thái + hoàn 1 phần, upsert notes, lọc tag/
   keyword tên + 4 số cuối, 4 kiểu sort, IDOR shop khác → NotFound).
