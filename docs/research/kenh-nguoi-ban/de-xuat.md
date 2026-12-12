# Kênh Người Bán: đề xuất (bước 3, 12/12/2026)

**Căn cứ:**
- Hiện trạng: `hien-trang.md`.
- Shopify: `shopify-tan-mat.md` (xem tận mắt), `shopify-admin.md` và `shopify-luong.md` (agy, nguồn công khai).
- Shopee: `shopee.md` (agy, nguồn công khai) và `shopee-tan-mat.md`. Tài khoản Shopee chưa mở shop nên **chưa thấy tận mắt màn hình nào**. Vì vậy file này chỉ lấy *mẫu tương tác* của Shopee làm căn cứ, không dùng các con số cụ thể agy đưa ra.
- Nền tảng khác: `sapo.md`, `haravan.md`.
- Ảnh: `/Users/Apple/Document/nexusmart/.runs/kenh-nguoi-ban/shots/` (không commit).

**Kết luận ngắn:**
- Số click của 5 việc hằng ngày đã ngang Shopify và Shopee.
- Các luồng sau đi được đến cuối, và backend khớp ở từng bước (trạng thái, vận đơn, sổ cái, event, email): đơn COD đến hoàn tất, người bán huỷ đơn, tạo vận đơn, đăng sản phẩm → duyệt → lên website, mã giảm giá, flash sale (trừ suất ở cả Postgres và Redis).
- Trả hàng dừng ở bước hoàn tiền COD chờ quản trị đối soát. Tồn kho và phí trả hàng chưa ghi (Q4).
- Chưa đi: trả lời chat, rút tiền, đăng ký cửa hàng mới. Chưa kiểm việc hoàn suất voucher hoặc flash sale khi huỷ đơn, vì hai đơn đã huỷ không dùng mã nào.
- Việc cần làm là sửa các chỗ **số liệu sai và dễ thao tác nhầm** (L1–L4), cùng vài chỗ khó dùng ở 390 px.
- Vài thay đổi sẽ làm **tăng** số click, vì phải thêm bước xác nhận hoặc bắt chọn ngành hàng. Đổi lại, người bán ít thao tác nhầm hơn. Mục 2 ghi rõ những chỗ này.

## 1. Lỗi: làm trước mọi cải tiến (P0 của bước 3)

Cột "Mức" là mức nặng ghi ở `hien-trang.md`:
- **P1**: số liệu sai hoặc dễ thao tác sai.
- **P2**: hiển thị, khó hiểu.
- **P3**: rác log, người dùng không thấy.

Mọi lỗi dưới đây đứng trước mọi cải tiến ở mục 3.

