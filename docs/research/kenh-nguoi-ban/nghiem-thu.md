# Phiên 3 – Kênh Người Bán: nghiệm thu bước 5

Nhánh: `feat/r2-kenh-nguoi-ban`. Bản đi trình duyệt là `2d68ea6d`, build `web/` chạy ở cổng 43310 và nối vào gateway của stack audit. Bản chạy gate cũng là `2d68ea6d`. Commit `61ef1981` sau đó chỉ sửa `tests/ui-flows`, gate không chạy bộ này.

Căn cứ: `de-xuat.md` (lỗi L*, cải tiến C*, tiêu chí nghiệm thu) và quyết định của chủ dự án ở mục 10 của file đó.

Cách kiểm:
- Đi luồng bằng Playwright trên Chrome thật, ở 390 px và 1440 px. Script nằm ở `.runs/kenh-nguoi-ban/steps/acc/`, ảnh ở `.runs/kenh-nguoi-ban/shots/acc-*.png` và `adm-*.png`.
- Đối chiếu số liệu với `order_db`, `product_db`, `shipping_db` và Mailpit.
- Shop Bạch Đằng: chỉ xem. Shop Sài Gòn: có đổi dữ liệu, và chỉ trên đơn hoặc sản phẩm do phiên 3 tạo (danh sách ở `.runs/kenh-nguoi-ban/created-ids.txt`).

## 1. Lỗi

| # | Trước | Sau (đo ngày 12/12) | Kết quả |
|---|---|---|---|
| L1 | Bạch Đằng: Tổng quan ghi 19 đơn mới, DB có 76; menu ghi 78 | Thẻ "Đơn mới cần xử lý" 76 = CONFIRMED trong DB. "Đang chuẩn bị" 2 = PREPARING. Lần đo sau, khi có thêm đơn: thẻ 83 + 2 = badge menu 85. Có unit test. | Đạt |
| L2 | Nút "Chuẩn bị hàng (n)" đổi cả trang chỉ bằng 1 click | Nút "Chuẩn bị 14 đơn" mở hộp "Chuẩn bị 14 đơn hàng?". Bấm "Hủy" thì không có request ghi nào; DB vẫn 14 CONFIRMED. Nút không hiện khi trang không có đơn chuẩn bị được. | Đạt |
| L3 | Form mới tự chọn ngành rác; 580 mục, không có ô tìm | Ô "Danh mục" để trống. Bấm Lưu khi chưa chọn: không gửi request, lỗi "Vui lòng chọn danh mục." hiện ngay dưới ô (có `aria-invalid`, focus về ô). Gõ "áo thun" rồi chọn: 2 click. | Đạt |
| L4 | SKU của khung cũ ghi "Khung giờ #id", "Sắp diễn ra", "Còn 2 suất" | Không còn tên "#id". Khung cũ ghi "Khung giờ đã kết thúc". Khung R2 đã kết thúc ghi "Đã kết thúc · Đã bán 1/3". | Đạt. Tên thật của khung cũ cần backend (L4b, đã chuyển phiên 6). |
| L5 | Ở 390 px, icon tìm kiếm đè huy hiệu khu vực, cả `/seller` lẫn `/admin` | 390 px: huy hiệu ẩn (còn chữ cho trình đọc màn hình), không còn đè. Bản main vẫn đè ở cả 7 trang `/admin` đã đo. | Đạt |
| L6 | Đơn đã hủy có mã vận đơn vẫn có nút in | Đơn `NM-20261212-499EE3C3` (đã hủy): 0 nút in. Đơn đang chuẩn bị có vận đơn: có nút "In vận đơn", mở được "Phiếu vận đơn". | Đạt |
| L8 | Badge Tin nhắn đếm số tin, bộ lọc đếm số hội thoại | Chưa sửa được: backend chỉ trả `total_unread` (số tin). Web đã sẵn sàng nhận `unread_conversations_count`. | Chưa đạt, cần backend (đã chuyển phiên 6) |
| L14 | Tạo mô tả AI bị lỗi nhưng bản nháp cũ vẫn bấm "Áp dụng" được | Lần 1 (tên hợp lệ) tạo được bản nháp. Lần 2 (tên có câu chèn lệnh) trả 400: bản nháp bị ẩn, 0 nút "Áp dụng vào mô tả". Có unit test. | Đạt. Câu lỗi còn chung chung ("Thông tin chưa hợp lệ…"). |
| L15 | Media 409 `SHOP_SUSPENDED` bị đổi thành 503 | BFF giữ 409, có câu riêng khi cửa hàng bị khóa. Có unit test. | Đạt ở unit test. Không đi trình duyệt vì phải khóa một shop thật trên stack. |
| L-20 (phiên 6 chuyển) | Tài chính ghi "10 đơn hoàn tất" trong khi báo cáo ghi 56 | Bạch Đằng: "78 đơn hoàn tất" = COMPLETED trong DB. Mẫu 100 đơn không đủ thì không hiện tổng phí tính trên mẫu. Có test tái hiện ca 10/56. | Đạt |

## 2. Cải tiến

