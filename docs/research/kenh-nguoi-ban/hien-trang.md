# Kênh Người Bán: hiện trạng (bước 1, 12/12/2026)

- **Stack audit:** `http://nexusmart.localhost:43000`, chạy commit `7d005f2c` (bản chụp `gate-g-r4`, đã nằm trong `main`). Gate của bản này: `up=0`, `e2eweb=0`; `testdb` và `e2e` lỗi ở lần chạy đầu nhưng chạy lại thì xanh (xem L12).
- **Cách đi:**
  - Chụp tự động 18 route ở 390 và 1440 px bằng `.agents/tools/ui-shots.mjs`: kiểm mã HTTP, lỗi console, tràn ngang, số `h1`.
  - Đi tay từng luồng bằng Playwright, script ở `.runs/kenh-nguoi-ban/pw.mjs` và `steps/`. Playwright MCP đang bị phiên khác giữ profile, nên tôi chạy Chromium riêng.
  - Ở mỗi bước, đối chiếu backend bằng `psql` (DB của `order`, `payment`, `shipping`, `product`, `promotion`), Mailpit, và NATS `/jsz`.
- **Tài khoản:**
  - `seller@nexusmart.local` (Xưởng Dệt Bạch Đằng): chỉ xem, vì phiên 1 và 2 cũng dùng shop này.
  - `seller-saigon@nexusmart.local` (Kho Basic Sài Gòn): dùng cho các luồng làm đổi dữ liệu.
  - Người mua: `buyer@`. Quản trị: `admin@`.
- **Dữ liệu tạo trên stack audit**, đều ở shop Sài Gòn, danh sách ở `.runs/kenh-nguoi-ban/created-ids.txt`:
  - 3 đơn COD: `NM-20261212-ECD4FF3D` (hoàn tất), `NM-20261212-D74C825A` (trả hàng, đang hoàn tiền), `NM-20261212-499EE3C3` (người bán huỷ).
  - Sản phẩm "Áo thun R2 kiểm thử luồng đăng bán" (đã duyệt).
  - Mã giảm giá `R2TEST20`.
  - Khung flash sale "R2 kiểm thử Flash Sale 22h" (đã kết thúc sớm), suất của SKU `NM-7340-DEN-M`, đơn Flash Sale `NM-20261212-B8C18167` (VietQR, CONFIRMED), và đơn đặt nhầm `NM-20261212-81ED6A62` (đã huỷ).
- **Ảnh:**
  - `.runs/kenh-nguoi-ban/shots/baseline/` (ảnh toàn trang).
  - `shots/fold_*-390.png` (màn hình đầu tiên ở 390 px); ảnh ghép `shots/m1.png`, `m2.png`, `m3.png`.
  - `shots/sg-*` (từng bước trong luồng).
  - Thư mục `.runs/` không commit. Đường dẫn tuyệt đối: `/Users/Apple/Document/nexusmart/.runs/kenh-nguoi-ban/`.

## 1. Kết quả quét tự động (18 route × 2 khổ)

Tất cả 36 lượt đều đạt: HTTP 200, 0 lỗi console hoặc lỗi trang, không tràn ngang, mỗi trang đúng một `h1` (`shots/baseline/report.txt`). Các route đã quét:

`/seller`, `/seller/orders`, `/seller/orders/[id]`, `/seller/products`, `/seller/products/new`, `/seller/products/[id]`, `/seller/products/collections`, `/new`, `/[id]`, `/seller/returns`, `/seller/promotions`, `/seller/chat`, `/seller/customers`, `/seller/customers/[id]`, `/seller/engagement`, `/seller/finance`, `/seller/ai-reports`, `/seller/profile`.

`tests/ui-flows/routes/seller.txt` đang trỏ tới một đơn và một sản phẩm không còn trong DB. Danh sách route ở trên dùng ID thật, lưu tại `.runs/kenh-nguoi-ban/routes.txt`. Việc cập nhật file này thuộc phiên 6.

## 2. Các luồng đã đi và kết quả đối chiếu backend