| # | Mức | Lỗi | Cách sửa | Công sức | Rủi ro hồi quy | Tiêu chí nghiệm thu |
|---|---|---|---|---|---|---|
| L1 | P1 | Tổng quan đếm "Đơn mới" và "Đang chuẩn bị" trong 100 đơn gần nhất. Bạch Đằng hiện 19, thực tế 76; menu ghi 78. (`SellerOverviewClient.tsx:287-288`, `seller/page.tsx:110`) | Lấy số từ `status_counts`. `GET /api/v1/seller/orders?include_status_counts=true` đã trả sẵn, menu cũng dùng nguồn này (`a8-types.ts:721`). | S | Thấp. Các thẻ khác của Tổng quan vẫn dùng 100 đơn để vẽ danh sách. | Trên Bạch Đằng: thẻ "Đơn mới" bằng số đơn CONFIRMED trong `order_db`, "Đang chuẩn bị" bằng số đơn PREPARING, tổng hai thẻ bằng badge ở menu. Có unit test cho hàm đếm. |
| L2 | P1 | Ở trang Đơn hàng, nút chính "Chuẩn bị hàng (n)" chuyển **mọi** đơn Đã xác nhận trên trang sang Đang chuẩn bị chỉ bằng 1 click, không hỏi lại. Ở Tổng quan, nút cùng nhãn chỉ là liên kết. (`SellerOrdersClient.tsx:636-660`, `:781-821`) | Giữ thao tác này, nhưng: (a) đổi nhãn cho rõ phạm vi, ví dụ "Chuẩn bị hàng loạt (20 đơn trên trang)"; (b) thêm hộp xác nhận ghi số đơn. Nút ở Tổng quan đổi thành "Xem n đơn cần xử lý". Xem câu hỏi Q2. | S | Trung bình: e2e-web hoặc ui-flows có thể đang bấm nút này. Phải chạy lại cả hai bộ. | Không đơn nào đổi trạng thái khi chưa bấm xác nhận (Playwright: bấm nút rồi bấm Huỷ, kiểm DB không đổi). Số trong nhãn bằng số đơn thật sự đổi trạng thái. Thao tác hàng loạt thêm 1 click. |
| L3 | P1 | Form thêm sản phẩm tự chọn sẵn ngành hàng đầu tiên. Trên stack là ngành rác của e2e, hoa hồng 5%. Ô chọn liệt kê 580 mục và không có ô tìm. (`ProductFormView.tsx:206-210`, `:1883-1915`) | Sản phẩm mới để trống ngành hàng; bấm Đăng bán khi chưa chọn thì báo lỗi ngay dưới ô. Thay `Select` bằng ô chọn có tìm kiếm, dùng `components/ui/command.tsx` + `popover.tsx` sẵn có. Sản phẩm đang sửa thì giữ ngành hiện tại. Shopify (tận mắt) để "Chọn", không chọn sẵn. | S–M | Trung bình: seed hoặc test có thể dựa vào ngành mặc định. Phải chạy `make seed`, e2e-web và luồng đăng sản phẩm. | Form mới có ngành hàng trống. Đăng khi chưa chọn thì hiện lỗi tại ô và không gửi request. Gõ "áo thun" thì chọn được ngành đúng trong ≤ 3 click. Sửa sản phẩm cũ không làm đổi ngành. |
| L4 | P1 | Tab Flash Sale: SKU thuộc khung giờ không nằm trong 50 khung tải về thì hiện "Khung giờ #7abd4395" và mặc định "Sắp diễn ra", kể cả khi khung đã hết từ 02/12. (`SellerPromotionsClient.tsx:279-283`, `sellerServer.ts:411-417`) | Tải đủ các khung UPCOMING và ACTIVE (`GET /api/v1/seller/flash-sales?status=…`, đọc hết các trang; hai nhóm này ít). SKU nào không thuộc hai nhóm đó thì xếp "Đã kết thúc" và hiện "Khung giờ đã kết thúc". Muốn hiện **tên thật** của khung cũ thì cần API lấy khung giờ theo ID: việc của backend, chuyển phiên 6 (mục 8). | S (web) | Thấp. | Shop Sài Gòn: SKU của khung 02/12 hiện "Đã kết thúc", không còn "Sắp diễn ra" hay "#id". SKU của khung đã kết thúc ghi "Bán x/y", không ghi "Còn n suất". Tab khung giờ chỉ liệt kê các khung có SKU của shop, cộng các khung đang mở để đăng ký. |
| L5 | P2 | Ở 390 px, icon tìm kiếm đè lên huy hiệu "Người bán" trên header. Lỗi này có ở cả `/admin`. (`components/app/AppShell.tsx:190-235`) | Ẩn huy hiệu khi màn hình dưới `sm`, hoặc dời huy hiệu vào drawer. | S | Trung bình: `AppShell` dùng chung với admin. | Ở 390 px trên `/seller` và `/admin`: hộp bao của huy hiệu và nút tìm kiếm không giao nhau (đo bằng Playwright). Ảnh 1440 px không đổi. |
| L6 | P2 | Đơn đã huỷ có mã vận đơn vẫn hiện nút "In nhãn". (`SellerOrdersClient.tsx:1347`, `:1583`) | Chỉ hiện nút khi đơn ở PREPARING hoặc SHIPPING. | S | Thấp. | Đơn `NM-20261212-499EE3C3` (đã huỷ) không có nút In nhãn; đơn đang giao vẫn có. |
| L8 | P2 | Badge "Tin nhắn" ở menu đếm số **tin** (58–60), còn bộ lọc "Chưa đọc (16)" đếm số **hội thoại**. (`sellerNav.ts:136-140`, `sellerShellData.ts:97`) | Thống nhất một đơn vị là số hội thoại chưa đọc. Nếu API shell chưa trả số này thì lấy cùng nguồn với bộ lọc trong trang chat. | S (M nếu phải thêm trường backend) | Thấp. | Badge ở menu bằng số trong "Chưa đọc (n)" trên cùng một tài khoản. |
| L14 | P2 | (Phiên 2 báo, D4) Tạo mô tả AI bị lỗi 400 vì tên chứa từ bị chặn, nhưng bản nháp cũ vẫn bấm "Áp dụng" được. (`ProductFormView.tsx`) | Khi lỗi thì ẩn bản nháp cũ và hiện lý do. | S | Thấp. | Đặt tên có từ bị chặn, bấm tạo mô tả: không có nút "Áp dụng", có dòng lý do. |

Lỗi nằm ngoài phần phiên 3 (L7, L9–L13) được chuyển ở mục 8.

**Flash sale:** đã đi bổ sung, trừ suất đúng. Xem mục 2b.

## 2. Số click của 5 việc hằng ngày: trước và sau

Khởi điểm: người bán đang ở một trang bất kỳ trong Kênh Người Bán. Số "trước" đo bằng Playwright (`hien-trang.md` mục 3). Số "sau" là mục tiêu, sẽ đo lại ở bước 5.