| # | Tiêu chí | Đo được | Kết quả |
|---|---|---|---|
| C1 | Ở 390 px, việc cần làm nằm trong 844 px đầu; bấm số thì ra danh sách đã lọc | Khối việc cần làm ở y=172 (390 px), y=145 (1440 px). "Xem n đơn cần xử lý" dẫn tới `/seller/orders?status=CONFIRMED`. Hướng dẫn thiết lập thu thành 1 dòng. | Đạt |
| C2 | Ở 390 px, đơn đầu tiên nằm trong màn hình đầu; tab không cắt chữ; 1440 px bộ lọc mở sẵn | Thẻ đơn đầu ở y≈320; 0 tab bị cắt; 390 px bộ lọc đóng sẵn, 1440 px mở sẵn. | Đạt |
| C3 | Tổng các tab bằng tab Tất cả; đơn hủy chỉ ở tab Đã hủy | 76+2+1+78+0+664+54 = 875 = Tất cả. Tab Đã hủy chỉ có trạng thái "Đã hủy". | Đạt |
| C4 | Hủy đơn bằng lý do có sẵn mất 3 click; DB và email có lý do | 3 click. `cancel_reason` = "Hết hàng". Email người mua có "Lý do: Hết hàng." (đơn `NM-20261212-5AFFB64E`, do phiên 3 đặt). | Đạt |
| C5 | Chọn "Tồn thấp nhất" thì SKU tồn ít nhất lên đầu; lựa chọn giữ trên URL | Có 6 kiểu sắp xếp, giữ trên URL (`?sort=price_asc`). **Không có "Tồn thấp nhất"**: API `sort_by` không hỗ trợ. BFF chỉ cho qua giá trị trong allowlist. | Đạt một phần |
| C6 | Gõ mã đơn trong ⌘K rồi Enter ra đúng đơn đó | ⌘K hiện "Tìm đơn hàng …" và "Tìm sản phẩm …". Enter ra `/seller/orders?q=NM-20261212-ECD4FF3D`, "Hiển thị 1–1 / 1". | Đạt |
| C7 | Gõ "R2TEST" ra đúng 1 mã; tab Đã hết hạn không có mã đang chạy | Ra đúng `R2TEST20`. Có tab Tất cả, Đang chạy, Sắp chạy, Đã hết hạn, Đã tắt; giữ trên URL. | Đạt |
| C8 | Ở 390 px, sản phẩm đầu tiên nằm trong màn hình đầu | Ô chọn của sản phẩm đầu ở y=481. | Đạt |
| C9 | Chọn 3 → Ẩn → cả 3 ẩn trên site; có hộp xác nhận; admin không đổi | Hộp "Ẩn 3 sản phẩm?". Toast "Đã ẩn 3 sản phẩm.". DB `HIDDEN`, API công khai trả 404. Hiện lại cả 3: DB `APPROVED`, API trả 200. `/admin` (8 trang dùng `IndexTable`, 390 và 1440 px): h1, số tab, số dòng giống hệt bản main. | Đạt |
| C10 | Menu không còn "Thông báo & đánh giá"; mở thông báo trong ≤ 2 click | Menu "Đánh giá", h1 "Đánh giá". Chuông trên header dẫn tới `?tab=notifications` (1 click). Chuông chưa có badge. | Đạt |
| C11 | Ảnh mẫu thu sau liên kết "Dùng ảnh mẫu" | Lưới ảnh mẫu ẩn, nút "Dùng ảnh mẫu" mở ra; số click đăng sản phẩm không đổi. | Đạt |
| C12 | — | Không làm, theo quyết định của chủ dự án. | — |
| Menu (mục 5) | 14 mục xuống 12, không bỏ tính năng | 12 mục: Tổng quan, Đơn hàng (con: Trả hàng/Hoàn tiền), Sản phẩm, Khuyến mãi, Tài chính · Khách hàng, Tin nhắn, Đánh giá · Thiết kế website, Xem website, Báo cáo AI, Cài đặt. "Báo cáo AI" giữ nguyên chờ nhánh phiên 2. | Đạt |

## 3. Số click 5 việc hằng ngày

| Việc | Trước | Mục tiêu | Sau (đo) | Ghi chú |
|---|---|---|---|---|
| 1. Xử lý một đơn mới đến khi in vận đơn | 4 | 4 | **5** | Mở "Xem n đơn cần xử lý" → "Tạo vận đơn" → "Xác nhận tạo vận đơn" → tab "Đang chuẩn bị" → "In vận đơn". Số 4 trước đây có được là nhờ nút ở Tổng quan chuẩn bị cả trang mà không hỏi lại. Click thêm là do đơn rời khỏi tab "Đã xác nhận" sau khi tạo vận đơn. Đề xuất làm tiếp: toast "Đã tạo vận đơn" kèm nút "In vận đơn" (phải sửa API toast của shell). |
| 1b. Chuẩn bị hàng loạt các đơn trên trang | 1 | 2 | 2 | Thêm hộp xác nhận theo Q2. |
| 2. Đăng sản phẩm 2 tuỳ chọn × 2 giá trị | 16 | 16–17 | 16 | Ô danh mục có tìm: mở, gõ, chọn = 2 click (trước đây mở, cuộn, chọn). |
| 3. Sửa tồn 1 SKU | 4 | 4 | không đo lại | Không đổi luồng này. |
| 4. Tạo mã giảm giá | 6 | 6 | không đo lại | Không đổi form tạo mã; chỉ thêm tab và ô tìm ở danh sách. |
| 5. Xử lý yêu cầu trả hàng | 3 (+2) | 3 (+2) | không đo lại | Chỉ đổi nhãn "Yêu cầu gửi hàng về". |

