# T10 — L-03 (P2): dựng lại chỉ mục cho khoảng 23.000 sản phẩm mất hơn 5 phút

Đọc `CHUNG.md` trước. Chỉ sửa `services/search/**` (gồm `queries/*.sql`, rồi chạy `sqlc generate`) và `tests/e2e/47_search_b1_w3b3_test.go` (chỉ `batch_size`). Phân tích ở `docs/research/on-dinh-dong-goi/agy-test-do.md` §3.

## Yêu cầu
1. Gộp `LockLiveProductForMeiliRefresh` (`queries/search.sql:492-505`, gọi ở `internal/indexer/indexer.go:1549-1560`) thành một truy vấn theo lô: `WHERE product_id = ANY($1) ... ORDER BY product_id FOR UPDATE`. Mỗi lô chỉ một lượt gọi tới PG.
2. Nâng `defaultReindexBatchSize` từ 200 lên 500 (`indexer.go:31`), vẫn nằm trong trần 500. E2e 47 đổi `batch_size` thành 500.
3. Giữ nguyên bất biến S1 và S4: không làm sống lại tombstone trong cùng transaction.
4. Unit test hoặc benchmark trong `internal/indexer/` (theo mẫu `reindex_refresh_test.go`): 2.000 sản phẩm. Trước khi sửa thì đếm được 2.000 lần lock. Sau khi sửa còn 4 lần lock và 4 lần gọi Meilisearch.
5. Viết thêm cho manager: có nên đưa lời gọi Meilisearch `wait=true` ra khỏi transaction PG không, và rủi ro là gì. Chỉ phân tích, không sửa.

Mã việc cho báo cáo: `t10-search`.
