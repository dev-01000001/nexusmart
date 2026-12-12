# Swarm F: trạng thái đang tải cho site cửa hàng (L12)

Đọc `P2-CHUNG.md` và `CHUNG.md` cùng thư mục trước.

## File được sửa

Chỉ tạo file mới:
- `loading.tsx` trong `web/src/app/(site)/s/[host]/`: `products/`, `products/[slug]/`, `collections/[slug]/`, `search/`, `orders/`, `orders/[id]/`;
- nếu cần, **một** file component khung tải dùng chung trong `web/src/features/site/`, ví dụ `SiteLoadingSkeletons.tsx`.

Không sửa file có sẵn nào. Dùng `@/components/ui/skeleton` (chỉ import, không sửa).

## L12: `(site)` không có trạng thái đang tải

- **Hiện tại.** Không có `loading.tsx` nào trong `src/app`. Mạng chậm thì bấm link không thấy phản hồi gì cho tới khi trang mới tải xong.
- **Cần.**
  1. Mỗi route trên có khung tải giống bố cục trang thật, để khi trang hiện ra thì bố cục không nhảy:
     - danh sách sản phẩm, bộ sưu tập, tìm kiếm: lưới thẻ sản phẩm (2 cột trên điện thoại, 4 cột trên máy tính) và thanh tiêu đề;
     - trang sản phẩm: ảnh + cột thông tin (xếp dọc trên điện thoại);
     - danh sách đơn: vài hàng đơn;
     - chi tiết đơn: thẻ tiêu đề + vài thẻ nội dung.

     Đọc page và component thật của từng route để lấy kích thước và khoảng cách gần đúng.
  2. Khung tải nằm trong layout của site, nên header và footer của cửa hàng vẫn hiện.
  3. Có `role="status"`, `aria-busy="true"` và chữ ẩn cho trình đọc màn hình: "Đang tải".
  4. Chỉ dùng biến màu và lớp có sẵn (`design-system`), không thêm CSS mới. Hiệu ứng nhấp nháy của `Skeleton` phải tắt được theo `prefers-reduced-motion` nếu `Skeleton` đã hỗ trợ; nếu chưa hỗ trợ thì ghi vào báo cáo, không sửa.
  5. Không fetch dữ liệu trong `loading.tsx`.

## Kịch bản manager sẽ tự kiểm

Playwright, mạng "Slow 4G", 390 và 1440 px. Từ trang chủ `bach-dang` bấm sang: danh sách sản phẩm, một sản phẩm, một bộ sưu tập, tìm kiếm, đơn hàng, một đơn. Mỗi lần chuyển trang, khung tải phải hiện trong vòng 200 ms.