| Luồng | Thao tác trên UI | Backend sau từng bước | Kết quả |
|---|---|---|---|
| Đơn COD từ đặt đến hoàn tất | Người mua đặt đơn ở `sai-gon`, áp mã SAIGON25. Người bán bấm "Chuẩn bị hàng" rồi "Tạo vận đơn" ở trang chi tiết (1440 px). Webhook vận chuyển ký HMAC gửi `delivering` rồi `delivered`. Người mua bấm "Đã nhận hàng". | `order`: CONFIRMED → PREPARING → SHIPPING → DELIVERED → COMPLETED. Outbox `order.created/confirmed/preparing` đã phát, 0 bản ghi tồn. `promotion`: `used_count` 1 → 2. `product`: tồn M 24 → 20. `shipping`: vận đơn FORWARD `created` → `delivered`. `payment`: COD `succeeded`; sổ cái `payment_cod` và `escrow_settle` cân: nợ 954.500 = 883.200 (người bán) + 47.800 (hoa hồng) + 23.500 (hãng vận chuyển). Mailpit: email đúng người nhận ở mỗi bước. | Đạt |
| Tạo vận đơn ngay từ danh sách (390 px) | Thẻ đơn → "Tạo vận đơn" (mở ô chọn hãng ngay trong thẻ) → "Xác nhận tạo vận đơn" | CONFIRMED → PREPARING, có mã vận đơn MOCK. Bỏ qua được bước "Chuẩn bị hàng". | Đạt |
| Trả hàng | Người mua gửi yêu cầu qua 3 bước, có ảnh. Người bán: "Chi tiết" → "Yêu cầu trả hàng về". Webhook chiều trả về đến nơi. Người bán: "Xác nhận đã nhận đúng hàng". | Yêu cầu: PENDING → AWAITING_SHIPMENT → RECEIVED → REFUNDING. Vận đơn RETURN được tạo và giao đến. `refunds` ở trạng thái `pending` 178.500; sổ cái `refund` cân. Email "Yêu cầu trả hàng mới" gửi đúng. | Đạt theo thiết kế. Hoàn tiền COD chờ người mua khai tài khoản ngân hàng và quản trị đối soát. Tồn kho và phí trả hàng 18.000 (người bán chịu) chỉ ghi sau bước đó (câu hỏi Q4). |
| Người bán huỷ đơn (390 px) | Chi tiết → "Hủy đơn hàng" → nhập lý do → "Xác nhận hủy đơn" | CANCELLED, tồn 16 → 17, payment `cancelled`, `order.cancelled` đã phát, email gửi cho cả người mua và người bán. | Đạt |
| Đăng sản phẩm → kiểm duyệt → lên website | Thêm sản phẩm có 2 tuỳ chọn × 2 giá trị, ảnh, giá và tồn đồng loạt. Quản trị: "Kiểm duyệt" → "Duyệt đăng bán". | PENDING → APPROVED. Outbox `product.created/reviewed/upserted/updated` đã phát. Trang sản phẩm trên site trả 200; có trong danh sách sản phẩm và trong `/api/v1/search`. Email "đã được phê duyệt" gửi người bán. | Đạt, nhưng có lỗi L3 |
| Tạo mã giảm giá | Khuyến mãi → "Tạo mã giảm giá" → nhập mã, mức giảm, đơn tối thiểu → "Tạo" | `vouchers` ACTIVE, `redis_synced_version = redis_sync_version`, hiện ở `/vouchers` trên site. Mã SAIGON25 dùng ở đơn hoàn tất: Redis `promo:voucher:<id>:remaining` = 148 = `quota` 150 − `used_count` 2. | Đạt |
| Flash sale (đi bổ sung lúc 21:54–22:05) | Quản trị mở khung "R2 kiểm thử Flash Sale 22h" (2 click). Shop Sài Gòn đăng ký SKU `NM-7340-DEN-M`, giá 149.000 (−25%), 3 suất, 1 suất/khách (10 click, 3 click trong đó để đặt con trỏ). Quản trị "Duyệt suất" (1 click). Đến giờ, người mua "Mua ngay" → trang thanh toán chỉ cho VietQR/ZaloPay (COD bị khoá, có ghi lý do) → đặt đơn → webhook VietQR có ký. Mua lần hai bị chặn. Quản trị "Kết thúc sớm". | `promotion`: `remaining_slots` 3 → 2; Redis `promo:flash:<item>:remaining` 3 → 2; bộ đếm theo khách = 1. `order`: `NM-20261212-B8C18167` CONFIRMED, dòng hàng `effective_unit_price_vnd` 149.000, có `flash_sale_item_id`; outbox `order.created/confirmed` đã phát. `product`: tồn 10 → 9, `reserved` về 0. `payment`: `succeeded`; bút toán `payment_vietqr` cân (167.000 nợ = 167.000 có). Lần mua thứ hai: trang thanh toán báo vượt giới hạn mỗi tài khoản và chỉ cho mua giá thường. Kết thúc sớm: key Redis bị xoá, `stock_released_at` có giá trị, toast "giải phóng 1 suất". Mailpit: người bán nhận "Đơn hàng mới"; người mua nhận 3 email ("Đã đặt", "Đã thanh toán", "Xác nhận đơn hàng", cùng gốc với L10). DLQ vẫn 300. | Đạt. Có lỗi L4. |
| Tài chính so với sổ cái | `/seller/finance` (Sài Gòn) | "Chờ đối soát" 883.200 khớp bút toán tạm giữ. "Khả dụng" 559.250 = 382.550 + 176.700. "Tổng thu" 1.442.450 khớp. Chiết khấu và phí 161.550 khớp, sau khi tính cả mã giảm giá của đơn cũ. | Đạt |
| Sửa tồn 1 SKU | Sản phẩm → "Sửa tồn kho" (mở dòng) → sửa số → "Lưu" | (chỉ xem đến bước mở dòng) | Đạt |
| ⌘K | Gõ mã đơn `NM-20261212-ECD4FF3D` | "Không tìm thấy kết quả phù hợp": ⌘K chỉ tìm trong mục menu, không tìm dữ liệu | Thiếu so với Shopify |

