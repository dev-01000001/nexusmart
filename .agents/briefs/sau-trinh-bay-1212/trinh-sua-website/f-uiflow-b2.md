# F. Kịch bản ui-flows cho B2 (chặn rời trình sửa khi chưa lưu)

Phiên 1, bước 5. Tiêu chí B2 trong `docs/research/trinh-sua-website/de-xuat.md` có dòng "Có kịch bản trong `tests/ui-flows`". Mã B2 đã xong và đã thử tay trên trình duyệt. Việc này chỉ thêm kịch bản tự động.

## File được sửa

- Chỉ `tests/ui-flows/seller.mjs`.

## File cấm

Mọi file khác, đặc biệt `web/**` và các file khác trong `tests/ui-flows/`. Không commit. Không chạy `make` hay `npm run build`, vì máy đang quá tải.

## Việc cần làm

Thêm một mục vào mảng flow của `buildSellerFlows`, đặt ngay sau mục `seller:site-studio-tabs`, tên `seller:site-editor-leave-guard`. Viết theo đúng kiểu các mục bên cạnh: `gotoPage`, `assert` và locator theo role hoặc label. Các bước:

1. Mở `${origin}/seller/site?tab=customize`. Chờ ô `#site-tagline` (label "Khẩu hiệu ngắn") hiện. Ghi lại giá trị gốc.
2. Sửa ô này thành `<gốc> (thử chưa lưu)` bằng `fill`, rồi chờ khoảng 500 ms.
3. Bấm liên kết "Tổng quan" trong `getByRole("navigation", { name: "Điều hướng chính" })` của thanh bên người bán.
   - Kỳ vọng `getByRole("alertdialog")` hiện, có tiêu đề "Bạn có thay đổi chưa lưu".
   - Bấm nút "Ở lại".
   - Kỳ vọng hộp đóng, URL vẫn chứa `/seller/site`, và `#site-tagline` vẫn là giá trị đã sửa.
4. Dọn trả lại.
   - `fill` lại giá trị gốc. Trạng thái "chưa lưu" tính bằng so với bản đã lưu, nên trả về giá trị gốc là hết "chưa lưu".
   - Chờ khoảng 500 ms rồi bấm lại "Tổng quan".
   - Kỳ vọng không có alertdialog: chờ URL đổi sang `/seller` mà không chứa `/seller/site`, timeout 15 s.
   - Đây là ca "không có thay đổi thì không hỏi".
5. Trả về chuỗi tóm tắt, ví dụ `"hỏi khi chưa lưu, Ở lại giữ thay đổi, sạch thì không hỏi"`.

Ràng buộc:

- **Không bấm** "Lưu nháp", "Xuất bản", "Bỏ thay đổi" hay "Rời trang, bỏ thay đổi". Kịch bản không được đổi dữ liệu của shop.
- Nếu bước nào lỗi giữa chừng, kịch bản vẫn phải cố trả ô về giá trị gốc, dùng `try/finally` với `fill(gốc)`. Như vậy ô không còn sửa dở, dù vốn không có gì được lưu.
- Không kiểm `beforeunload` trong kịch bản này. Phải đóng trang mới kiểm được, mà trang dùng chung cho các mục khác. Phần đó đã thử tay.

## Kiểm tra phải chạy

- `node --check tests/ui-flows/seller.mjs`
- Chạy một lần với bản web trên cổng 43311 (đang chạy sẵn, không khởi động lại, không build):
  `node tests/ui-flows/run.mjs --port 43311 --area seller --only site-editor-leave-guard`
  Kết quả phải là mục này PASS. Trên macOS không có `flock`, nên chạy thẳng lệnh `node`.

Báo lại: diff và kết quả chạy, gồm cả dòng PASS hoặc FAIL.