| Việc | Trước | Sau (mục tiêu) | Thay đổi | Chỗ thật sự tốt hơn |
|---|---|---|---|---|
| 1. Xử lý một đơn mới đến khi in nhãn | 4 | 4 | 0 | Nút ở Tổng quan ghi đúng số đơn (L1). Danh sách ở 390 px thấy ngay đơn đầu tiên (C2). |
| 1b. Chuẩn bị hàng loạt các đơn trên trang | 1 | 2 | **+1** (hộp xác nhận) | Không còn đổi trạng thái hàng loạt khi lỡ tay (L2). |
| 2. Đăng sản phẩm 2 tuỳ chọn × 2 giá trị | 16 | 16–17 | 0 đến +1 (gõ để tìm ngành) | Không đăng sai ngành nữa. Tìm ngành bằng ô tìm thay vì cuộn 580 mục (L3). |
| 3. Sửa tồn 1 SKU | 4 | 4 | 0 | Đã ngang chuẩn, không đổi. |
| 4. Tạo mã giảm giá | 6 | 6 | 0 | Đã ngang chuẩn. Thêm ô tìm và lọc trạng thái để quản lý mã cũ (C7). |
| 5. Xử lý yêu cầu trả hàng | 3 (+2 khi hàng về) | 3 (+2) | 0 | Đã ngang chuẩn, không đổi. |

Cách đếm việc 2: 1 click mở form từ menu, cộng 15 click trong form; 7 trong 15 click đó chỉ để đặt con trỏ vào ô.

Để đối chiếu (nguồn công khai, phần lớn là số ước lượng của agy):
- Shopify: xử lý đơn 4–6 click, tạo mã giảm giá 6–10, tạo sản phẩm 7–9 bước.
- Shopee: xử lý đơn 4–5 click, tạo mã giảm giá 6–8.

## 2b. Flash sale: đi bổ sung (21:54–22:05)

Luồng: quản trị mở khung giờ → shop Sài Gòn đăng ký 1 SKU (149.000, 3 suất, 1 suất/khách) → quản trị duyệt → người mua mua bằng VietQR → mua lần hai → quản trị kết thúc sớm. Chi tiết ở `hien-trang.md` mục 2.

- **Trừ suất đúng:** Postgres `remaining_slots` 3 → 2. Redis 3 → 2. Bộ đếm theo khách = 1. Dòng hàng mang giá 149.000 và `flash_sale_item_id`. Sổ cái cân.
- **Giới hạn mỗi khách đúng:** lần mua thứ hai bị chặn ở trang thanh toán, có câu giải thích và lựa chọn mua giá thường.
- **Kết thúc sớm đúng:** key Redis bị xoá, suất còn lại được giải phóng.
- **Đơn Flash Sale chỉ trả trực tuyến:** COD bị khoá và có ghi lý do. Điều này khớp đặc tả (hạn thanh toán 5 phút).
- **Lỗi:** chỉ có L4 (trạng thái và tên khung giờ trên trang của người bán). Sau khi khung kết thúc, dòng SKU vẫn ghi "Còn 2 suất · Đã duyệt". Cách sửa L4 ở mục 1 phải xử lý cả trường hợp này: khung đã kết thúc thì hiện "Đã kết thúc · Bán 1/3".
- **Phát hiện thêm, chuyển cho phiên 4:** trang sản phẩm vẫn hiện giá Flash Sale và "Còn 2/3 suất" cho người mua đã dùng hết lượt. Người mua chỉ biết khi tới trang thanh toán.
- **Ghi lại một sự cố:** script đặt nhầm một đơn giá thường trước giờ mở khung. Đơn đó đã được người bán huỷ.

## 3. Cải tiến

Ưu tiên:
- **P1**: làm trong vòng này, ngay sau phần lỗi.
- **P2**: làm nếu còn thời gian, hoặc chờ chủ dự án duyệt.

Cột Shopify ghi "tận mắt" khi đã xem trong store dùng thử, ghi "công khai" khi lấy từ báo cáo agy. Mọi điểm về Shopee đều lấy từ nguồn công khai.