DLQ: stream `NEXUSMART_DLQ` giữ nguyên 300 tin trước và sau khi đi luồng. Toàn bộ 300 tin là do e2e cố tình bơm event hỏng lúc 15:05. Luồng thật không sinh DLQ mới.

Sự cố trong lúc đi: script người mua chạy lúc 21:59:28, trước giờ mở khung, nên đặt nhầm đơn giá thường `NM-20261212-81ED6A62` (199.000, COD). Đơn này đã được người bán huỷ bằng UI; tồn quay về 10. Script mua sau đó có chốt chặn: chỉ đặt đơn khi trang thanh toán có giảm giá Flash Sale.

Chưa đi:
- Hoàn suất voucher hoặc flash sale khi huỷ đơn: hai đơn đã huỷ đều không dùng mã nào, `promotion_reservations` của chúng ở `RELEASED`.
- Đăng ký cửa hàng mới → quản trị duyệt → onboarding. Cần OTP và quản trị, đề nghị đưa vào ma trận của phiên 6.
- Gửi tin trả lời khách.
- Rút tiền: shop Sài Gòn chưa có tài khoản ngân hàng đã xác minh.

## 3. Số click đo được (khởi điểm: đang ở trang trong Kênh Người Bán)

| Việc hằng ngày | Đường đi hiện tại | Số click |
|---|---|---|
| 1. Xử lý một đơn mới đến khi in nhãn | Tổng quan → "Chuẩn bị hàng (n)" → thẻ đơn "Tạo vận đơn" → "Xác nhận tạo vận đơn" → "In nhãn" | **4** (đi qua trang chi tiết: 5) |
| 2. Đăng sản phẩm có 2 tuỳ chọn × 2 giá trị | Menu → Thêm sản phẩm → tên, mô tả, ảnh mẫu, + Màu sắc, giá trị, + Kích cỡ, giá trị, giá đồng loạt, Áp dụng, tồn đồng loạt, Đặt, mở Ngành hàng, chọn → Đăng bán | **16** (1 click mở form từ menu + 15 click trong form; 7 trong 15 click đó chỉ để đặt con trỏ vào ô). Mất 9 giây với script; người thật lâu hơn nhiều vì phải tìm ngành hàng trong 580 mục. |
| 3. Sửa tồn 1 SKU | Sản phẩm → "Sửa tồn kho" → ô số → "Lưu" | **4** |
| 4. Tạo mã giảm giá | Khuyến mãi → Tạo mã giảm giá → mã, mức giảm, đơn tối thiểu → Tạo | **6** |
| 5. Xử lý yêu cầu trả hàng | Thẻ "Yêu cầu trả hàng" ở Tổng quan → "Chi tiết" → "Yêu cầu trả hàng về" (sau khi hàng về: "Chi tiết" → "Xác nhận đã nhận đúng hàng") | **3** (+2) |
| (thêm) Huỷ đơn | Chi tiết → "Hủy đơn hàng" → nhập lý do → "Xác nhận hủy đơn" | 3 |
| (thêm) Đăng ký SKU vào Flash Sale | Khuyến mãi → tab Flash Sale → "Đăng ký Flash Sale" → khung giờ → SKU → giá, suất, giới hạn → "Đăng ký suất" | 10 (3 để đặt con trỏ) |

