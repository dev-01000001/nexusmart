# Brief A: dữ liệu nguồn khớp ảnh đã sửa trên prod + email hỗ trợ

Bối cảnh: rà soát trước buổi báo cáo đồ án 12/12 phát hiện ảnh lạ trong gallery sản phẩm mẫu. Manager sửa trực tiếp 17 sản phẩm trên prod qua API seller theo đúng file `.agents/briefs/ra-soat-bao-cao/gallery_plan.json`. Seed không cập nhật ảnh cho sản phẩm đã tồn tại, nên dữ liệu nguồn phải được sửa riêng để lần seed sau (DB mới) ra đúng như prod.

## Việc 1: nguồn ảnh sản phẩm khớp `gallery_plan.json`

Mỗi mục trong JSON có `name`, `old_keys`, `new_keys`. `new_keys` là danh sách ảnh mới, đúng thứ tự.
- Khoá dạng `/products/...png` thuộc shop may mặc: sửa mảng `gallery` của sản phẩm cùng tên trong `web/src/data/products.ts`, để `gallery` bằng đúng `new_keys`. Nếu seed còn ghép thêm ảnh khác (ảnh mẫu `/models/...`, ảnh chất liệu `/atmosphere/...`) từ chỗ khác, kiểm tra xem kết quả seed ra có đúng bằng `new_keys` không. Đọc `tools/seed/seed.mjs` chỗ tạo sản phẩm may mặc để biết `images` được lấy từ đâu.
- Khoá dạng `<shop>/<tên>` thuộc 10 shop đa ngành: sửa mảng `images` của sản phẩm cùng tên trong `tools/seed/data/shops/*.json`, để bằng đúng `new_keys`, giữ nguyên thứ tự (ví dụ "Đèn bàn LED" chỉ đổi thứ tự).
- Không sửa SKU, biến thể, `skus[].image`, giá, tên, mô tả. Không xoá khoá khỏi `tools/seed/data/images.json`: ảnh vẫn còn được dùng ở nơi khác. Nếu có test bắt buộc mọi khoá phải được dùng thì báo lại, không tự xoá.

## Việc 2: email hỗ trợ trỏ về tên miền thật

`nexusmart.vn` không có DNS. Đổi sang tên miền đang chạy `nexusmartai.store`:
- `hotro@nexusmart.vn` thành `hotro@nexusmartai.store` trong `web/src/features/platform/PlatformFooter.tsx` và `web/src/app/(shop)/(public)/help/page.tsx`. Cả hai dùng chung một hằng số đặt ở chỗ hợp lý nhất (tìm xem đã có file cấu hình hằng số nền tảng chưa), không tạo file mới nếu đã có chỗ.
- `support@nexusmart.vn` thành `hotro@nexusmartai.store` trong `services/user/internal/service/helpers.go` (thông báo tài khoản bị khoá) và test tương ứng `security_w2a_test.go`.
- Chỉ đổi email hỗ trợ. Các chỗ khác dùng `nexusmart.vn` (cấu hình tên miền, test, dữ liệu mẫu) giữ nguyên.

## Thư mục được sửa

`web/src/data/products.ts`, `tools/seed/data/shops/*.json`, `web/src/features/platform/`, `web/src/app/(shop)/(public)/help/page.tsx`, `services/user/internal/service/helpers.go`, `services/user/internal/service/security_w2a_test.go`.

Cấm sửa: `bao-cao-do-an/` (một agy khác đang làm), mọi thứ khác. Không chạy docker, không đụng prod, không commit.

## Lệnh phải xanh

```bash
cd tools/seed && node --test *.test.mjs lib/*.test.mjs
cd web && npm run lint && npm run format:check && npm run test:unit && npm run check:data && npx tsc --noEmit
cd services/user && go test -race ./internal/service/
```

## Báo lại

Danh sách sản phẩm đã sửa (tên, gallery cũ, gallery mới), hằng số email đặt ở đâu, output các lệnh kiểm tra, và mọi chỗ không làm được.
