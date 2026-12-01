# W2-*-web — Giao diện đợt 2 (chạy SAU khi W2-0b xong; 3 swarm song song, mỗi swarm 1 mục dưới đây)

Luật chung BẮT BUỘC: `.agents/briefs/shopify-e2e/p3-common.md` + `web/CLAUDE.md` + `.claude/rules/frontend.md` + skill `design-system`, `frontend-design`.
Hợp đồng: §1, §4, §5, §6 (dòng W2-A/B/C phần web), §7.2 (bước quay video — UI phải làm được đúng các thao tác đó bằng role + nhãn), §9.4, §9.5.
W2-0b đã làm: route gateway, kiểu DTO (`web/src/lib/gateway-types.ts`, `web/src/lib/site/types.ts`, `templateTypes.ts`), `error-map.ts`, `host.ts`,
`sitemap.ts`, `sellerNav.ts`, stub `web/src/lib/server/{collections,sitemapCollections,sitePages,sitemapPages}.ts` và prop tùy chọn khung nối — DÙNG, không
khai lại. Cần đổi file dùng chung ⇒ ghi vào báo cáo, không sửa.

UI: shadcn/ui + pattern `web/src/components/app/` (IndexTable, DetailLayout, SaveBar, EmptyState, MediaUploader/`SingleMediaUploadButton`…), token
`--ui-*`, chữ theo glossary (viết hoa kiểu câu, nút là động từ ngắn), URL slug tiếng Anh, số tiền `tabular-nums` + `1.234.567₫`. Site cửa hàng
(`(site)/**`, `features/site/**`): import thẳng từng file, overlay nặng `next/dynamic`, giữ First Load JS trang chủ site + trang chi tiết sản phẩm ≤ 296 kB,
không `dangerouslySetInnerHTML`, link ngoài `rel="noopener noreferrer"`. Mỗi trang có đúng 1 `<h1>`, trạng thái rỗng/đang tải/lỗi rõ ràng.

## W2-A-web — Khách hàng
ĐƯỢC SỬA: `web/src/app/(seller)/seller/customers/**`, `web/src/app/api/seller/customers/**`, `web/src/features/seller/customers/**`,
`web/src/features/seller/SellerOrderDetailClient.tsx` (+ test mới `web/scripts/w2-customers*.test.mjs` hoặc cạnh file theo mẫu repo).
Việc: §5.1 (2 BFF route), §5.2 dòng "Seller Customers" + "Order Detail link": danh sách (tìm theo tên / 4 số cuối, lọc tag, chi tiêu tối thiểu, số đơn
tối thiểu, 4 kiểu sắp xếp, phân trang), hồ sơ (KPI, số điện thoại đã che, địa chỉ gần nhất đã che, ghi chú + tag có SaveBar, bảng đơn tóm tắt link
`/seller/orders/[id]`), link từ chi tiết đơn sang hồ sơ khách.

## W2-B-web — Bộ sưu tập + chọn bộ sưu tập trong trình chỉnh sửa giao diện + trang site
ĐƯỢC SỬA: `web/src/app/(seller)/seller/products/collections/**`, `web/src/app/(site)/s/[host]/collections/**`, `web/src/app/api/seller/collections/**`,
`web/src/app/api/collections/**`, `web/src/features/seller/collections/**`, `web/src/features/seller/site/SectionEditorPanel.tsx`,
`web/src/features/seller/site/previewData.ts`, `web/src/features/site/SiteRenderer.tsx`, `web/src/features/site/SiteCollectionView.tsx`,
`web/src/lib/server/collections.ts`, `web/src/lib/server/sitemapCollections.ts` (+ test).
Việc: §5.1 (5 BFF route), §5.2 dòng "Seller Collections", "Site Collection Page", "Xóa dữ liệu mẫu `collection_slug`" mục 1–3 (mục 4
`siteEditorUtils.ts` là của W2-C). Thủ công: chọn sản phẩm của cửa hàng (tìm kiếm), sắp xếp ↑↓, tối đa 200; tự động: chọn danh mục (cây), khoảng giá
(số nguyên ₫), còn hàng, khớp tất cả/bất kỳ; ảnh bìa `SingleMediaUploadButton`. PUT gửi đủ trường văn bản (§9.5).

## W2-C-web — Trang nội dung + menu + SEO + chrome site
ĐƯỢC SỬA: `web/src/app/(seller)/seller/site/pages/**`, `web/src/app/(site)/s/[host]/pages/**`, `web/src/app/(site)/s/[host]/about/page.tsx`,
`web/src/app/(site)/s/[host]/policies/page.tsx`, `web/src/app/api/seller/site/pages/**`, `web/src/app/api/site-pages/**`,
`web/src/features/seller/site/{SellerSiteEditorClient,SiteNavigationEditor,SiteSeoEditor,siteEditorUtils,siteServer}.*`,
`web/src/features/seller/site/pages/**`, `web/src/features/site/{SiteShell,SiteChrome,SiteContentBlocks,templateValidator}.*`,
`web/src/features/site/shell/SiteMobileDrawer.tsx`, `web/src/lib/site/seo.ts`, `web/src/lib/server/sitePages.ts`, `web/src/lib/server/sitemapPages.ts` (+ test).
Việc: §5.1 (6 BFF route), §5.2 dòng "Seller Site Pages", "Menu & SEO", "Site Pages, About, Policies, Chrome & SEO", mục 4 dọn `collection_slug` trong
`siteEditorUtils.ts`; §5.3 tab `?tab=navigation`, `?tab=seo` trong `/seller/site`. Trình soạn 5 khối (heading/paragraph/list/image/faq) có `id` khối
(§9.5) + ↑↓; `templateValidator.ts` khớp luật Go (§5.4).

## Kiểm (lệnh ngắn, manager chạy build + ui-flows + ảnh 3 khổ)
`cd web && npx eslint <file đã sửa…> && npx prettier --check <file đã sửa…> && node --test <test của bạn>`.