| # | Ưu tiên | Hạng mục | Shopify | Shopee / nền tảng khác | NexusMart hiện tại | Đề xuất | Công sức | Rủi ro hồi quy | Tiêu chí nghiệm thu |
|---|---|---|---|---|---|---|---|---|---|
| C1 | P1 | Việc cần làm ở đầu Tổng quan | Home có khối việc cần xử lý về đơn, không cho ẩn (công khai). Store trống chỉ hiện thẻ thiết lập (tận mắt). | Shopee: "Danh sách cần làm" ở đầu trang, mỗi số đếm bấm vào là ra danh sách đã lọc. Sapo: các ô đếm đơn chờ xử lý cũng bấm xuyên được. | Hướng dẫn thiết lập (`SellerOverviewClient.tsx:535`) và thẻ website (`:542`) đứng trước "Hôm nay cần làm gì?" (`:585`). Ở 390 px, khối việc cần làm nằm ngoài màn hình đầu (`shots/fold_seller-390.png`). | Shop đã có đơn: đưa "Hôm nay cần làm gì?" lên ngay dưới tiêu đề, thu Hướng dẫn thiết lập thành một dòng "Còn 1 bước". Mỗi số đếm dẫn tới danh sách đã lọc. Số lấy từ `status_counts` (cùng chỗ sửa với L1). | S | Thấp | Ở 390 px, khối việc cần làm nằm trong 844 px đầu. Bấm số "Đơn mới" ra `/seller/orders` đã lọc đúng trạng thái và số đơn khớp. |
| C2 | P1 | Bộ lọc Đơn hàng ở 390 px | Màn hẹp chuyển bảng thành thẻ, bộ lọc nằm sau nút (công khai). | — | Bộ lọc mở sẵn trên mọi khổ (`filtersOpen = useState(true)`, `SellerOrdersClient.tsx:189`). Ở 390 px, 4 ô lọc đẩy danh sách xuống dưới màn hình đầu. Thanh tab bị cắt chữ ("Đang chuẩ…"). | Ở màn hẹp, mặc định đóng bộ lọc, nút "Bộ lọc" hiện số lọc đang bật. Thanh tab cuộn ngang, không cắt chữ. | S | Thấp | Ở 390 px, thẻ đơn đầu tiên nằm trong màn hình đầu. Không tab nào bị cắt chữ. Ở 1440 px bộ lọc vẫn mở sẵn như cũ. |
| C3 | P1 | Tách tab "Chờ thanh toán / Hủy / Trả" | Tab chế độ xem: Tất cả, Chưa giao, Chưa thanh toán, Đang mở, Lưu trữ (công khai). | Shopee tách riêng "Đơn hủy" và "Trả hàng/Hoàn tiền". Haravan có "Đơn hàng chưa hoàn tất". | Một tab gộp 3 nhóm khác nhau (`SellerOrdersClient.tsx:778`). | Tách thành 3 tab: "Chờ thanh toán", "Đã hủy", "Trả hàng" (tab cuối dẫn sang `/seller/returns` hoặc lọc theo trạng thái trả hàng). Số trên tab lấy từ `status_counts`. | S | Thấp: e2e-web có thể kiểm tên tab. | Tổng số trên các tab bằng số ở tab Tất cả. Đơn huỷ chỉ nằm ở tab "Đã hủy". |
| C4 | P1 | Lý do huỷ đơn chọn từ danh sách | Hộp huỷ đơn có danh sách lý do (công khai, chưa thấy tận mắt vì store trống). | Shopee: chọn lý do khi huỷ. | Chỉ có ô nhập tự do (`SellerOrderDetailClient.tsx:499-512`). | Thêm 4–5 lý do hay gặp ("Hết hàng", "Khách yêu cầu huỷ", "Không liên lạc được khách", "Sai giá", "Khác") và ô ghi thêm. Vẫn gửi `reason` dạng chuỗi như cũ, **không đổi API**. Câu chữ của danh sách do phiên 5 chốt. | S | Thấp | Huỷ đơn bằng 1 lý do có sẵn mất 3 click (như cũ). `order_db` lưu đúng chuỗi lý do. Email gửi người mua có lý do. |
| C5 | P1 | Sắp xếp danh sách sản phẩm | Có icon sắp xếp ở đầu danh sách (tận mắt). | Shopee: tab Đang hoạt động, Hết hàng, Chờ duyệt, Vi phạm. | Có tìm (`SellerProductsClient.tsx:1119`) và lọc danh mục (`:1136`), không có sắp xếp. API đã có `sort_by` (`docs/contracts.md:278`). | Thêm ô sắp xếp: mới nhất, tồn thấp nhất, giá. Chỉ truyền `sort_by` có sẵn, không đổi backend. | S | Thấp | Chọn "Tồn thấp nhất" thì dòng đầu là SKU có tồn nhỏ nhất (đối chiếu `product_db`). Lựa chọn giữ trên URL. |
| C6 | P1 | ⌘K tìm được mã đơn và sản phẩm (bản rẻ) | Ô tìm ⌘K ở đỉnh sidebar, tìm cả đơn, sản phẩm, khách (tận mắt thấy ô; phạm vi tìm theo nguồn công khai). | Sapo cho phím tắt và tìm nhanh. | ⌘K chỉ lọc tên mục menu (`sellerNav.ts:160`). Gõ `NM-20261212-ECD4FF3D` ra "Không tìm thấy". | Khi gõ chữ không trùng mục menu nào, ⌘K hiện thêm 2 dòng "Tìm đơn hàng: …" và "Tìm sản phẩm: …", dẫn tới `/seller/orders?q=…` và `/seller/products?q=…`. Hai trang này đọc `q` từ URL và đưa vào `keyword` (API đã có). | S | Thấp | Gõ mã đơn trong ⌘K rồi Enter: ra trang Đơn hàng chỉ còn đúng đơn đó, mất 1 phím tắt và 1 Enter. |
| C7 | P1 | Tìm và lọc mã giảm giá | Trang Giảm giá có tìm, lọc và sắp xếp như các danh sách khác (công khai). | Shopee: tab trạng thái mã (sắp diễn ra, đang diễn ra, đã kết thúc). | Không có ô tìm, không lọc theo trạng thái. Bạch Đằng có 66 mã, phần lớn là rác của e2e. | Thêm ô tìm theo mã và tab trạng thái: Đang chạy, Sắp chạy, Đã hết hạn, Đã tắt. API đã nhận `status` (`docs/contracts.md:340`); ô tìm lọc ngay trên trình duyệt vì API trả cả danh sách. | S | Thấp | Gõ "R2TEST" ra đúng 1 mã. Tab "Đã hết hạn" không chứa mã đang chạy. |
| C8 | P1 | Thẻ số liệu ở trang Sản phẩm (390 px) | Màn hẹp ưu tiên danh sách (công khai). | — | `MetricStrip` (`SellerProductsClient.tsx:1013`) chiếm gần hết màn hình đầu ở 390 px (`shots/fold_seller_products-390.png`). | Ở màn hẹp, thu `MetricStrip` thành một hàng cuộn ngang hoặc đặt dưới danh sách. Chỉ đổi cách trình bày, không đổi component dùng chung. | S | Thấp | Ở 390 px, sản phẩm đầu tiên nằm trong màn hình đầu. |
| C9 | P2 | Chọn nhiều sản phẩm và thao tác hàng loạt | Chọn nhiều, thanh hàng loạt có tối đa 2 nút chính (công khai). | Shopee và Haravan cho sửa hàng loạt. | `IndexTable` chưa hỗ trợ chọn nhiều. Riêng trang Đơn hàng tự làm phần chọn. | Thêm cột chọn và 2 thao tác: Ẩn và Hiện. Chưa làm xoá hàng loạt. Nên đưa phần chọn vào `IndexTable` để Đơn hàng dùng lại. | M | Trung bình: sửa component dùng chung với admin. | Chọn 3 sản phẩm → Ẩn → cả 3 thành ẩn trên site. Có hộp xác nhận ghi số lượng. Ở 390 px có ô chọn trên từng thẻ. Các trang danh sách của `/admin` dùng `IndexTable` vẫn hiển thị và hoạt động như cũ ở 390 và 1440 px. |
| C10 | P2 | Tách trang "Thông báo & đánh giá" | Thông báo nằm ở chuông, đánh giá là phần của sản phẩm (tận mắt thấy chuông ở đáy sidebar). | Shopee: "Đánh giá shop" nằm trong nhóm Chăm sóc khách hàng. | Một trang có 2 tab: `reviews` và `notifications` (`SellerInteractionClient.tsx:371`, `:377`). | Đổi tên mục menu thành "Đánh giá". Thông báo chuyển vào chuông trên header. Chỉ làm nếu chủ dự án đồng ý ở Q1. | M | Trung bình: dời chỗ một tính năng đang có. | Menu không còn tên "Thông báo & đánh giá". Thông báo mở được trong ≤ 2 click từ mọi trang. |
| C11 | P2 | Ô ảnh mẫu trong form sản phẩm | Không có thư viện ảnh mẫu. Form để ô tải ảnh ở đầu (tận mắt). | Shopee yêu cầu ảnh thật, nền sạch. | Lưới "Chọn ảnh mẫu minh họa" hiện ngay trong form (`ProductFormView.tsx:1085-1160`). | Tuỳ Q3: giữ nguyên, thu lại sau liên kết "Dùng ảnh mẫu", hoặc bỏ. | S | Thấp | Theo phương án được chọn. |
| C12 | P2 | Trường phụ ẩn sau nút "+" trong form sản phẩm | "+ Giá so sánh", "+ Mã SKU", "+ Mã vạch"… (tận mắt) | — | Mọi trường hiện cùng lúc. | Chỉ làm sau khi xong L3 và có số đo cho thấy form dài gây khó. Hiện chưa có số đo này, nên **để P2**. | M | Trung bình | — |