So sánh sơ bộ (số liệu của nền tảng khác lấy từ báo cáo agy, phần lớn là `inferred`):
- Shopify: xử lý một đơn khoảng 4–6 click, tạo mã giảm giá 6–10, tạo sản phẩm 7–9 bước.
- Shopee: xử lý một đơn 4–5 click, tạo mã giảm giá 6–8.

Như vậy số click của NexusMart đã ngang mức chuẩn. Chỗ cần sửa là các điểm vướng ở mục 4 và các lỗi ở mục 5, không phải số click.

## 4. Chỗ vướng, chữ khó hiểu (không phải lỗi)

**Tổng quan (`/seller`)**
- Ở 390 px, khối "Hôm nay cần làm gì?" nằm dưới Hướng dẫn thiết lập và thẻ website, không thấy ở màn hình đầu. Shopify và Shopee đặt việc cần làm lên đầu.
- Trang dài 5.400 px ở 390 px: 3 biểu đồ nhỏ, 1 biểu đồ lớn, top 10 sản phẩm, 6 đơn mới, 8 SKU sắp hết.
- Hướng dẫn thiết lập vẫn mở khi đã xong 2/3 bước.

**Đơn hàng**
- Ở 390 px, 4 bộ lọc (hãng vận chuyển, phương thức thanh toán, kênh bán, hạn giao) mở sẵn và đẩy danh sách xuống dưới màn hình đầu. Thanh tab trạng thái bị cắt ("Đang chuẩ…").
- Tab "Chờ thanh toán / Hủy / Trả" gộp 3 nhóm khác nhau. Shopee tách riêng "Đơn hủy" và "Trả hàng/Hoàn tiền".
- Ở thanh hàng loạt, dòng "(0/50 đã có vận đơn)" khi mới chọn 2 đơn khó hiểu.
- Hai bước "Chuẩn bị hàng" và "Tạo vận đơn" cùng đứng cạnh nhau, nhưng "Tạo vận đơn" làm được ngay từ trạng thái "Đã xác nhận". Người bán khó biết có cần bấm "Chuẩn bị hàng" không.
- Form huỷ đơn chỉ có ô nhập tự do. Shopify và Shopee có danh sách lý do.

**Sản phẩm**
- Danh sách không có chọn nhiều để làm hàng loạt (ẩn/hiện, xoá, đổi giá) và không có sắp xếp.
- Ở 390 px, 3 thẻ số liệu chiếm gần hết màn hình đầu.
- Ô chọn ngành hàng là danh sách phẳng, không có ô tìm (580 mục trên stack audit).
- Có "Thư viện ảnh mẫu" để thêm ảnh người mẫu dùng chung vào sản phẩm thật. Shopify và Shopee không có tính năng này, dễ khiến người mua thấy ảnh không đúng hàng (câu hỏi Q3).

**Khuyến mãi**
- Tab Flash Sale liệt kê cả khung giờ đã kết thúc của e2e.
- Không có ô tìm hoặc lọc theo trạng thái mã. Shop Bạch Đằng có 66 mã, phần lớn là rác của e2e.

