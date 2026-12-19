# Swarm `be-admin`: M1, M6, M7

Đọc trước `.agents/briefs/sua-loi-test-agent-1712/common.md`.

**Được sửa**
- `services/promotion/**`
- `services/user/internal/site/**`
- `web/src/features/admin/**`
- `web/src/app/(admin)/**`
- `web/src/app/api/admin/**`

**Cấm sửa:** mọi thứ khác. Đặc biệt:
- `web/src/lib/**` và `web/src/components/**`
- `web/src/features/{seller,site,platform}/**`
- `web/src/app/api/seller/**`
- `proto/**`, `gen/go/**`
- `services/payment/**`

Ba swarm khác đang sửa phần web còn lại cùng lúc.

## 1. M1: trần mức giảm tối thiểu Flash Sale lệch nhau (90% ở web, 99% ở backend)

- Hiện trạng:
  - Giao diện quản trị và BFF chặn ở 90%: `web/src/features/admin/AdminFlashSaleHelpers.ts:12` có `MAX_FLASH_SALE_DISCOUNT_PERCENT = 90`, và `web/src/app/api/admin/flash-sales/route.ts:44` cũng chặn 90.
  - Backend lại cho tới 99%: `services/promotion/internal/service/promotion.go:885-887`.
- Chốt (manager): trần là **90**. Chỉ sửa backend, đổi cả câu lỗi cho khớp. Web giữ nguyên.
- Tìm thêm mọi chỗ khác trong `services/promotion` kiểm `min_discount_percent` (cập nhật khung giờ, nếu có) và dùng cùng trần.
- Test Go:
  - `CreateFlashSale` với 91 ⇒ `InvalidArgument`.
  - Với 90 ⇒ tạo được.
  - Đi theo mẫu test service có sẵn của gói. Nếu test cần Postgres thật thì viết theo mẫu tự skip, và báo manager.

## 2. M6: lý do từ chối hoàn tiền lớn có hai ngưỡng ở hai màn quản trị

- Cả hai màn cùng gọi một endpoint backend `/api/v1/admin/approvals/refund/{id}/decide`.
- Thẻ «Phê duyệt 2 người» ở `/admin/settings`:
  - Màn: `web/src/features/admin/AdminApprovalsPanel.tsx:241-244` chặn khi dưới 3 ký tự.
  - BFF: `web/src/app/api/admin/approvals/refund/[id]/decide/route.ts:30-33` cũng chặn dưới 3 ký tự, và cắt im lặng ở 1000.
- Màn «Đối soát & sổ cái» ở `/admin/reconciliation`:
  - Màn và BFF `web/src/app/api/admin/refunds/[id]/decide/route.ts:22` dùng `validateRefundApprovalDecisionInput` trong `web/src/features/admin/AdminReconciliationHelpers.ts:453-466`: chặn dưới 4 ký tự, báo lỗi khi quá 500.
- Chốt (manager):
  - Một quy tắc duy nhất là `validateRefundApprovalDecisionInput`: tối thiểu 4 ký tự sau khi trim, tối đa 500 thì báo lỗi, không cắt im lặng. Giữ nguyên câu chữ của hàm này.
  - Thẻ «Phê duyệt 2 người» và route `approvals/refund/[id]/decide` dùng đúng hàm/hằng đó: kiểm phía màn trước khi gửi, kiểm lại ở BFF.
  - Không sửa backend `services/payment`.
- Test: `node --test` cho thấy route hoặc hàm dùng ở `/admin/settings` từ chối lý do 3 ký tự và lý do 501 ký tự, nhận lý do 4 ký tự.

## 3. M7: tên miền riêng đuôi `.invalid` lọt kiểm tra ở chế độ DNS thật

- Hiện trạng:
  - `services/user/internal/site/validate.go:360-368` (`ValidateCustomHostname`) chỉ chặn `.test` khi `!allowMockTest`.
  - `.invalid` (RFC 2606) vì thế lọt qua, khiến `services/user/internal/service/domains.go:420-430` gọi Cloudflare rồi trả 503.
- Chốt (manager):
  - Chặn `.invalid` ở CÙNG điều kiện với `.test` (`!allowMockTest`), trả cùng loại lỗi `invalid_hostname`.
  - Ở chế độ mock (prod hiện chạy `CF_MODE=mock`), `.test` và `.invalid` vẫn được nhận, vì kịch bản test_agent thêm tên miền `<mã>.invalid` rồi gỡ.
  - Không sửa web: `web/src/lib/site/domains.ts:339` đã đổi `invalid_hostname` thành câu tiếng Việt.
- Test: thêm ca vào test có sẵn `services/user/internal/site/validate_test.go` (thuộc phần bạn được sửa):
  - `shop.invalid` bị từ chối khi `allowMockTest=false`.
  - Được nhận khi `allowMockTest=true`.

## Kiểm trước khi báo xong

```
cd services/promotion && go test -count=1 ./internal/service/ && gofmt -l internal
cd services/user && go test -count=1 ./internal/site/ && gofmt -l internal/site
cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test <tệp test của bạn>
cd web && npx eslint <tệp web đã sửa>
cd web && npx prettier --check <tệp web đã sửa>
```

Lệnh `go test` cả gói `internal/service/` mà quá 2 phút thì chạy theo `-run`.