## 4. Trang danh sách: còn thiếu tìm, lọc, sắp xếp hay trạng thái trống

✓ là đã có, ✗ là chưa có.

| Trang | Tìm | Lọc | Sắp xếp | Trạng thái trống | Chọn nhiều | Ghi chú |
|---|---|---|---|---|---|---|
| Đơn hàng | ✓ `:1163` | ✓ tab + 4 bộ lọc | ✗ | ✓ `:845` | ✓ | API không có `sort_by`. Bộ lọc "Hạn giao trước" thay được phần lớn nhu cầu sắp xếp, nên không đề xuất. |
| Trả hàng/Hoàn tiền | ✓ `SellerReturnsClient.tsx:615` | ✓ trạng thái | ✗ | ✓ `:582` | — | Không đề xuất: ít yêu cầu cùng lúc. |
| Sản phẩm | ✓ `:1119` | ✓ danh mục, tồn thấp | **✗** | ✓ `:999`, `:1173` | **✗** | C5, C9. |
| Bộ sưu tập | ✓ `SellerCollectionsClient.tsx:268` | — | ✗ | ✓ `:366`, `:381` | — | Không đề xuất: shop nhỏ có ít bộ sưu tập. |
| Khuyến mãi: mã giảm giá | **✗** | **✗** | ✗ | ✓ `SellerPromotionsClient.tsx:754` | — | C7. |
| Khuyến mãi: chương trình giảm giá | ✗ | ✗ | ✗ | ✓ `PromotionsDiscountProgramsTab.tsx:476` | — | Mỗi shop ít chương trình; xét sau C7. |
| Khuyến mãi: Flash Sale | — | ✓ khung giờ + trạng thái duyệt | — | ✓ `:1078` | — | L4. |
| Khách hàng | ✓ | ✓ nhãn, chi tiêu, số đơn | ✓ | ✓ | — | Đủ. |
| Tin nhắn | ✓ `SellerChatClient.tsx:1553` | ✓ Chưa đọc | — | ✓ `:1519` | — | L7, L8. |
| Đánh giá | ✓ `SellerInteractionClient.tsx:401` | ✗ theo số sao | ✗ | ✓ `:419` | — | Lọc theo số sao: P2, gộp vào C10. |
| Tài chính | — | tab Sổ cái / Ngân hàng | ✗ | ✓ `SellerFinanceClient.tsx:544`, `:721`, `:909`, `:1058` | — | Không đề xuất trong vòng này. |