**Tin nhắn**
- Khách hiện dạng "Khách hàng #f970dc", trong khi đơn hàng và trang khách hàng hiện tên thật (L7).
- Badge ở menu là 58–60 (số tin chưa đọc), còn bộ lọc "Chưa đọc" là 16 (số hội thoại).

**Thông báo & đánh giá**
- Một trang gộp hai việc khác nhau.
- Mỗi sản phẩm có nút chính "Tóm tắt AI" màu đậm, kể cả sản phẩm chưa có đánh giá.

**Menu**
- 14 mục chia 3 nhóm. "Báo cáo AI" và "Tài chính" nằm trong nhóm "Cửa hàng".
- "Thông báo & đánh giá" là tên lạ so với Shopify và Shopee.
- "Danh sách khách hàng" dài hơn cần thiết (Shopify: "Khách hàng").
- Không có mục "Cài đặt". "Hồ sơ cửa hàng" đang đóng vai trò đó (xem đề xuất menu).

**Dữ liệu trên stack audit (không phải lỗi giao diện)**
- Shop Bạch Đằng có 663 đơn huỷ, sản phẩm "W3B Review SP…" nằm trong top bán chạy, và 422/580 ngành hàng là rác của e2e (L11).
- Các con số trên Tổng quan vì vậy không dùng để trình diễn được.

## 5. Lỗi

Mức độ:
- **P0**: hỏng luồng hoặc sai tiền.
- **P1**: số liệu sai hoặc dễ thao tác sai.
- **P2**: hiển thị, khó hiểu.
- **P3**: rác log, người dùng không thấy.

