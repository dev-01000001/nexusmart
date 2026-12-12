# Swarm F: trạng thái đang tải khi chuyển trang trên site cửa hàng (L12)

Đọc `P2-CHUNG.md` và `CHUNG.md` cùng thư mục trước.

## Vì sao không dùng `loading.tsx`

Đề xuất ban đầu là thêm `loading.tsx`. Manager đã kiểm và **bỏ cách này**:
- `loading.tsx` làm trang stream. Khi đó `notFound()` và `redirect()` gọi trong page không còn đặt được mã HTTP: trang trả 200 kèm meta `noindex` hoặc chuyển hướng phía client.
- `loading.tsx` ở `products/` và `orders/` bọc luôn route con `[slug]` và `[id]`.
- e2e-web đang kiểm 404 ở các route này:
  - PDP của shop khác (`03_isolation_and_security.test.mjs:220-224`);
  - `/products/khong-ton-tai` và `/collections/khong-ton-tai` (`04_site_lifecycle_and_seo.test.mjs:448`);
  - đơn của site khác (`03_isolation_and_security.test.mjs:377`).
- Trên mạng "Slow 4G" mỗi lượt gọi máy chủ đã quá 200 ms, nên chỉ phản hồi phía trình duyệt mới đạt mục tiêu.

**Không tạo `loading.tsx` nào. Mã HTTP của mọi trang không được đổi.**

## File được sửa

- File mới `web/src/features/site/SiteNavigationPending.tsx` (client component) và, nếu tách logic, `siteNavigationPending.ts` + `.test.mjs` cùng thư mục.
- `web/src/app/(site)/s/[host]/template.tsx`: chỉ thêm component này. `template.tsx` được dựng lại mỗi lần đổi route, nên trạng thái đang tải tự xoá khi trang mới hiện.

Cấm sửa `app/(site)/s/[host]/layout.tsx`, `features/site/SiteShell.tsx`, `features/site/shell/**` và `features/site/siteNav.ts`: phiên 1 đang sửa. Dùng `@/components/ui/*` nếu cần, chỉ import.

## Cần

1. Người mua bấm một link trong site (thẻ `<a>`, gồm `next/link`) dẫn tới trang khác của cùng site: trong vòng 150 ms hiện một thanh mảnh ở mép trên màn hình, chạy dần cho tới khi trang mới hiện.
   - Bỏ qua các trường hợp:
     - khác origin;
     - `target` khác `_self`;
     - có `download`;
     - phím Ctrl, Cmd, Shift hoặc Alt, hoặc không phải chuột trái;
     - chỉ đổi `#hash`;
     - cùng đường dẫn và cùng query.
   - Bắt sự kiện click ở `document`.
2. Thanh tắt khi `usePathname()` hoặc `useSearchParams()` đổi, ví dụ đổi trang hay đổi bộ lọc trên cùng route. Bọc phần dùng `useSearchParams` trong `<Suspense fallback={null}>`.
   - Thêm hạn chót khoảng 10 giây để thanh không treo mãi, ví dụ khi link bị chặn bằng `preventDefault` mà không chuyển trang.
3. Truy cập: có `role="status"` với chữ ẩn "Đang tải trang". Chuyển động tắt theo `prefers-reduced-motion` (`motion-safe:` / `motion-reduce:`).
4. Màu theo biến của site (`bg-primary` hoặc biến `--ui-*` có sẵn), không thêm CSS mới, không thêm package.
5. Hàm thuần quyết định "click này có phải chuyển trang trong site không", kèm test cho từng trường hợp bỏ qua ở mục 1.

## Kịch bản manager sẽ tự kiểm

Playwright, mạng "Slow 4G", 390 và 1440 px. Từ trang chủ `bach-dang` bấm sang:
- danh sách sản phẩm;
- một sản phẩm;
- một bộ sưu tập;
- trang 2 của danh sách;
- đơn hàng, rồi một đơn.

Mỗi lần bấm, thanh đang tải phải hiện trong vòng 200 ms và tắt khi trang mới hiện. Mã HTTP các ca 404 ở trên không đổi.