## 5. Đề xuất menu

| Hiện tại (14 mục, 3 nhóm) | Shopify (tận mắt) | Shopee (công khai) | Đề xuất |
|---|---|---|---|
| **Vận hành:** Tổng quan, Đơn hàng, Trả hàng/Hoàn tiền, Sản phẩm (Thêm sản phẩm mới, Bộ sưu tập), Khuyến mãi | Trang chủ, Đơn hàng (Bản nháp), Sản phẩm (Bộ sưu tập, Hàng tồn kho…), Giảm giá | Quản lý đơn hàng (gồm cả Đơn hủy và Trả hàng/Hoàn tiền), Quản lý sản phẩm, Kênh Marketing | Tổng quan · **Đơn hàng** (con: Trả hàng/Hoàn tiền) · Sản phẩm (con: Thêm sản phẩm, Bộ sưu tập) · Khuyến mãi |
| **Khách hàng:** Danh sách khách hàng, Tin nhắn, Thông báo & đánh giá | Khách hàng; tin nhắn nằm ở app Inbox riêng | Chăm sóc khách hàng (Chat, Đánh giá) | **Khách hàng** · Tin nhắn · **Đánh giá** (C10, tuỳ Q1) |
| **Cửa hàng:** Thiết kế website (+ con), Xem website, Tài chính, Báo cáo AI, Hồ sơ cửa hàng | Kênh bán hàng › Cửa hàng trực tuyến; Phân tích; Cài đặt ở đáy sidebar | Tài chính, Dữ liệu, Thiết lập Shop | Website (Thiết kế, Xem website) · **Tài chính** (lên nhóm Vận hành) · **Trợ lý AI** (phiên 2 thêm, thay "Báo cáo AI" theo D8) · **Cài đặt** (đổi tên từ "Hồ sơ cửa hàng", tuỳ Q1) |

Kết quả: 14 mục xuống còn 12. **Không bỏ tính năng nào.** "Trả hàng/Hoàn tiền" thành mục con của Đơn hàng, URL giữ nguyên, badge vẫn hiện ở mục cha. Mọi thay đổi tên và vị trí chờ chủ dự án chọn ở Q1.

Phiên 2 sẽ thêm mục "Trợ lý AI" vào `features/seller/shell/sellerNav.ts`. Phiên 3 sửa menu sau khi nhánh phiên 2 đã merge, hoặc gộp tay khi merge.

## 6. Những chỗ ở 390 px

Mọi luồng đều **đi được đến cuối** ở 390 px: tạo vận đơn từ thẻ đơn, huỷ đơn, đăng sản phẩm, tạo mã giảm giá. Không có chỗ nào chặn hẳn. Những chỗ sau khó dùng đến mức phải cuộn hoặc dễ bấm nhầm:

| Trang | Vấn đề | Ảnh | Sửa ở |
|---|---|---|---|
| Mọi trang `/seller` và `/admin` | Icon tìm kiếm đè lên huy hiệu "Người bán" | `shots/baseline/*-390.png` | L5 |
| Tổng quan | Việc cần làm nằm ngoài màn hình đầu; trang dài 5.400 px | `shots/fold_seller-390.png`, `m1.png` | C1 |
| Đơn hàng | Bộ lọc mở sẵn đẩy danh sách xuống; tab bị cắt chữ | `shots/fold_seller_orders-390.png`, `m2.png` | C2, C3 |
| Sản phẩm | 3 thẻ số liệu chiếm gần hết màn hình đầu | `shots/fold_seller_products-390.png`, `m3.png` | C8 |
| Thêm sản phẩm | Ô chọn ngành hàng mở danh sách 580 mục trong khung nhỏ, phải cuộn rất lâu | `shots/fold_seller_products_new-390.png`, `shots/sg-product-new-filled-1440.png` | L3 |