| # | Mức | Tái hiện | Mong đợi | Thực tế | File:dòng nghi ngờ | Phiên |
|---|---|---|---|---|---|---|
| L1 | P1 | Đăng nhập `seller@` → `/seller` | Thẻ "Đơn mới cần xử lý", "Đang chuẩn bị" và nút "Chuẩn bị hàng (n)" khớp số đơn thật và khớp badge ở menu | "Đơn mới" 19, "Đang chuẩn bị" 0, trong khi DB có 76 CONFIRMED và 2 PREPARING; menu ghi 78. Nguyên nhân: Tổng quan chỉ đếm trong 100 đơn gần nhất, không dùng `status_counts`. | `web/src/features/seller/SellerOverviewClient.tsx:287-288`, `web/src/app/(seller)/seller/page.tsx:110` (`loadSellerOrders(100)`) | 3 |
| L2 | P1 | `/seller/orders` → nút chính "Chuẩn bị hàng (n)" | Cùng nhãn thì cùng hành vi. Thao tác hàng loạt phải có xác nhận và ghi rõ phạm vi. | Ở Tổng quan, nút này là liên kết. Ở trang Đơn hàng, cùng nhãn nhưng 1 click chuyển **toàn bộ** đơn "Đã xác nhận" trên trang hiện tại sang "Đang chuẩn bị" (vòng lặp N lệnh POST, không hỏi lại). n là số đơn trên trang (1 ở tab Tất cả, 20 ở tab Đã xác nhận), khác số ở Tổng quan. | `SellerOrdersClient.tsx:636-660`, `:781-821` | 3 |
| L3 | P1 | `/seller/products/new` | Ngành hàng để trống, bắt người bán chọn. Shopify để "Chọn"; Shopee bắt chọn từ cây danh mục. | Tự chọn ngành hàng đầu tiên trong danh sách (trên stack là "W2B SoftDel Cat tree…", hoa hồng 5%). Người bán dễ đăng sai ngành và bị tính sai hoa hồng. Danh sách 580 mục không có ô tìm. | `web/src/features/seller/ProductFormView.tsx:206-210`, `:1883-1915` | 3 |
| L4 | P1 | Shop Sài Gòn → Khuyến mãi → tab Flash Sale | Mỗi SKU hiện đúng tên và giờ của khung giờ, và đúng trạng thái (đã kết thúc) | Hiện "Khung giờ #7abd4395", trạng thái mặc định "sắp diễn ra", "Đã duyệt · Còn 24 suất", trong khi khung giờ đã kết thúc 02/12. Khung R2 tạo trong 50 khung gần nhất thì hiện đúng tên và trạng thái, nhưng sau khi kết thúc dòng SKU vẫn ghi "Còn 2 suất · Đã duyệt" dù suất đã được giải phóng. Danh sách tab khung giờ còn liệt kê các khung e2e không có SKU nào của shop. Nguyên nhân: trang chỉ tải 50 khung giờ gần nhất (toàn của e2e), không tải khung giờ mà SKU của shop đang tham gia. | `SellerPromotionsClient.tsx:279-283`, `web/src/features/seller/sellerServer.ts:411-417` | 3 |
| L5 | P2 | Mọi trang `/seller/*` và `/admin/*` ở 390 px | Huy hiệu "Người bán" và icon tìm kiếm không chồng nhau | Icon tìm kiếm đè lên chữ "Người bán" | `web/src/components/app/AppShell.tsx:190-235` | 3 (dùng chung) |
| L6 | P2 | `/seller/orders`, đơn "Đã hủy" có mã vận đơn | Không hiện "In nhãn" cho đơn đã huỷ | Vẫn hiện nút "In nhãn" | `SellerOrdersClient.tsx:1347`, `:1583` (`buildShippingLabelHref` không xét trạng thái) | 3 |
| L7 | P2 | `/seller/chat` | Hiện tên khách như ở đơn hàng (Shopee hiện tên tài khoản) | "Khách hàng #f970dc". Proto chat không có `buyer_name`, nên UI tự ghép từ ID. | `web/src/features/chat/chatTypes.ts:243-245`, `proto/nexusmart/chat/v1` | 6 (backend chat) + 3 |
| L8 | P2 | Menu "Tin nhắn" và bộ lọc trong `/seller/chat` | Cùng một đơn vị đếm | Badge 58–60 là số tin; "Chưa đọc (16)" là số hội thoại | `features/seller/shell/sellerNav.ts:136-140`, dữ liệu `unread_chat_count` | 3 |
| L9 | P2 | Người mua: Mua ngay SL 2 → rời trang thanh toán → Mua ngay SL 2 lần nữa | "Mua ngay" chỉ thanh toán món vừa chọn (Shopify Buy it now) | Trang thanh toán ra ×4, đơn ×4. Món "Mua ngay" lần trước còn nằm trong giỏ và bị cộng dồn (đơn `NM-20261212-ECD4FF3D`). | luồng Mua ngay ở `web/src/features/product` hoặc `checkout` | **4** |
| L10 | P2 | Đặt đơn COD | Một email xác nhận | Người mua nhận 2 email trong 1 giây: "Đã đặt đơn hàng … (thanh toán khi nhận hàng)" và "Xác nhận đơn hàng" | `services/notification` (mẫu thư) | 5 hoặc 6 |
| L11 | P2 | Stack audit | Dữ liệu shop mẫu sạch, có flash sale đang hoặc sắp chạy để trình diễn | Dữ liệu e2e lẫn vào shop mẫu: 422 ngành hàng rác, 663 đơn huỷ ở Bạch Đằng, sản phẩm "W3B Review SP" trong top bán chạy, flash sale e2e. Flash sale seed của 4 shop chạy ngày 02/12 và đã hết, không có khung giờ nào để demo. | `tools/seed/`, cách e2e dọn dữ liệu | 6 |
| L12 | P2 | `gate-g-r4` (commit `7d005f2c`) | Gate xanh ngay lần đầu | 3 test hỏng ở lần đầu, chạy lại thì xanh: reindex quá 5 phút, đối soát trả 504, đếm DLQ của `promotion` lệch | `tests/e2e/47_search_b1_w3b3_test.go:990`, `20_payment_ops_test.go:2436`, `services/promotion/internal/events/consumer_internal_test.go:556` | 6 |
| L13 | P3 | Mở chi tiết đơn của người bán | Log không cảnh báo khi đơn không có yêu cầu trả hàng | `order` ghi WARN `GetReturnRequest NotFound` mỗi lần mở đơn chưa có yêu cầu trả hàng (rác log) | Lời gọi trả hàng ở trang chi tiết đơn (BFF) | 6 |