## 4. Review và bảo mật

- `code-review`: 1 lỗi quan trọng, đã sửa. Ô tìm ở Đơn hàng, Sản phẩm và Mã giảm giá có thể mất ký tự khi gõ: `router.replace` đi vòng qua server, lần cập nhật URL cũ về muộn rồi ghi đè ô nhập. Cách sửa là đổi sang `history.replaceState`. Đã đi trình duyệt: gõ "NM-2026121" từng ký tự cách 180 ms, không mất ký tự nào. Đã sửa thêm 7 điểm nhỏ:
  - toast hiện trước khi tải lại;
  - `sales_channel` đọc theo URL;
  - `?status=OTHER` về "Tất cả";
  - banner trạng thái website hiện ở mọi trạng thái;
  - bỏ tiền tố `ORDER_STATUS_`;
  - `IndexTable` bắt buộc truyền `rows`;
  - helper khuyến mãi chuyển vào `features`.
- `ponytail-review`: xoá `findUnmappedOrderStatuses` (chỉ có test gọi); gộp biểu thức `checkedState` bị lặp trong `IndexTable`. Bản thứ 6 của hàm bỏ dấu tiếng Việt chưa gộp, vì 5 bản kia đã có từ trước.
- Đi trình duyệt tìm ra 2 lỗi, đã sửa:
  - badge "Đơn hàng" cộng cả yêu cầu trả hàng (80 so với 78);
  - nút "Chuẩn bị 0 đơn" bị khoá nhưng vẫn chiếm đầu trang ở 390 px.
- `security-review` phần đã sửa: không có lỗ hổng HIGH/MEDIUM.
  - BFF media trả câu cố định, không chuyển thông báo gốc của gateway;
  - `sort_by` qua allowlist;
  - không chỗ nào gửi `shop_id` từ client;
  - link ⌘K là đường dẫn cố định cộng `encodeURIComponent`;
  - không có `dangerouslySetInnerHTML`.
- Đối chiếu kiến trúc:
  - chỉ sửa `web/` (cộng `tests/ui-flows`, có phiên 6 đồng ý);
  - không đổi API, proto hay migration;
  - `AppShell` chỉ thêm prop tuỳ chọn (`headerActions`, `searchActions`);
  - `IndexTable` thêm chế độ chọn dòng, chế độ cũ giữ nguyên;
  - `SetupGuide` thêm `defaultCollapsed` (mặc định giữ hành vi cũ).

## 5. Gate

| Lệnh | Kết quả |
|---|---|
| `make lint` | exit 0 |
| `make test` | exit 0 |
| `npm run lint`, `format:check`, `check:data`, `build` | đạt |
| `npm run test:unit` | 1274/1274 |
| `make test-db`, `make e2e`, `make e2e-web` (snap-gate `knb5` trên `2d68ea6d`) | đang chờ khoá stack, xem mục 7 |

Lần chạy `test:unit` trước có 1 lỗi ở `features/assistant/assistant.test.mjs:954`: test đo thời gian, giới hạn < 500 ms, đo được 891 ms. Lúc đó load average của máy là 164–211, do nhiều phiên cùng chạy. Chạy riêng test này thì đạt (199 ms). Phiên 3 không sửa file này.

## 6. Chưa đạt và việc chuyển đi

- **L8:** badge Tin nhắn cần backend trả số hội thoại chưa đọc (phiên 6).
- **L4b:** tên thật của khung Flash Sale đã kết thúc cần API lấy khung giờ theo ID (phiên 6).
- **C5:** không có sắp xếp "Tồn thấp nhất", vì API không hỗ trợ.
- **Việc 1:** mất 5 click, mục tiêu là 4. Đề xuất làm tiếp: thêm nút hành động "In vận đơn" vào toast.
- **Chuông thông báo** chưa có badge.
- **L14:** câu lỗi còn chung chung. Assistant chưa kiểm từ cấm của quản trị: phiên 2 nhận F7, cần D11 của phiên 6 merge trước.
- **Dữ liệu e2e lẫn vào shop:** 11 khung Flash Sale "0 SKU" của e2e vẫn hiện trên dải khung giờ của shop Sài Gòn (L11, phiên 6).
- **Sự cố khi đo:** script đo việc 1 đã bấm "Chuẩn bị hàng" vào đơn `NM-20261212-2E06B9EF`. Đơn này do e2e-web trong gate của phiên 5 tạo. Phiên 5 xác nhận không cần trả về trạng thái cũ. Sau sự cố, phiên 3 chỉ thao tác trên đơn tự đặt.

## 7. Kết quả snap-gate

(điền sau khi chạy)
