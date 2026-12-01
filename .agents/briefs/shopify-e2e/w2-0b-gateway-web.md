# W2-0b — Gateway route đợt 2 + file web dùng chung + khung nối

Luật chung BẮT BUỘC: `.agents/briefs/shopify-e2e/p3-common.md`. Hợp đồng: §1.2 (bảng file định tuyến), §4 (REST + mã lỗi), §5.1 (BFF — chỉ phần
chung), §5.3 (menu người bán), §6 dòng W2-0, §9.4, §9.5. Backend đã có (commit `903a6e20`): RPC order `ListShopCustomers/GetShopCustomer/
UpdateShopCustomerCRM`, product 6 RPC bộ sưu tập, user 9 RPC trang nội dung — đọc file `.go` mới để biết đúng hành vi/mã lỗi.

## ĐƯỢC SỬA
- `services/gateway/internal/router/router.go`, `services/gateway/internal/httpx/response.go`
- MỚI: `services/gateway/internal/router/handlers_{customers,collections,site_pages}.go`, `services/gateway/internal/router/w2_routes_test.go`
- `docs/contracts.md` (bỏ ghi chú "gateway triển khai ở P3" cho route đã làm)
- web dùng chung: `web/src/features/seller/shell/sellerNav.ts`, `web/src/lib/site/host.ts`, `web/src/app/sitemap.ts`, `web/src/lib/gateway-types.ts`,
  `web/src/lib/server/error-map.ts`, `web/src/lib/site/types.ts`, `web/src/features/site/templateTypes.ts` (+ test sẵn có của các file này)
- MỚI (stub trả rỗng, swarm web sau điền): `web/src/lib/server/collections.ts`, `web/src/lib/server/sitemapCollections.ts`,
  `web/src/lib/server/sitePages.ts`, `web/src/lib/server/sitemapPages.ts`
- Khung nối (chỉ khai prop tùy chọn + truyền xuống, KHÔNG đổi logic/UI): `web/src/app/(seller)/seller/site/page.tsx`,
  `web/src/app/(site)/s/[host]/page.tsx`, `web/src/features/seller/site/SitePreviewContent.tsx`, `web/src/features/seller/site/SellerSiteEditorClient.tsx`,
  `web/src/features/seller/site/SectionEditorPanel.tsx`, `web/src/features/site/SiteRenderer.tsx`

## Việc
1. Gateway: 20 route §4.1–4.3 theo đúng mẫu handler + middleware RBAC sẵn có (seller lấy `shop_id` từ JWT, không đọc từ body/query; route công khai
   dùng `PublicOutgoingContext` như `handleListProducts`; `assertValidId`/UUID cho path; DTO snake_case như route cũ, ẩn `commission_rate_bps`,
   `flagged_keywords` ở DTO công khai). Phân trang kẹp trần (§9.5). PUT bộ sưu tập gửi đủ trường + đặt `has_*` theo trường có trong body; POST mặc
   định `is_visible=true` (§9.5). Rate limit/audit theo mẫu route seller cũ.
2. `response.go`: 7 mã lỗi §4.4 (`extractDomainCode` đúng nhánh gRPC code). Đọc cách service mới trả mã (prefix `MÃ:` trong message) cho khớp.
3. `w2_routes_test.go` (fake gRPC client nhúng interface như test sẵn có): ẩn danh → 401 ở route seller, buyer → 403, seller không truyền được shop khác,
   route công khai không chuyển `Authorization`, map đủ 7 mã lỗi, JSON đúng §4.
4. Web dùng chung: `host.ts` thêm `/api/collections`, `/api/site-pages` vào 2 danh sách §1.2 (+ test); `sitemap.ts` nối `/collections/<slug>` và
   `/pages/<slug>` (trang tùy chỉnh PUBLISHED, `!is_system`) qua 2 stub sitemap; `sellerNav.ts` 3 mục §5.3 (nhãn glossary, có trong command palette);
   `gateway-types.ts` + `types.ts` + `templateTypes.ts`: kiểu DTO khách hàng/bộ sưu tập/trang + `navigation`/`seo` trong config site; `error-map.ts`:
   7 thông điệp tiếng Việt §4.4 (theo glossary).
5. Khung nối: prop tùy chọn `collections?`, `sitePages?`, `collectionProductsBySlug?`, `seo?` khai và truyền xuống theo §6 dòng W2-0, mặc định rỗng —
   giao diện hiện tại KHÔNG đổi khi prop rỗng.

## Kiểm (lệnh ngắn)
`cd services/gateway && go build ./... && go vet ./... && go test -count=1 -run 'W2|TestGRPC' ./internal/router/ ./internal/httpx/`;
`cd web && npx eslint <file đã sửa…> && node --test <test của host.ts, sellerNav, error-map nếu có>`.

## Thêm (manager 30/11, sau commit SEC3) — cập nhật `docs/contracts.md` cho hành vi mới đã có trong code
- Dòng `POST /api/v1/seller/media` (~:301): ảnh được bóc metadata trước khi băm/lưu (JPEG/PNG decode + encode lại, áp hướng EXIF Orientation trước;
  WebP bỏ chunk EXIF/XMP/ICCP + byte dư) nên sha256/bytes/width/height trả về là của ảnh đã làm sạch; > 40 triệu điểm ảnh ⇒ `400`; quá số upload đồng
  thời (`MEDIA_UPLOAD_MAX_CONCURRENCY`, mặc định 4) ⇒ `429 RATE_LIMITED` + `Retry-After: 5`. `GET /media/*`: CSP `default-src 'none'; frame-ancestors
  'none'`, `Content-Disposition: inline`, `If-None-Match` > 256 ký tự bị bỏ qua.
- Dòng `POST /api/v1/admin/orders/{id}/escrow/release` (~:415): `404 NOT_FOUND` khi `{id}` không phải đơn hàng con có phân bổ (mã nhóm thanh toán/mã lạ);
  `409 FAILED_PRECONDITION` như cũ; audit chỉ ghi khi 2xx.
- Mục `MAKER_CHECKER_CONFLICT` (~:851): thêm duyệt yêu cầu rút tiền của người bán (người duyệt = người tạo ⇒ `403`).
