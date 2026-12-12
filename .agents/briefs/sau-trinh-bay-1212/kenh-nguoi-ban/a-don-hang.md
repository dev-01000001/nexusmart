# Swarm A: Đơn hàng và Trả hàng/Hoàn tiền

Đọc `contract.md` cùng thư mục trước: sở hữu file, chữ, URL, lệnh kiểm, báo cáo. Căn cứ: `docs/research/kenh-nguoi-ban/de-xuat.md` (L2, L6, C2, C3, C4, C6) và `hien-trang.md`.

## 1. L2: "Chuẩn bị hàng (n)" phải hỏi lại trước khi đổi trạng thái hàng loạt

Hiện tại, ở `SellerOrdersClient.tsx:781-821`, nút chính "Chuẩn bị hàng (n)" gọi `handleConfirmPagePending` (`:636-660`). Hàm này lặp POST `/api/seller/orders/{id}/confirm` cho mọi đơn "Đã xác nhận" trên trang, không hỏi lại. `n` là số đơn trên trang.

Chủ dự án chọn: giữ thao tác cho cả trang, thêm hộp xác nhận.
- Nhãn nút: "Chuẩn bị {n} đơn". `n` là số đơn **sẽ thật sự đổi trạng thái**: các đơn CONFIRMED trên trang hiện tại, sau khi đã áp bộ lọc.
- Bấm nút thì mở `AlertDialog`:
  - tiêu đề "Chuẩn bị {n} đơn hàng?";
  - thân "{n} đơn Đã xác nhận trên trang này sẽ chuyển sang Đang chuẩn bị. Khách hàng sẽ nhận thông báo.";
  - nút chính "Chuẩn bị hàng", nút phụ "Hủy".
  - Bấm Hủy thì không gửi request nào.
- Sau khi chạy xong, toast ghi số đơn thành công và số đơn lỗi, kèm mã đơn lỗi nếu có.
- Nếu thanh thao tác hàng loạt (khi đã tích chọn đơn) có thao tác đổi trạng thái thì cũng dùng hộp xác nhận này, với `n` là số đơn đã chọn đủ điều kiện.
- Tách phần chọn đơn đủ điều kiện ra hàm thuần trong `sellerOrdersUi.ts`, kèm unit test: đơn khác CONFIRMED không được tính; trang rỗng thì nút bị khoá.

## 2. L6: đơn đã hủy không còn nút in vận đơn

Ở `SellerOrdersClient.tsx:1347` và `:1583`, `labelHref = buildShippingLabelHref(o.tracking_code)` không xét trạng thái.
- Thêm `canPrintShippingLabel(status, trackingCode)` vào `sellerOrdersUi.ts`: chỉ trả `true` khi có mã vận đơn và trạng thái là PREPARING hoặc SHIPPING.
- Áp dụng ở mọi chỗ in vận đơn của người bán: hàng trong bảng, thẻ trên di động, nút in gộp, `SellerOrderDetailClient.tsx`, `SellerOrderQuickDrawer.tsx`.
- Unit test đủ các trạng thái.

## 3. C2: bộ lọc và tab ở 390 px

- `filtersOpen` hiện mặc định là `true` (`SellerOrdersClient.tsx:189`). Đổi thành: mặc định đóng khi màn hình hẹp hơn 768 px, mở từ 768 px trở lên.
  - Dùng `matchMedia` sau khi mount. Không làm lệch hydrate: server render ở trạng thái đóng.
  - Nút "Bộ lọc" hiện số bộ lọc đang bật, ví dụ "Bộ lọc (2)".
- Thanh tab trạng thái ở 390 px phải cuộn ngang được, không cắt chữ (hiện đang ra "Đang chuẩ…").
- Tiêu chí: ở 390×844, thẻ đơn đầu tiên nằm trong màn hình đầu. Ở 1440 px, bộ lọc vẫn mở sẵn như cũ.

## 4. C3: tách tab "Chờ thanh toán / Hủy / Trả"

Tab `OTHER` (`:778`) đang gộp 3 nhóm. Tách thành 3 tab:
- **"Chờ thanh toán"**: `PENDING_PAYMENT`.
- **"Đã hủy"**: `CANCELLED`.
- **"Trả hàng/Hoàn tiền"**: các trạng thái trả hàng mà tab cũ đang gom (đọc code để lấy đúng danh sách). Đầu tab có liên kết "Xem yêu cầu trả hàng/hoàn tiền" sang `/seller/returns`.