**Đính chính (sau khi chủ dự án duyệt):** Kênh Người Bán **đã có** thanh tab ở đáy màn hình điện thoại (`features/seller/shell/SellerMobileNav.tsx`: Tổng quan, Đơn hàng, Sản phẩm, Tin nhắn, Thêm). Câu Q5 là thừa và không có việc gì phải làm. Mục "Thêm" lấy theo `navGroups`, nên sẽ tự đổi theo menu mới.

## 7. Không làm, và lý do

- **Phạt điểm hoặc hạn giao cứng kiểu Shopee:** Shopee là sàn, cần ép tốc độ giữa các shop. Website độc lập của người bán nhỏ thì không cần.
- **Phím tắt một phím hoặc chuỗi phím kiểu Shopify (`G` rồi `O`, `S`, `F`):** dễ xung đột với bộ gõ Telex/VNI. Chỉ giữ ⌘K.
- **Lưu chế độ xem tuỳ chỉnh (saved views):** công sức L. Với shop nhỏ, các tab trạng thái cố định là đủ.
- **⌘K tìm toàn bộ dữ liệu, gộp kết quả theo nhóm:** công sức L, cần API tìm chung. Vòng này làm bản rẻ C6.
- **In nhãn hàng loạt thành một PDF, đếm ngược hạn phản hồi trả hàng:** chưa đo được nhu cầu trên dữ liệu thật. Đây là tính năng mới cỡ M–L, cần duyệt riêng.
- **Rút tiền tự động, nhiều tầng phí, Sổ quỹ, POS, đa sàn (Sapo, Haravan):** ngoài phạm vi đặc tả và quá nặng với người bán nhỏ.
- **Code và icon của Polaris:** vướng giấy phép. Chỉ học mẫu tương tác.
- **Dùng `Shopify/product-taxonomy` (MIT) để thay cây ngành hàng:** bản tiếng Việt còn lỗi chính tả, `return_reasons` vẫn là tiếng Anh, và cây ngành hàng gắn với hoa hồng do quản trị đặt. Không làm trong vòng này.
- **Hợp đồng UI:** không cần nới. `SaveBar`, `EmptyState`, `IndexTable` và `command.tsx` đã có sẵn.

## 8. Đề xuất cho phần dùng chung

| # | Gửi phiên | File / khu | Đề xuất | Lý do |
|---|---|---|---|---|
| L7 | 6 | `proto/nexusmart/chat/v1`, `services/chat` | Trả `buyer_name` (hoặc tên hiển thị đã che) trong danh sách hội thoại của người bán. Web thôi ghép "Khách hàng #id" (`chatTypes.ts:243-245`, phiên 3 sửa sau khi có trường). | Người bán không biết đang chat với ai, trong khi đơn hàng hiện tên thật. |
| L9 | 4 | Luồng "Mua ngay" trên website cửa hàng | "Mua ngay" chỉ thanh toán món vừa chọn, không cộng dồn món "Mua ngay" lần trước còn trong giỏ. | Đơn `NM-20261212-ECD4FF3D` ra ×4 thay vì ×2. |
| F1 | 4 | Trang sản phẩm khi đang có Flash Sale | Người mua đã dùng hết lượt Flash Sale thì trang sản phẩm hiện giá thường, hoặc ghi rõ "Bạn đã dùng hết lượt". | Hiện tại vẫn hiện giá Flash Sale và "Còn 2/3 suất"; người mua chỉ biết ở trang thanh toán. |
| L10 | 5 hoặc 6 | `services/notification` (mẫu thư) | Mỗi đơn chỉ gửi một email xác nhận. | Đơn COD: người mua nhận 2 email trong 1 giây. Đơn VietQR: 3 email ("Đã đặt", "Đã thanh toán", "Xác nhận đơn hàng"). |
| L11 | 6 | `tools/seed`, cách e2e dọn dữ liệu | Không để dữ liệu e2e lẫn vào shop mẫu (ngành rác, đơn huỷ, sản phẩm "W3B…", flash sale). Seed một khung flash sale theo giờ hiện tại để trình diễn. | Số liệu Tổng quan không dùng trình diễn được. Không có khung flash sale nào để demo. |
| L12 | 6 | 3 test chập chờn (`hien-trang.md` L12) | Ổn định lại hoặc tăng thời gian chờ. | Gate không xanh ngay lần đầu. |
| L13 | 6 | Trang chi tiết đơn (BFF) gọi `GetReturnRequest` | Không gọi khi đơn chưa có yêu cầu trả hàng, hoặc hạ mức log NotFound. | Rác log WARN. |
| L4b | 6 | `services/promotion`, gateway | Cho người bán lấy khung giờ theo danh sách ID (chỉ các khung có SKU của shop). | Để hiện tên thật của khung đã kết thúc. Chỉ làm nếu chủ dự án muốn. |
| Q4 | 6 (chủ dự án quyết) | `services/order/internal/service/returns.go` | Trả hàng COD: cộng tồn kho ngay khi người bán bấm "Xác nhận đã nhận đúng hàng", không chờ quản trị đối soát hoàn tiền. | Hiện tồn và phí trả hàng chỉ ghi sau khi hoàn tiền xong, nên người bán thấy hàng về rồi mà tồn chưa tăng. |
| R1 | 6 | `tests/ui-flows/routes/seller.txt` | Đổi sang ID đang có trong DB (danh sách ở `.runs/kenh-nguoi-ban/routes.txt`). | Đang trỏ tới đơn và sản phẩm đã mất. |
| R2 | 6 | Ma trận luồng | Thêm luồng đăng ký cửa hàng → quản trị duyệt → onboarding. | Phiên 3 chưa đi được vì cần OTP và quản trị. |
| T1 | 5 | `glossary.md` | Chốt danh sách lý do huỷ đơn (C4) và tên mục menu mới (mục 5). | Chữ mới trên UI. |
| P2a | 2 | — | Phiên 3 nhận D4 (L14) và D5. Với D5: khi phiên 2 có ô giờ làm việc ở `/seller/assistant` thì phiên 3 đổi tiêu đề "Trả lời tự động khi ngoại tuyến" trong `SellerProfileClient.tsx` cho đúng hành vi. Phiên 3 không sửa `/seller/ai-reports/**` (D8). | Phối hợp theo tin nhắn của phiên 2. |
| P2b | 3 (phiên 2 làm phần backend nếu cần) | `app/(seller)/seller/engagement/SellerInteractionClient.tsx` | Phiên 3 chỉ hiện nút "Tóm tắt AI" khi sản phẩm đã có đánh giá và đổi thành nút phụ (P2, gộp vào C10). Nếu cần backend báo "chưa có đánh giá" thì phiên 2 làm. | Nút nằm trong file phiên 3 sở hữu; phiên 2 đã xác nhận. |

