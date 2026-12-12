# Swarm C: Sản phẩm, Bộ sưu tập, ảnh

Đọc `contract.md` cùng thư mục trước. Căn cứ: `docs/research/kenh-nguoi-ban/de-xuat.md` (L3, L14, L15, C5, C6, C8, C9, C11).

`IndexTable.tsx` dùng chung với admin và các trang khác của người bán. Mọi thay đổi ở đây phải là prop tuỳ chọn; nơi không truyền prop thì giữ nguyên như cũ (`contract.md` §2).

## 1. L3: ngành hàng không chọn sẵn, có ô tìm

Hiện `ProductFormView.tsx:206-210` tự chọn ngành đầu tiên không bị cấm. Trên stack audit đó là một ngành rác của e2e, hoa hồng 5%. Ô `Select` ở `:1883-1915` liệt kê 580 mục, không có ô tìm.

- Sản phẩm **mới**: `category_id` ban đầu để trống. Sản phẩm **đang sửa**: giữ ngành hiện tại.
- Bấm "Đăng bán" hoặc lưu khi chưa chọn ngành thì:
  - không gửi request;
  - hiện lỗi ngay dưới ô: "Vui lòng chọn ngành hàng.";
  - cuộn tới ô và đặt con trỏ vào đó.
- Thay `Select` bằng ô chọn có tìm kiếm, ghép từ `components/ui/popover` và `components/ui/command`:
  - tìm không phân biệt dấu (chuẩn hoá NFD, bỏ dấu, thường hoá);
  - ngành bị cấm (`is_prohibited`) vẫn hiện nhưng bị khoá, kèm dòng phụ "Ngành hàng bị cấm";
  - giữ hiển thị hoa hồng nếu chỗ cũ đang có;
  - dùng được bằng bàn phím;
  - ở 390 px, danh sách không tràn khỏi màn hình.
- Tách hàm lọc ngành và hàm kiểm "đã chọn ngành chưa" thành hàm thuần (đặt cạnh `ProductFormView.variants.ts` hoặc trong `SellerProductsHelpers.ts`), kèm unit test:
  - gõ "ao thun" ra được ngành có chữ "Áo thun";
  - form mới không có ngành thì không hợp lệ.
- Mục tiêu: chọn đúng ngành bằng ô tìm trong ≤ 3 click (mở ô, gõ, chọn).

## 2. L14 (phiên 2 báo, D4): lỗi tạo mô tả AI

Khi tạo mô tả AI trả 400 (ví dụ tên có từ bị chặn), bản nháp cũ vẫn còn nút "Áp dụng".
- Khi lỗi thì ẩn bản nháp cũ, hiện lý do trả về từ server.
- Chỉ sửa đúng phần này. Không đổi lời gọi API AI.

## 3. L15 (phiên 5 báo): route tải ảnh đổi 409 thành 503

Ở `app/api/seller/media/route.ts:135`, chỉ các mã 400, 401, 403, 413, 415, 429 được giữ nguyên; mã khác thành 503 "UNAVAILABLE". Vì vậy cửa hàng bị tạm khóa (409 `SHOP_SUSPENDED`) nhận câu "dịch vụ tạm gián đoạn".
- Giữ nguyên 409 và mã lỗi upstream. Câu lỗi: "Cửa hàng đang bị tạm khóa nên chưa tải ảnh lên được. Vui lòng xem thông báo của quản trị hoặc liên hệ hỗ trợ." Kiểm câu này theo `giong-van.md` §4.
- Thêm unit test cho phần ánh xạ mã. Nếu route đang viết liền một khối, tách hàm ánh xạ ra để test.

## 4. C5: sắp xếp danh sách sản phẩm

API `GET /api/v1/seller/products` đã có `sort_by` (`docs/contracts.md:278`).
- Đọc service hoặc gateway để biết các giá trị `sort_by` hợp lệ. Chỉ dùng giá trị có thật.
- Thêm `Select` "Sắp xếp" với các lựa chọn có trong API: mới nhất, tồn thấp nhất, giá tăng, giá giảm.
- Giá trị lưu trên URL (`?sort=`) và truyền qua BFF `/api/seller/products`. Nếu BFF đang lọc bỏ tham số này thì sửa BFF và kiểm bằng allowlist.
- Unit test cho ánh xạ tham số.

## 5. C6 (phần sản phẩm): đọc `?q=`

