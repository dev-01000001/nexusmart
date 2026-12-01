# P3-USER — `ConfigV2.navigation/seo` + khối trang có `id` + SEC-08 (`services/user`)

Luật chung BẮT BUỘC: `.agents/briefs/shopify-e2e/p3-common.md`. Hợp đồng: §5.4 mục 2 (navigation, seo, sở hữu media), §9.1 câu 2, §9.5 (khối có `id`).
Bảo mật: `.runs/shopify-e2e/sec-wave1.md` SEC-08.

## ĐƯỢC SỬA
`services/user/**` (code + test + `queries/`; KHÔNG migration mới trừ khi bắt buộc — nếu cần, báo manager trước). Không sửa `proto/`, `gen/go`,
gateway, web. Thêm migration ⇒ nhớ thêm tên file vào test ghim danh sách `internal/service/unify_sites_test.go`.

## Việc
1. `internal/site/schema_v2.go`: thêm `Navigation` + `SEO` vào `ConfigV2` (`omitempty`, tương thích ngược 100% — config cũ không có 2 trường vẫn hợp lệ,
   render y như cũ). Validate trong `validate.go` theo §5.4 mục 2: header 0..8, footer 0..3 cột × 1..8 link, label/title độ dài, `kind` + `target` (builtin
   allowlist slug tiếng Anh; page/collection/product slug regex; external chỉ `https://`, chặn userinfo + host nội bộ qua `isDisallowedImageHost`),
   `id` 1..64 duy nhất; seo meta_title ≤70, meta_description ≤160, og_image_url theo `ValidateShopImageURL(field, url, shopID)` đã có ở
   `internal/site/page_blocks.go`. Tổng config vẫn ≤128 KiB, depth ≤8.
2. Áp kiểm sở hữu `/media/shops/<own_shop_id>/` cho các trường ảnh `ConfigV2` cũ (logo, banner, khối image) NẾU hàm validate đã có `shop_id` ở 1 chỗ
   gọi; nếu phải luồn qua nhiều tầng ⇒ `// ponytail:` + báo manager (§9.1 câu 2).
3. `ApplyTemplateToConfig`: giữ nguyên `navigation` và `seo` đang có khi đổi mẫu (+ test).
4. `internal/site/page_blocks.go`: khối nhận thêm trường tùy chọn `id` (`^[a-z0-9-]{1,40}$`, duy nhất trong trang); vẫn chặn field lạ khác (+ test).
5. **SEC-08:** `GetShopBankAccountForPayout` chỉ nhận token service có `claims.Service == "payment-service"` (đọc tên service thật mà payment ký —
   `services/payment/src/` tìm chỗ ký token gọi user); `GetVerifiedShopBankAccountByShopID` (hoặc truy vấn tương ứng) thêm điều kiện cửa hàng ACTIVE.
   Test cho cả hai.

## Kiểm (lệnh ngắn)
`cd services/user && go build ./... && go vet ./... && go test -count=1 ./internal/site/ && go test -count=1 -run 'W2|Config|Template|Bank|Unify' ./internal/service/`.