## 9. Câu hỏi cho chủ dự án

1. **Q1, menu:**
   - Có cho Trả hàng/Hoàn tiền thành mục con của Đơn hàng không?
   - Đổi "Danh sách khách hàng" thành "Khách hàng", "Thông báo & đánh giá" thành "Đánh giá" (thông báo chuyển vào chuông), "Hồ sơ cửa hàng" thành "Cài đặt", và đưa Tài chính lên nhóm Vận hành?
   - Không bỏ tính năng nào.
2. **Q2, nút "Chuẩn bị hàng (n)" ở trang Đơn hàng:** giữ thao tác cho cả trang nhưng thêm hộp xác nhận (đề xuất), hay chỉ cho làm trên các đơn đã tích chọn?
3. **Q3, thư viện ảnh mẫu trong form sản phẩm:** giữ nguyên, thu lại sau liên kết "Dùng ảnh mẫu", hay bỏ? Shopify và Shopee không có tính năng này, và người mua có thể thấy ảnh không đúng hàng.
4. **Q4, trả hàng COD:** có cộng tồn ngay khi người bán xác nhận đã nhận hàng trả về không? Đây là backend `order`, sẽ chuyển phiên 6.
5. **Q5 (đính chính: thanh tab đã có sẵn, xem mục 6), thanh tab ở đáy màn hình điện thoại:** có muốn thử không? Thay đổi này đụng `AppShell` dùng chung với admin, và chưa thấy tận mắt cách Shopify làm trên điện thoại.
6. **Q6, Shopee:** nếu có tài khoản đã mở shop thì cho phiên này xem để kiểm chéo. Nếu không, giữ căn cứ từ nguồn công khai.

## 10. Quyết định của chủ dự án (12/12)

"Duyệt hết, Q2 thêm hộp xác nhận, làm bước 5."
- **Q1:** sắp lại menu như mục 5.
- **Q2:** giữ thao tác cho cả trang, thêm hộp xác nhận.
- **Q3:** chủ dự án không chọn phương án nào, nên phiên 3 chọn cách giữ tính năng: thu thư viện ảnh mẫu lại sau liên kết "Dùng ảnh mẫu".
- **Q4:** chuyển phiên 6.
- **Q5:** thừa, xem mục 6.
- **Q6:** tiếp tục dùng nguồn công khai.
- **D8:** đã xác nhận.
- **Không làm C12:** chính đề xuất đã ghi là chỉ làm khi có số đo.
- **Gộp thêm vào vòng này:** theo tin nhắn của phiên 5, phiên 3 nhận lỗi `app/api/seller/media/route.ts:135` (L15: 409 `SHOP_SUSPENDED` bị đổi thành 503) và các chỗ chữ của phiên 3 trong `docs/research/cau-chu/kiem-ke-chu.md` §B.2 và §C.3 (nhánh `feat/r2-cau-chu`). Lý do: COMMON giao cho mỗi phiên sửa chữ trong file mình sở hữu.
