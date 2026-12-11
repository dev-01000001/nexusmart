# Swarm `promo` — promotion + product + search cho đợt "trọn bộ" (09/12)

Đọc trước `.agents/briefs/tron-bo-0912/common.md`, skill `add-migration`, `add-event`. Hợp đồng: `docs/contracts.md` + proto do swarm `ct` chốt.
Bảng việc: `.runs/tron-bo-0912/uc-*.tsv` (B22, A07, B16, S18, S13, A06).

## Được sửa
`services/promotion/**` (migration `services/promotion/internal/store/migrations/008_…`), `services/product/**` (migration `000017_…`;
`queries` + `sqlc generate`), `services/search/**` (migration `000007_…`). Cấm nơi khác; env/allowlist mới ⇒ ghi báo cáo.

## Việc (theo thứ tự)
1. B16 hàng đợi flash sale (Redis): `JoinFlashSaleQueue` (ZSET theo thời điểm vào, một vị trí/user, giới hạn kích thước), cấp `admission_token`
   khi tới lượt theo tốc độ cấu hình (`FLASH_SALE_ADMIT_PER_SECOND`), token ngẫu nhiên lưu băm TTL ≤ 120 s gắn user+flash_sale;
   `GetFlashSaleQueueStatus`; `ConsumeFlashSaleAdmission` nội bộ (service token `order`, dùng một lần, nguyên tử bằng Lua). Hàng đợi chỉ bật cho
   flash sale có cờ (field/config theo contracts); tắt ⇒ checkout như cũ. Test bằng Redis thật kiểu có sẵn (skip khi thiếu) + unit logic.
2. B22 `new_user_only`: cột + field; SaveVoucher/Validate/Reserve từ chối `VOUCHER_NEW_USER_ONLY` khi `order.HasBuyerOrders` = true (client gRPC
   tới order bằng service token `promotion`, timeout + retry; order lỗi ⇒ từ chối an toàn với mã tạm thời, không cho qua).
3. A07 `GetFlashSaleCampaignReport`.
4. S18: sau khi commit thay đổi giá gắn cờ tăng giá gốc ⇒ gọi `user.RecordShopViolation(kind=PRICE_INFLATION)` (service token `promotion`; lỗi ⇒
   log + metric, không chặn); search index giá sau giảm của chương trình shop theo cách contracts chốt (event hoặc RPC) và trả trong kết quả tìm
   kiếm/thẻ sản phẩm; lọc/sắp theo giá dùng giá sau giảm.
5. S13 nhập file `mode=UPSERT` theo `sku_code` trong shop: cập nhật sản phẩm/SKU đã có (giá, tồn ≥ reserved, mô tả…) + ghi stock history + outbox +
   kiểm duyệt như tạo mới; `updated_rows`; file mẫu cập nhật; CREATE giữ nguyên hành vi.
6. A06 `GetPlatformProductStats` (admin).

## Kiểm
Mỗi module: `gofmt -l`, `golangci-lint run --allow-parallel-runners -c ../../.golangci.yml ./...`, `go test -race -count=1` đích danh gói (PG/Redis
test tự skip khi thiếu env), `sqlc generate` sạch (product, search).