`/seller/products?q=NM-7340` mở trang với ô tìm đã điền sẵn và danh sách đã lọc (API nhận `keyword`, khớp cả `sku_code`). Gõ vào ô tìm thì cập nhật `q` bằng `router.replace`.

## 6. C8: thẻ số liệu ở 390 px

`MetricStrip` (`SellerProductsClient.tsx:1013`) chiếm gần hết màn hình đầu ở 390 px.
- Ở màn hình dưới 768 px, đổi cách trình bày **ngay tại trang**: một hàng cuộn ngang gọn, hoặc chuyển xuống dưới danh sách.
- Không sửa `components/app/MetricStrip.tsx`.
- Tiêu chí: ở 390×844, sản phẩm đầu tiên nằm trong màn hình đầu.

## 7. C9: chọn nhiều sản phẩm, Ẩn và Hiện hàng loạt

- `IndexTable`: thêm prop tuỳ chọn `selection?: { selectedIds: string[]; onChange(ids: string[]): void; getRowId(row): string; bulkActions?: React.ReactNode }`.
  - Khi có prop: thêm cột ô chọn (có ô "chọn tất cả trên trang"). Khi đã chọn ít nhất 1 dòng, hiện thanh hàng loạt gồm "Đã chọn {n}" và `bulkActions`.
  - Ở chế độ thẻ trên di động, mỗi thẻ có ô chọn.
  - Không truyền prop thì giữ nguyên như cũ.
  - Đổi trang hoặc đổi bộ lọc thì bỏ hết lựa chọn.
- Trang Sản phẩm: 2 thao tác "Ẩn" và "Hiện".
  - Gọi `PUT /api/seller/products/{id}` với `status`, qua BFF có sẵn. Theo hợp đồng, người bán chỉ được chuyển `APPROVED`/`OUT_OF_STOCK` sang `HIDDEN`, và `HIDDEN` sang `APPROVED`.
  - Chỉ gửi cho các sản phẩm đủ điều kiện. Số không đủ điều kiện ghi trong hộp xác nhận.
  - Hộp xác nhận: tiêu đề "Ẩn {n} sản phẩm?", thân "Sản phẩm sẽ không còn hiện trên website cửa hàng.", nút chính "Ẩn", nút phụ "Hủy". Thao tác Hiện làm tương tự.
  - Sau khi chạy: toast ghi số thành công và số lỗi, rồi tải lại danh sách.
- Không làm xóa hàng loạt.
- Unit test cho hàm lọc sản phẩm đủ điều kiện Ẩn/Hiện.

## 8. C11 (Q3): thu gọn thư viện ảnh mẫu

Lưới "Chọn ảnh mẫu minh họa" (`ProductFormView.tsx:1085-1160`) đang hiện sẵn trong form.
- Mặc định thu lại sau một liên kết phụ "Dùng ảnh mẫu". Bấm vào thì mở lưới như cũ.
- Giữ nguyên tính năng.

## 9. Chữ

Các dòng "Phiên 3" trong `kiem-ke-chu.md` thuộc file của C:
- `SellerProductsHelpers.ts:205`: bỏ "(CREATE)", "(UPSERT)".
- `SellerProductsHelpers.ts:265-284`: bỏ "(stock)", "(slug)", "(attributes)". Nếu tên cột CSV bắt buộc phải là tiếng Anh thì ghi dạng "Cột `stock` trong tệp: Tồn kho" ở phần hướng dẫn, không đưa vào nhãn.
- `CollectionFormClient.tsx:648` "Đường dẫn (slug)" → "Đường dẫn".
- `SellerCollectionsClient.tsx:384`: rà theo `giong-van.md`.
- Hộp xác nhận xóa ở `ProductFormView.tsx:2056` và `SellerProductsClient.tsx:2565` đổi theo `giong-van.md` §6: "Xóa sản phẩm “…”?" kèm thân nói hậu quả.
- Rà thêm trong các file của C: "huỷ/xoá/khoá", "Bạn có chắc", chữ tiếng Anh lộ ra UI.

## 10. Không làm

- Không ẩn các trường phụ của form sau nút "+" (C12, chưa duyệt).
- Không đổi cây ngành hàng hay dữ liệu.
- Không sửa `sellerServer.ts` (thuộc D). Cần sửa thì ghi vào báo cáo.
