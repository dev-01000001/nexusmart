# T1 — L-14 (P0): xuất bản, khôi phục hoặc xoá trang không hiện lên website cửa hàng

Đọc `CHUNG.md` trước.

## Lỗi
Người bán xuất bản, xuất bản lại, khôi phục bản cũ hoặc xoá trang nội dung. Gateway `/api/v1/sites/by-host` trả bản mới ngay, nhưng web vẫn trả bản cũ hơn 140 giây.

Lý do: web lấy site theo host qua `gw(..., { revalidate: 30, tags: ['site-host:<host>'] })`, tức là đi qua fetch cache của Next. `revalidateTag` không có tác dụng trên tiến trình đã chạy lâu, nguyên nhân chưa rõ. Đồng hồ trong VM Docker chậm 3,77 giờ so với giờ thật.

Bằng chứng (fetch-cache, tiến trình, đồng hồ) ở `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/b1-evidence/`. Báo cáo của phiên 1: `git show feat/r2-trinh-sua-website:docs/research/trinh-sua-website/hien-trang.md` (§7 B1) và `de-xuat.md` (mục 1 và 6).

## Được sửa
- `web/src/lib/server/sites.ts`
- `web/src/lib/server/sitePages.ts`
- `web/src/lib/server/domains.ts`
- `web/src/lib/server/siteLookup.ts`
- `web/src/lib/server/gateway.ts`: chỉ khi cần thêm option `cache: "no-store"`.
- `web/src/features/site/siteContext.server.ts`: **chỉ hàm `fetchPublishedSiteTemplateByHost`** (dòng 145-151). File này của phiên 4, chỉ được đổi đúng hàm này.
- Test unit mới cạnh các file trên (`*.test.mjs`).
- `tests/e2e-web/04_*.test.mjs`

## Tiêu chí nghiệm thu
1. Lấy site theo host, lấy cấu hình website và lấy trang nội dung theo host không còn đi qua fetch cache của Next.
   - Dùng `cache: "no-store"`. Giữ React `cache()` để gộp trong một request. Bỏ `revalidate` và `tags: ['site-host:…']` ở các lệnh này.
   - Danh sách sản phẩm, voucher, giảm giá của site được giữ cache như cũ.
   - Có unit test kiểm option fetch của từng lệnh: test đỏ trước khi sửa, xanh sau khi sửa.
   - Sau khi xuất bản, thư mục fetch-cache không có mục nào mang tag `site-host:` cho các lệnh trên.
2. `publishedSiteHostCache` (cache trong bộ nhớ, ở `siteLookup.ts`) không được để website hiện bản cũ quá 5 giây sau khi xuất bản, khôi phục, xoá trang hoặc khoá cửa hàng.
   - Kiểm TTL và các chỗ gọi xoá cache.
   - Lỗi v-33 (cửa hàng bị khoá vẫn được phục vụ từ cache) có cùng cơ chế. Nếu cách sửa phủ được thì ghi vào báo cáo.
3. Bài `tests/e2e-web/04_*` thêm vòng hai.
   - Cùng một host: xuất bản lần 2, khôi phục, xoá một trang nội dung.
   - Sau mỗi bước, chờ tối đa 5 giây cho tới khi website (qua web, không qua gateway) hiện đúng bản mới.
   - Không chạy được e2e-web: chỉ viết bài, manager chạy.
4. Ghi vào báo cáo số lần gọi gateway thêm ra cho mỗi lượt render `/` của website. Manager sẽ đo p95, yêu cầu tăng không quá 20%.
   - Nếu một lượt render gọi `by-host` nhiều lần thì gộp lại bằng React `cache()`.
5. Viết 3–5 dòng về khả năng vì sao `revalidateTag` không có tác dụng, dựa trên code Next 15 trong `node_modules/next`. Đây là việc phụ.
6. Chạy `npm run lint`, `npm run format:check`, `npm run test:unit`.
   - Chạy `NEXT_DIST_DIR=.next-t1 npm run build`, rồi hoàn nguyên `web/tsconfig.json` nếu build đã sửa nó.

Mã việc cho báo cáo: `t1-l14`.
