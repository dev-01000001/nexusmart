# P3-OP — Gộp cầu nối P2 vào interface chính (`order`, `product`) + SEC-02/SEC-10 (luật URL ảnh sản phẩm)

Luật chung BẮT BUỘC: `.agents/briefs/shopify-e2e/p3-common.md`. Hợp đồng: §9.5 dòng "Sửa nối P3". Bảo mật: `.runs/shopify-e2e/sec-wave1.md` SEC-02,
SEC-10, "Câu 4".

## ĐƯỢC SỬA
`services/order/**`, `services/product/**` (code + test). Không migration mới. Không sửa `proto/`, `gen/go`, gateway, web, user, payment.

## Việc
1. order: thêm `CustomerStore` vào `store.Store` (`internal/store/store.go` ~:1196); `MemoryStore` cài 4 method (đủ để test unit chạy; dữ liệu tối
   thiểu hoặc trả `ErrNotFound` có chú thích); bỏ type assertion trong `internal/service/shop_customers.go` `customerStore()` và gọi thẳng `s.store`;
   test MemoryStore → Unimplemented cũ đổi theo.
2. product: gộp method của `store.CollectionQueries` vào `store.Queries`, `WithCollectionTx` vào `store.Store` (`internal/store/store.go` ~:460-577);
   MemoryStore/fake trong test cài method (tối thiểu); bỏ interface tạm + type assertion ở `internal/server/collections.go` `collectionStore()`.
3. **SEC-02:** `validateProductImageURL`/`validateProductImageURLWithExisting` (`internal/server/server.go` ~:2659-2732): nhánh tĩnh `/products/`,
   `/models/` (và `/banners/` nếu dùng chung cho ảnh bìa bộ sưu tập) chỉ nhận tên tệp `^[a-zA-Z0-9][a-zA-Z0-9._-]*\.(jpg|jpeg|png|webp)$`; từ chối mọi URL
   chứa `%`. **SEC-10:** chặn ký tự nguy hiểm + scheme an toàn TRƯỚC nhánh `existing[raw]`; `collectExistingProductImageURLs` chỉ lấy ảnh của sản
   phẩm + SKU đang hoạt động. Test: `%2e%2e`, `%2f`, `%5c`, tên tệp có khoảng trắng/ký tự lạ, ảnh cũ chứa `javascript:`/`//evil` bị từ chối, ảnh cũ hợp
   lệ vẫn giữ được.

## Kiểm (lệnh ngắn)
`cd services/order && go build ./... && go vet ./... && go test -count=1 ./internal/store/ ./internal/grpcserver/ && go test -count=1 -run 'W2|Customer' ./internal/service/`;
`cd services/product && go build ./... && go vet ./... && go test -count=1 -run 'W2|Collection|Image|Media' ./internal/server/ ./internal/store/`.
