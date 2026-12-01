# S0b — Hợp đồng đợt 2 BẢN CUỐI (CHỈ ĐỌC code, chỉ ghi 1 file tài liệu)

Đọc trước: `.agents/briefs/shopify-e2e/common.md`, `AGENTS.md`, `.runs/shopify-e2e/wave2-contract.md` (bản S0a), `.agents/briefs/shopify-e2e/wave2-decisions.md`
(manager đã cắt bớt — BẮT BUỘC theo), `.agents/briefs/thuat-ngu-chuan/glossary.md` (URL slug tiếng Anh + thuật ngữ + giọng văn, chốt 27–28/11),
`docs/contracts.md`, skill `add-rpc`, `add-migration`.

Bối cảnh: đợt 1 đã vào `main` (payouts, media `/media/shops/...`, F1–F6). Một phiên khác vừa đổi TOÀN BỘ route web sang slug tiếng Anh và thuật ngữ
chuẩn (12 commit `thuat-ngu`, đã có trong working tree) ⇒ đường dẫn file trong bản S0a (vd `web/src/app/(site)/s/[host]/gioi-thieu/...`,
`/seller/khach-hang`, `/bo-suu-tap/[slug]`, `/trang/[slug]`) đã CŨ. Phải đối chiếu lại với code hiện tại.

KHÔNG sửa file nào trong repo. Chỉ ghi `.runs/shopify-e2e/wave2-contract-v2.md` (thay thế bản S0a, tự đủ — swarm triển khai chỉ đọc bản này).

## Nội dung bắt buộc (bảng là chính, có `file:dòng` thật cho mọi khẳng định về code hiện có)
1. **URL** (theo glossary, kiểu Shopify):
   - Seller: `/seller/customers`, `/seller/customers/[buyerId]`; `/seller/products/collections`, `/seller/products/collections/new`,
     `/seller/products/collections/[id]`; `/seller/site/pages`, `/seller/site/pages/new`, `/seller/site/pages/[id]`. Menu + SEO trang chủ sửa ngay
     trong trình chỉnh sửa giao diện `/seller/site` (mục/tab mới), đi theo nháp → xuất bản sẵn có.
   - Site: `/collections/[slug]`, `/pages/[slug]`; `/about` và `/policies` hiển thị trang hệ thống `about`/`policies` khi đã xuất bản, chưa có
     thì giữ nội dung mặc định hiện tại. Slug hệ thống tiếng Anh (`about`, `policies`), danh sách slug cấm trùng route site hiện có.
   - Không cần 308 cho route mới. Ghi rõ chỗ phải thêm prefix (middleware/host.ts, sitemap).
2. **Áp quyết định cắt bớt** (`wave2-decisions.md`): Khách hàng tính khi đọc từ `orders` + bảng `shop_customer_notes` (không `shop_customers`,
   không email/GetProfile); Bộ sưu tập không đụng `search`, không `products.tags`, luật: danh mục (kèm con) / khoảng giá / còn hàng; Trang nội dung
   một bảng `site_pages` cột nháp + cột đã xuất bản, trạng thái DRAFT/PUBLISHED/HIDDEN, KHÔNG versions/rollback.
3. **Proto cuối** cho `order`, `product`, `user`: message + RPC, tên trường, kiểu, số thứ tự, theo phong cách file hiện có; RPC nào public (khách
   vãng lai đọc bộ sưu tập theo slug, trang đã xuất bản theo host+slug) — xem cách RPC public hiện có được phép không JWT (product ListProducts,
   user GetSiteByHost…) và ghi đúng cơ chế; RPC nào vào `internalRPCs`.
4. **Migration**: tên file đúng kiểu đánh số — order `0022_…`, product `000014_…`, user `0014_…` (kiểm lại số cuối hiện có); DDL đầy đủ, index,
   ràng buộc, trần (≤ 200 SP bộ sưu tập thủ công, ≤ 30 trang/site, độ dài trường).
5. **REST gateway** cuối: bảng đúng định dạng `docs/contracts.md` (method, path, quyền, query/body, response, mã lỗi). Bỏ mọi route rollback/
   versions/search của bản S0a.
6. **Web**: danh sách BFF route tường minh (`web/src/app/api/**`), trang mới, component sửa (đường dẫn hiện tại sau đổi route), mục menu người bán
   (nhãn theo glossary; vị trí nhóm trong `web/src/features/seller/shell/sellerNav.ts`), thay dữ liệu mẫu `collection_slug`/`COLLECTION_SUGGESTIONS`
   trong Site Studio bằng bộ sưu tập thật (liệt kê đúng file/dòng hiện tại), khối nội dung trang an toàn theo ADR-0001 (không HTML/JS thô).
7. **Ownership** không giao nhau: W2-0 (proto, gen/go, `pkg/common/auth`, gateway route + handler mỏng + test RBAC, `docs/contracts.md`, web dùng
   chung: `sellerNav.ts`, `web/src/lib/site/host.ts`, `web/src/app/sitemap.ts`, `web/src/lib/gateway-types.ts`, `web/src/lib/server/error-map.ts`);
   W2-A (`services/order` + web khách hàng); W2-B (`services/product` + web bộ sưu tập + Site Studio chọn bộ sưu tập + trang site
   `/collections/[slug]`); W2-C (`services/user` + web trang/menu/SEO + SiteShell/SiteChrome/seo). File nào hai swarm cùng cần thì giao W2-0 hoặc
   chỉ rõ thứ tự.
8. **Test + nghiệm thu đo được** từng tính năng (unit, PG integration chạy trong `make test-db`, e2e Go `tests/e2e/5x_*`, e2e-web, ui-flows) và
   **các bước nối thêm vào hành trình** `tests/ui-flows/journey.mjs` (vd người bán xem khách vừa mua + ghi chú/tag; tạo bộ sưu tập thủ công + tự
   động, gắn vào trang chủ site; tạo trang "Hướng dẫn bảo quản", sửa /about, thêm vào menu; đặt SEO; khách thấy trên site) để quay video đợt 2.
9. **Rủi ro + phần cắt** nếu thiếu thời gian (`ponytail:` kèm trần).

Ngắn, bảng là chính. Báo cáo cuối: 10 dòng tóm tắt + danh sách câu hỏi cần manager quyết (nếu có).