Yêu cầu chung:
- Số trên tab lấy từ `status_counts`.
- Kiểm: tổng các tab trạng thái bằng số ở tab Tất cả. Nếu có trạng thái không thuộc tab nào thì ghi vào báo cáo.
- URL theo `contract.md` §3: thêm `PENDING_PAYMENT` và `RETURNS`; `OTHER`/`tra_huy`/`CANCELLED` mở tab "Đã hủy".
- Cập nhật `mapStatusParamToFilter` (`:140`). Tách nó vào `sellerOrdersUi.ts` để test được, kèm unit test.

## 5. C4: lý do hủy đơn chọn từ danh sách

Form hủy ở `SellerOrderDetailClient.tsx:499-512` hiện chỉ có ô nhập tự do. BFF `app/api/seller/orders/[id]/cancel/route.ts` nhận `reason` từ 3 đến 500 ký tự.
- Dùng `RadioGroup` với 5 lựa chọn:
  - "Hết hàng"
  - "Khách hàng yêu cầu hủy"
  - "Không liên lạc được khách hàng"
  - "Sai giá hoặc sai thông tin sản phẩm"
  - "Lý do khác"
- Có thêm ô "Ghi chú thêm" (không bắt buộc). Khi chọn "Lý do khác" thì ô này bắt buộc và đổi tên thành "Lý do".
- Chuỗi gửi đi: `"<lựa chọn>"`, hoặc `"<lựa chọn>: <ghi chú>"` nếu có ghi chú. Riêng "Lý do khác" thì gửi đúng phần ghi chú. **Không đổi API.**
- Chưa chọn lý do thì nút "Xác nhận hủy đơn" bị khoá.
- Hàm dựng chuỗi đặt trong `sellerOrdersUi.ts`, kèm unit test (gồm trường hợp cắt đúng 500 ký tự).
- Nếu form hủy cũng có trong `SellerOrderQuickDrawer.tsx` thì dùng chung cách làm.
- Mục tiêu click: hủy bằng một lý do có sẵn vẫn là 3 click (Hủy đơn hàng → chọn lý do → Xác nhận hủy đơn).

## 6. C6 (phần đơn hàng): đọc `?q=`

`/seller/orders?q=NM-20261212-ECD4FF3D` mở trang với ô tìm đã điền sẵn, danh sách lọc ngay theo `keyword`. Gõ vào ô tìm thì cập nhật `q` trên URL bằng `router.replace`, không thêm lịch sử.

## 7. Chữ

Sửa mọi dòng "Phiên 3" của `kiem-ke-chu.md` (§B.2, §C.3) nằm trong file của swarm A. Danh sách tại commit `2670ec54`, nên số dòng có thể lệch:
- `SellerOrderDetailClient.tsx:446` "In nhãn (Ctrl+P)" → "In vận đơn"; `:537`, `:553` → "trả hàng/hoàn tiền".
- `SellerOrderQuickDrawer.tsx:215`; `SellerOrdersClient.tsx:1090`, `:1470`, `:1660`: "In nhãn…" → "In vận đơn…".
- `SellerReturnsClient.tsx:564, 575, 584, 585, 616, 625, 626`: → "trả hàng/hoàn tiền".
- `SellerReturnsClient.tsx:880` → "In vận đơn trả hàng".
- `SellerReturnsClient.tsx:1270`, `:1288` "Yêu cầu trả hàng về": dùng nhãn ngắn ≤ 4 chữ theo `giong-van.md` §3, ví dụ "Yêu cầu gửi trả". Câu đầy đủ đặt trong thân hộp thoại hoặc dòng mô tả.
- `sellerApiTypes.ts:664-672`, `types.ts:59-60` → "trả hàng/hoàn tiền"; `types.ts:91-92` → "Gói tiêu chuẩn", "Gói giao nhanh".
- Rà thêm trong các file của A: "huỷ/xoá/khoá", "Bạn có chắc", và chữ tiếng Anh lộ ra UI.

## 8. Không làm

- Không đổi luồng tạo vận đơn hay thứ tự nút "Chuẩn bị hàng" / "Tạo vận đơn" (chưa được duyệt).
- Không thêm sắp xếp cho danh sách đơn (API không có `sort_by`).
