# Swarm D: Khuyến mãi, Khách hàng, Cài đặt

Đọc `contract.md` cùng thư mục trước. Căn cứ: `docs/research/kenh-nguoi-ban/de-xuat.md` (L4, C7, mục 2b) và `hien-trang.md` (L4).

## 1. L4: tab Flash Sale hiện đúng khung giờ và trạng thái

**Hiện tại:**
- `sellerServer.ts:411-417` `loadFlashSales()` chỉ tải 50 khung gần nhất (`page_size: 50`).
- Ở `SellerPromotionsClient.tsx:279-283`, SKU thuộc khung giờ không nằm trong 50 khung đó thì hiện "Khung giờ #7abd4395", trạng thái mặc định "sắp diễn ra" (`upcoming`), kể cả khi khung đã kết thúc từ 02/12.
- Khung đã kết thúc vẫn ghi "Còn 2 suất · Đã duyệt", dù suất đã được giải phóng.
- Danh sách tab khung giờ liệt kê cả các khung e2e không có SKU nào của shop.

**API:** `GET /api/v1/seller/flash-sales?status=UPCOMING|ACTIVE|ENDED&page&page_size` và `GET /api/v1/seller/flash-sales/items` (`docs/contracts.md:353-355`). Không có API lấy khung giờ theo ID cho người bán.

**Sửa:**
- `loadFlashSales` (hoặc một hàm mới):
  - tải **đủ** các khung `UPCOMING` và `ACTIVE`, đọc hết các trang, có giới hạn an toàn, ví dụ 10 trang;
  - tải thêm trang đầu của `ENDED` để có tên các khung vừa kết thúc.
- SKU có `flash_sale_id` không nằm trong các khung UPCOMING hoặc ACTIVE đã tải: xếp vào trạng thái **đã kết thúc**. Tên lấy từ ENDED nếu có, không có thì ghi "Khung giờ đã kết thúc". Không bao giờ hiện "#id" và không mặc định "sắp diễn ra".
- Trạng thái theo giờ (sắp diễn ra, đang diễn ra, đã kết thúc) tính từ `starts_at`, `ends_at` và trạng thái `ENDED` của khung.
- Dòng SKU thuộc khung đã kết thúc: thay "Còn n suất" bằng "Đã bán {đã bán}/{tổng}", với đã bán = tổng − còn lại.
- Tab khung giờ chỉ gồm:
  - các khung có ít nhất 1 SKU của shop;
  - các khung UPCOMING hoặc ACTIVE còn mở đăng ký, dùng cho form "Đăng ký Flash Sale".
  - Khung ENDED không có SKU của shop thì không hiện.
- Tách phần ghép khung giờ với SKU thành hàm thuần, kèm unit test:
  - SKU có khung không tải được thì thành "đã kết thúc", không thành `upcoming`;
  - khung ACTIVE thì "đang diễn ra";
  - tính đúng "Đã bán x/y";
  - lọc đúng danh sách tab.

**Tiêu chí:**
- Shop Kho Basic Sài Gòn (`seller-saigon@nexusmart.local`): SKU của khung 02/12 hiện "Đã kết thúc".
- Khung "R2 kiểm thử Flash Sale 22h" (đã kết thúc sớm) hiện "Đã kết thúc · Đã bán 1/3".
- Không còn tab khung e2e nào không có SKU của shop.

## 2. C7: tìm và lọc mã giảm giá

Hiện chưa có ô tìm hay bộ lọc trạng thái. Shop Bạch Đằng có 66 mã. API `GET /api/v1/seller/vouchers` nhận `status` và trả cả danh sách (`docs/contracts.md:340`).
- Ô tìm theo mã hoặc tên. Lọc ngay trên trình duyệt, không phân biệt hoa thường hay dấu.
- Tab trạng thái: Tất cả · Đang chạy · Sắp chạy · Đã hết hạn · Đã tắt. Tính từ `status`, `is_active`, `starts_at`, `ends_at` có trong dữ liệu.
- Có trạng thái trống khi không có kết quả, theo `giong-van.md` §5: "Không có mã giảm giá nào khớp bộ lọc." kèm nút "Xóa bộ lọc".
- Lưu tab và từ khoá trên URL (`?voucher_status=`, `?voucher_q=`) bằng `router.replace`.
- Tách hàm lọc thành hàm thuần, kèm unit test cho từng trạng thái và cho tìm có dấu hoặc không dấu.
- Tiêu chí: gõ "R2TEST" ra đúng 1 mã (shop Sài Gòn). Tab "Đã hết hạn" không có mã đang chạy.

## 3. D5 (phiên 2 báo) và đổi tên trang Cài đặt trong `SellerProfileClient.tsx`

**Chỉ** sửa 2 chỗ sau. Không đụng khối "Gợi ý trả lời AI", vì phiên 2 đang thay khối đó.
- Tiêu đề trang (`PageHeader` hoặc `h1`) đổi thành "Cài đặt cửa hàng", vì menu đổi "Hồ sơ cửa hàng" thành "Cài đặt".
- Khối "Trả lời tự động khi ngoại tuyến": tiêu đề và dòng mô tả sai với hành vi, vì lời chào được gửi cho **mọi** hội thoại mới.
  - Đổi tiêu đề thành "Lời chào tự động".
  - Mô tả: "Gửi cho khách hàng khi bắt đầu một hội thoại mới."
  - Không đổi logic hay API.

## 4. Chữ

Các dòng "Phiên 3" trong `kiem-ke-chu.md` thuộc file của D:
- `SellerPromotionsClient.tsx:1507` "đặt đơn" → "đặt hàng".
- Hộp xác nhận `SellerPromotionsClient.tsx:1804` và `PromotionsDiscountProgramsTab.tsx:970`: theo `giong-van.md` §6, ví dụ "Xóa mã giảm giá {mã}?" hoặc "Kết thúc chương trình “…”?", thân nói hậu quả.
- "tag" ở Khách hàng (`customers/SellerCustomerDetailClient.tsx`, `customers/SellerCustomersClient.tsx`, `customers/customerUtils.ts`, `app/api/seller/customers/**`; khoảng 25 chỗ) → "nhãn". Ví dụ: "Nhãn", "Ghi chú và nhãn", "Lọc theo nhãn", "Tất cả nhãn", "Chưa gắn nhãn nào.", "Nhãn không đúng định dạng.". Ghi "nhãn" vào báo cáo để phiên 5 chốt.
- Rà thêm trong các file của D: "huỷ/xoá/khoá", "Bạn có chắc", chữ tiếng Anh lộ ra UI.

## 5. Không làm

- Không đổi backend `promotion`, không thêm API.
- Không sửa luồng đăng ký suất Flash Sale. Luồng này đã đi và đạt.
- Trong `sellerServer.ts`, chỉ sửa phần Flash Sale. Các loader khác đang được swarm B và C dùng, nên giữ nguyên chữ ký hàm.
