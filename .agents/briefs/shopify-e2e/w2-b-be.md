# W2-B-be — Bộ sưu tập (`services/product`), giai đoạn P2

Luật chung BẮT BUỘC: `.agents/briefs/shopify-e2e/w2-be-common.md`. Hợp đồng: `.runs/shopify-e2e/wave2-contract-v2.md` §2.1, §2.3, §2.5 (6 dòng
product), §3.2, §3.4, §4.2 (để hiểu DTO), §7.1 (dòng product), §9.1 câu 1.

Service: `services/product` (đọc `internal/server/server.go` — `ListProducts` ~`:1609` cho mẫu RPC công khai, `validateProductImageURL` ~`:2659`,
bộ lọc từ cấm khi `CreateProduct`; `internal/store` — `store.Store`, `GetCategoryDescendants`; `queries/product.sql` — CTE danh mục ~`:377`, lọc giá
~`:420`).

Cầu nối P2: `server.Server` giữ `store store.Store` (interface). Khai interface hẹp `store.CollectionStore` trong file mới của package `store`,
cài trên kiểu PG store sẵn có ở file mới; trong `server` lấy bằng type assertion — không ok ⇒ `codes.Unimplemented`; kèm
`// ponytail: bridge P2, gộp vào store.Store ở P3`. Đọc thêm §9.4 hợp đồng (xóa `flagged_keywords`/`commission_rate_bps` khi đọc công khai; nguồn
"cửa hàng bị khóa" là cột `products.shop_suspended`, không tự chế nguồn khác).

## Việc
1. `services/product/migrations/000014_shop_collections.sql` đúng §3.2.
2. `services/product/queries/collections.sql`: CRUD, đếm theo shop (trần 100), đặt danh sách SP thủ công (xóa + chèn theo thứ tự, trong 1 TX), lấy
   theo id / theo (shop, slug) công khai, liệt kê có phân trang, và truy vấn SP của bộ sưu tập: `MANUAL` theo `position`; `SMART` theo luật §3.2
   (CTE đệ quy danh mục con, khoảng giá theo SKU không INACTIVE, còn hàng), match ALL/ANY, sort theo `sort_order` hoặc `sort_by` ghi đè; luôn lọc công
   khai §3.2 dòng cuối. `product_count` tính đúng cho cả 2 loại. `sqlc generate`.
3. 6 RPC trên `server.Server` (file mới):
   - Ghi (`Create/Update/Delete/SetCollectionProducts`): chỉ seller chủ shop từ claims; shop bị tạm khóa → `SHOP_SUSPENDED` (theo cách sẵn có của
     product khi tạo SP); `SetCollectionProducts` trên SMART → FailedPrecondition; mọi product_id phải thuộc shop (không lộ SP shop khác), ≤ 200,
     không trùng; slug tự sinh ASCII từ title nếu rỗng (tái dùng hàm slug sẵn có nếu có), trùng → `COLLECTION_SLUG_TAKEN`; > 100 bộ sưu tập →
     `COLLECTION_LIMIT_EXCEEDED`; smart_rules ít nhất 1 điều kiện, min ≤ max, ≤ 20 category_ids; `type` bất biến sau tạo; `cover_image_url` theo §9.1
     câu 1 (tái dùng `validateProductImageURL` hoặc hàm tương đương, kiểm sở hữu `/media/shops/<own>`); từ cấm như `CreateProduct`.
   - Đọc công khai (`GetCollection`, `ListCollections`): không claims ⇒ chỉ `is_visible = TRUE` và shop không bị khóa; seller chủ shop (claims khớp)
     mới thấy bản ẩn / `include_hidden`; `manual_product_ids` chỉ trả cho seller chủ shop. Tìm theo `id` hoặc (`shop_id`, `slug`).
4. Test: unit (validate luật, slug, quyền) + PG `TestPG_W2Collections*` theo §7.1 dòng product (thứ tự MANUAL `[P2,P1]`, SMART 3 tầng danh mục + giá
   + còn hàng tự cập nhật khi đổi giá/hết tồn, shop khóa ẩn khỏi công khai, IDOR, trần 200/100).
