# Đề xuất: câu chữ, câu báo lỗi, thông báo (Phiên 5, bước 3)

Nguồn: `hien-trang.md` (đi luồng thật trên stack `7d005f2c`), `kiem-ke-chu.md` và `kiem-ke-loi-thong-bao.md` (agy đọc code, tôi kiểm lại từng mục có ghi "đã kiểm"), `shopify-tan-mat.md` và `shopee-tan-mat.md` (xem tận mắt), `shopify.md`, `polaris.md`, `shopee.md`, `sapo.md`, `haravan.md` (agy đọc nguồn công khai; phần nào agy tự suy luận thì đã ghi rõ trong từng file). Cách viết câu theo `giong-van.md`.

Luật của vòng: **sửa lỗi trước, cải tiến sau**. Lỗi nằm ngoài khu của phiên này thì chuyển phiên 6 hoặc phiên sở hữu file. Mỗi thay đổi nhỏ, sửa chắc chắn.

## 1. Lỗi (làm trước)

| # | Lỗi (chi tiết ở `hien-trang.md` §6) | Sửa | Sở hữu | Công sức | Rủi ro hồi quy | Tiêu chí đo |
|---|---|---|---|---|---|---|
| L1 | Thư "Chấp nhận trả hàng" và "Chờ hàng trả về" gửi 2 lần, cách nhau ~40 ms. Thư thứ hai giống hệt thư đầu, chỉ thêm "Mã vận đơn trả hàng: …" và "Lý do: Đã tạo phiếu vận đơn trả hàng." | Cách nên làm: order tạo phiếu vận đơn trả hàng ngay khi cửa hàng chấp nhận, rồi phát **một** event có sẵn mã vận đơn (hiện phát riêng ở `services/order/internal/store/postgres_returns.go:677`, `prevStatus = rr.Status`). Cách dự phòng nằm ở notification: event `AWAITING_SHIPMENT→AWAITING_SHIPMENT` có mã vận đơn chỉ gửi người mua một thư riêng "Mã vận đơn trả hàng đơn X", người bán không nhận thư. **Không** bỏ hết mọi event có `status == previous_status`, vì đây là thư duy nhất mang mã vận đơn | 6 (order) hoặc 5 (dự phòng ở `notification.go:2948-2958`) | S–M | Thấp nếu sửa hẹp như trên. Nếu tạo phiếu thất bại thì thư chấp nhận vẫn phải gửi được | Chạy lại luồng trả hàng: người bán nhận 1 thư; người mua nhận 1 thư có mã vận đơn (hoặc 1 thư chấp nhận + 1 thư mã vận đơn có tiêu đề khác). Unit test cho event cùng trạng thái |
| L2 | Đặt COD 2 thư, VietQR 3 thư, hết hạn thanh toán 2 thư (đã chạy thật). Giao xong đơn COD 2 thư: "Đơn hàng X đã giao thành công" và "Đã thu tiền đơn hàng X (473.500₫)" (thấy trong Mailpit, `notification.go:1861,1995`) | COD: chỉ gửi thư ở `order.confirmed`. VietQR: `order.created` gửi "Chờ thanh toán" (kèm hạn), thanh toán xong gửi **một** thư "Đã xác nhận đơn hàng". Hết hạn: một thư "Đơn hàng đã hủy do quá hạn thanh toán". Giao COD: một thư "Đã giao", không gửi thư "đã thanh toán" riêng | 5 | M | Trung bình: test của notification khẳng định số thư và tiêu đề (`kiem-ke-loi-thong-bao.md` §2d) | Mailpit: COD = 1, VietQR đã thanh toán = 2, VietQR hết hạn = 2 (chờ + hủy), giao COD = 1. Thông báo trong ứng dụng không mất |
| L3 | Thư OTP ở website cửa hàng nói "tại NexusMart"; thông báo "Chào mừng… nhập mã OTP" vẫn còn sau khi đã xác thực | Thư OTP nhắc tên cửa hàng khi đăng ký từ website cửa hàng. Bỏ thông báo trong ứng dụng ở `user.registered`, hoặc đổi thành "Đã tạo tài khoản" không kèm hướng dẫn OTP | 5 (`mailer.go:134`, `notification.go:858`) | S | Thấp | Đăng ký ở `bach-dang`: thư nhắc "Xưởng Dệt Bạch Đằng"; sau khi xác thực không còn câu đòi nhập mã |
| L4 | Gửi mã OTP đổi email quá số lần → câu "OTP tài khoản ngân hàng" | Nhánh `bank/otp` ở `error-map.ts:483` chỉ khớp chữ "bank", hoặc kiểm route. Bỏ khớp chữ "otp" chung chung | chưa có chủ | S | Thấp | Unit test: 429 "too many email otp requests" → câu về mã email; 429 có "bank" → câu ngân hàng |
| L5 | 415 thành 503; 413 mất câu riêng | Thêm `415 → unsupported_media` vào `kindFromStatus`. Với `payload_too_large` và `unsupported_media`, `errorResponse` dùng `SAFE_MESSAGES[kind]` trước `e.safeMessage` | chưa có chủ | S | Thấp | Unit test cho `errors.ts` với 413 và 415 |
| L6 | Tải ảnh khi cửa hàng bị tạm khóa → 503 | `api/seller/media/route.ts:135`: giữ 409, thêm câu "Cửa hàng đang bị tạm khóa…" | 3 | S | Thấp | Unit test của route |
| L7 | 429 ở trang quản trị hiện tiêu đề "Không thể xác minh phiên quản trị" | Đặt tiêu đề theo loại lỗi (429 → "Thao tác quá nhanh"). Kiểm vì sao trang tổng quan gọi `shops/names` dồn dập | 6 | S | Thấp | Mở `/admin` ở 390 px với tốc độ bình thường: 0 lần 429 |
| L8 | "Đã hoàn tiền" khi khoản hoàn còn `pending`, rồi thêm thư thứ hai | Payment chỉ phát event "đã hoàn tiền" khi tiền đã chuyển, hoặc notification viết "Đang hoàn tiền" cho `action=REFUND` và chỉ gửi "Đã hoàn tiền" ở `refund_settled` | 6 (payment) + 5 (chữ) | M | Trung bình (đối soát) | Chạy lại luồng đối soát VietQR: 1 thư "Đang hoàn tiền", 1 thư "Đã hoàn tiền" sau khi chuyển xong |
| L9 | Khiếu nại `ESCALATED` không báo quản trị viên | Gửi thông báo cho vai trò xử lý khiếu nại | 6 | M | Thấp | Có thông báo trong ứng dụng ở Trang quản trị |
| L10 | Thông báo mã giảm giá sắp hết hạn dùng link tương đối | Dùng `sitelink.go` dựng link tuyệt đối tới website cửa hàng | 5 | S | Thấp | Link mở được (200) từ host gốc |

Agy báo thêm 5 mục **chưa kiểm** (cuối `hien-trang.md` §6), chuyển phiên 6 kiểm trước khi sửa.

## 2. Cải tiến

| # | Ưu tiên | Shopify | Shopee / Sapo / Haravan | NexusMart hiện nay | Đề xuất | Công sức | Rủi ro | Tiêu chí đo |
|---|---|---|---|---|---|---|---|---|
| C1 | P1 | Thư gửi khách mang tên cửa hàng, chủ đề không có tên Shopify: "Đã xác nhận đơn hàng #9999" (`shopify-email-xac-nhan-don.jpg`). Shopify khuyên dùng địa chỉ gửi theo tên miền riêng | Haravan: chủ đề "Xác nhận đơn hàng {{ shop.name }}". Sapo: `{{store.name}}` (`haravan.md`, `sapo.md`) | Mọi chủ đề mở đầu "NexusMart - ". From là `no-reply@nexusmart.local`, không có tên hiển thị (`hien-trang.md` §3) | Thư về đơn hàng: bỏ tiền tố "NexusMart - ", tên hiển thị người gửi là tên cửa hàng (lấy từ `shop_owners.shop_name` notification đã lưu), dòng đầu thư là tên cửa hàng. Thư tài khoản giữ NexusMart. **Chờ câu hỏi 1** | M | Trung bình: test tiêu đề | 0 chủ đề thư đơn hàng có "NexusMart - " (đếm bằng Mailpit). Tên hiển thị người gửi đúng tên cửa hàng |
| C2 | P1 | Thư "Đơn hàng mới" gửi chủ cửa hàng có nút "Xem đơn hàng" | – | Thư gửi người bán không có liên kết | Thêm một liên kết tuyệt đối tới `/seller/orders/<id>` trên host gốc cho mọi thư gửi người bán | S | Thấp | 10/10 loại thư người bán có liên kết, mở ra 200 |
| C3 | P1 | Thư hoàn tiền: "Tổng số tiền hoàn lại: 85 VND. Khoản hoàn tiền này có thể mất đến 10 ngày…" | – | "Đã hoàn tiền X cho đơn hàng Y.", không nói bao giờ tiền về | Thư hoàn tiền nêu số tiền, phương thức nhận tiền và thời gian dự kiến | S | Thấp | Có đủ 3 thông tin trong thư (test chuỗi) |
| C4 | P1 | Polaris: câu báo lỗi nói chuyện gì xảy ra và cách sửa (`polaris.md`) | – | Mã lỗi đã có trong code nhưng BFF che bằng câu chung: `CART_LIMIT_EXCEEDED`, `VOUCHER_NEW_USER_ONLY`, `INVALID_PRICE`, `FLASH_SALE_QUEUE_FULL`, `BUYER_BLOCKED_BY_SHOP`, `REFUND_EXCEEDS_PAID` (`kiem-ke-loi-thong-bao.md` §1a). Còn câu chung 409 "Yêu cầu xung đột với trạng thái hiện tại." (`error-map.ts:1119`) | Thêm câu riêng cho từng mã. Đổi câu chung 409 thành "Dữ liệu vừa thay đổi. Vui lòng tải lại trang và thử lại." | M | Thấp, nhưng phải kiểm từng mã | Mỗi mã có 1 unit test ra đúng câu |
| C5 | P1 | Trang chủ admin: thẻ việc cần làm, mỗi thẻ một câu lợi ích cụ thể ("Chỉ cần tên sản phẩm, giá và ảnh là có thể bắt đầu bán.") | Sapo, Haravan: văn giới thiệu nói tính năng cụ thể | Cặp câu khẩu hiệu "X. Không cần Y.", "trừ suất tức thời", chữ hoa cứng, "Size L", "P. Bến Nghé" (`kiem-ke-chu.md` §B.1, §C.1) | Viết lại theo `giong-van.md` §2 và §8: `PlatformHome.tsx`, `PlatformGlobe.tsx`, `showcaseTemplates.ts`, `help/page.tsx`, `PlatformAuthFrame.tsx` | S | Thấp (chỉ đổi chữ). Test ảnh chụp nếu có | Chạy `rg` theo §6: 0 kết quả trong `(shop)` và `features/platform`. dslop hoặc rà tay không còn cặp câu khẩu hiệu |
| C6 | P2 | – | Shopee Kênh Người Bán: "Đơn Trả hàng/Hoàn tiền hoặc Đơn hủy" (xem tận mắt) | Thư trả hàng viết "trả hàng" trơn (khoảng 45 chuỗi, `notification.go:2954-3233`) | Đổi theo glossary: "yêu cầu trả hàng/hoàn tiền" | S | Thấp: test tiêu đề | `rg 'trả hàng đơn' notification.go` = 0 |
| C7 | P2 | – | – | Thư người bán lẫn "của bạn", "Bạn đã từ chối…" (`notification.go:2995,3014`). "Lý do:" dùng cho cả thứ không phải lý do. Thiếu dấu chấm, thiếu chữ "được" | Sửa theo `giong-van.md` §1 và §9 | S | Thấp | Rà lại 34 loại thư theo `giong-van.md` |
| C8 | P2 | Email nhân viên của Shopify còn "9:45 pm • Dec 12" (không bắt chước) | – | Web viết `14:35, 12/12/2026`, email viết `12/12/2026 14:35 (GMT+7)` | Email dùng cùng kiểu với web | S | Thấp | Unit test của `FormatDateTime` |
| C10 | P2 | Có thư "Yêu cầu trả lại bị từ chối", "Lỗi thanh toán"…; chủ cửa hàng nhận "Cập nhật về tranh chấp đơn hàng" (xem tận mắt) | – | Không ai được báo khi: người bán có đánh giá mới (`review.created`), khoản hoàn tiền lớn bị từ chối (`payment.refund_rejected`), tài khoản bị khóa, tài khoản ngân hàng được duyệt hoặc bị từ chối, website bị tạm khóa, sản phẩm Flash Sale được duyệt hoặc bị từ chối (agy, `kiem-ke-loi-thong-bao.md` §2b) | Phiên 6 phát event còn thiếu (skill `add-event`), phiên 5 viết mẫu thư. Làm sau phần lỗi | M–L | Trung bình | Mỗi việc trong danh sách có 1 thư hoặc 1 thông báo trong ứng dụng đúng người nhận |
| C9 | P2 | Mỗi thư một dòng mô tả "Gửi khi…" trong Cài đặt › Thông báo | – | Chưa có danh mục thư | Ghi bảng 34 event → thư → người nhận vào `docs/contracts.md` (phiên 6 giữ) để lần sau kiểm khỏi bỏ sót | S | Không | Bảng khớp code |

## 3. Cập nhật glossary (chỉ đề xuất, chưa sửa `glossary.md`)

| Khái niệm | Hiện đang dùng | Đề xuất | Nguồn |
|---|---|---|---|
| Nhóm sản phẩm | Danh mục 213 · Bộ sưu tập 151 · Ngành hàng 15 · Nhóm sản phẩm 4 | **Danh mục**: phân loại của nền tảng, gắn hoa hồng. **Bộ sưu tập**: nhóm do cửa hàng tự tạo. Bỏ "Ngành hàng" và "Nhóm sản phẩm" | Shopify "Bộ sưu tập" (`shopify.md`); taxonomy Shopify `categories` (MIT); Sapo "Danh mục sản phẩm"; Haravan dùng "Nhóm sản phẩm" (không theo) |
| Biến thể | Phân loại 131 · Tùy chọn 47 · Biến thể 43 · Thuộc tính 17 | Người bán và quản trị: **Biến thể**. Người mua: **Phân loại** | Shopify "Biến thể" (`shopify.md`); Shopee bên mua "Phân loại hàng" (`shopee.md`, nguồn công khai) |
| Cỡ, màu (trên trang nền tảng) | "Size L" | **Kích cỡ**, **Màu** | Taxonomy Shopify `dist/vi`: `Kích cỡ` (Attribute/2778), `Màu` (Attribute/1) |
| Xác thực / Xác minh | 88 / 89, lẫn nhau | **Xác thực**: email, số điện thoại, mã OTP. **Xác minh**: giấy tờ, tên miền, chủ sở hữu | Nội bộ (`kiem-ke-chu.md` §D.1). Chọn để không lẫn; chưa có nguồn ngoài |
| Hoàn tất / hoàn thành | 122 / 3 | **Hoàn tất**: trạng thái đơn. **hoàn thành**: bước hoặc nhiệm vụ | Shopify: "Đã hoàn thành 0 trong số 3 nhiệm vụ" (xem tận mắt) |
| Vận đơn | Vận đơn · Phiếu vận đơn · In nhãn · Nhãn vận đơn | **In vận đơn**, **phiếu vận đơn**. Bỏ "nhãn" | glossary §2 đã chốt "Vận đơn" |
| Tin nhắn | Tin nhắn · Hội thoại · Trò chuyện · Chat | **Tin nhắn** cho menu và hành động ("Nhắn tin cho cửa hàng"), **hội thoại** cho một chuỗi trao đổi. Bỏ "Chat" | glossary §2 giữ "Tin nhắn" |
| Tạm ngừng | tạm ngừng · tạm ngưng | **tạm ngừng** (một cách viết). **Tạm khóa**: chế tài của quản trị. **Tạm nghỉ**: cửa hàng tự nghỉ | Nội bộ |
| Tiền | `₫` · `VND` · `VNĐ` · `450k₫` | `199.000₫` ở mọi nơi. Nhãn ô nhập ghi `(₫)`. Không dùng `k₫`, `VNĐ` | glossary §2 (200.000₫). Shopify bản Việt lẫn "13đ" và "85 VND", không theo |
| Ngày giờ | 2 kiểu | `14:35, 12/12/2026` | `web/src/lib/format.ts:325` |
| Ví | Ví ZaloPay · ví điện tử ZaloPay | **Ví ZaloPay** | `format.ts:441` |
| Tập khách hàng | tập khách hàng | **Giữ** dù Shopify bản Việt dùng "tệp khách hàng" | Shopify trang Khách hàng (xem tận mắt) |
| Trợ lý AI (phiên 2 nhờ chốt, 12/12) | – | **Trợ lý AI** (giữ), **câu hỏi thường gặp**, **phiếu hỗ trợ** (đang dùng 46 lần, bỏ "yêu cầu hỗ trợ" ở 10 chỗ), **giờ làm việc**. Mức giọng: **Trang trọng** (mặc định), **Thân thiện** | Đang dùng trong app; glossary §2 giữ "Trợ lý AI" |
| Chuyển hội thoại cho người | phiên 2 đang dùng "chuyển cho người bán" | **chuyển cho nhân viên cửa hàng**. Người mua thấy chủ thể là cửa hàng, không phải tài khoản người bán (`giong-van.md` §1) | `giong-van.md` §1 |

## 4. Chữ cần sửa, nhóm theo phiên sở hữu

Danh sách đủ, có file:dòng, chữ hiện tại và chữ đề xuất, ở `kiem-ke-chu.md` §B (vi phạm glossary) và §C (chữ tiếng Anh). **Cột "Đề xuất chữ mới" ở đó là bản nháp của agy.** Chỗ nào trái với `giong-van.md` hoặc file này thì theo hai file này. Ví dụ: `mailer.go:198` agy muốn thêm tiền tố "NexusMart - ", trong khi C1 bỏ tiền tố. `notification.go:1563,1572` agy đặt tiêu đề mới cho thư `order.created`, trong khi L2 bỏ thư này với đơn COD. `:1915` agy viết "tại cửa hàng", trong khi `giong-van.md` §1 dùng tên cửa hàng. Agy còn viết lặp "trả hàng/hoàn tiền … xử lý hoàn tiền". Tóm tắt:

| Phiên | Số chỗ (UI và thông báo) | File nhiều nhất |
|---|---:|---|
| 5 | 66 | `notification.go` (46), `PlatformHome.tsx` (10), `PlatformGlobe.tsx` (4), `showcaseTemplates.ts` (3), `mailer.go` (2) |
| 4 | 87 | `templateValidator.ts` (42, xem câu hỏi 4), `orderMeta.ts` (15), `templateCatalog.ts` (11), `OrderDetailClientView.tsx` (5) |
| 3 | 69 | `SellerReturnsClient.tsx` (10), `SellerCustomerDetailClient.tsx` (10), `SellerProductsHelpers.ts` (9) |
| 6 | 57 + 30 chuỗi tiếng Anh trong payload 200 OK | `AdminConfigValidators.ts` (15); ghi chú lịch sử đơn tiếng Anh ở `services/order`, `ghtk.go:388` |
| 1 | 33 | `TemplateCodeEditorTab.tsx` (9), `SiteNavigationEditor.tsx` (5) |
| 2 | 27 | `AdminPoliciesClient.tsx` (13), `chat.go:32` |
| chưa có chủ | 5 | `error-map.ts` (3), `format.ts` (2) |

## 5. Không làm

- **Không dịch khoảng 1.700 câu lỗi tiếng Anh của backend.** Web không đưa thẳng các câu này ra người dùng mà ánh xạ qua BFF. Dịch hàng loạt thì tốn công, dễ làm vỡ test và log. Chỉ lỗi nào người dùng chạm tới mới cần có mã và câu riêng (C4).
- **Không làm email HTML trong vòng này**, trừ khi chủ dự án muốn (câu hỏi 3). Bản chữ thuần vẫn đọc được. HTML tốn công cỡ M–L và phải kiểm hiển thị trên nhiều ứng dụng thư.
- **Không theo Title Case của Shopee** và không theo "tệp khách hàng" của Shopify. Glossary đã chốt.
- Không đổi chữ trong migration đã merge (`services/user/migrations/0004_site_templates.sql`), không đổi nhãn kênh `Sàn NexusMart`, không đổi `...` hàng loạt.
- Không sửa file của phiên khác. Chữ của các phiên khác nằm ở §4 và §7, kèm đề xuất cụ thể.

## 6. Đo lại sau bước 5

```bash
# 0 kết quả trong phạm vi của phiên 5 (bỏ comment, test, migration):
rg -nP '(?<![\p{L}])((?i:gian hàng|site riêng|site gian|site bán|danh bạ|cổng quản trị|hệ thống quản trị|cấu hình sàn|nhật ký kiểm toán|khách mua|lên kệ|tệp khách|nhé|bạn vui lòng|huỷ|xoá|khoá|hoá|hãng vận chuyển|phí ship)|Flash sale|Freeship)(?![\p{L}])' \
  'web/src/app/(shop)' web/src/features/platform services/notification/internal --glob '!*_test.go' --glob '!*.test.*'
```

- Mailpit: số thư mỗi đơn như L1 và L2 ghi.
- Chữ tiếng Anh: crawl lại các trang nền tảng ở 1440 và 390 px, 0 từ tiếng Anh ngoài tên riêng.
- Câu báo lỗi: mỗi mục L4–L6 và C4 có unit test. Rà tay theo `giong-van.md` §4 (dslop nếu có).

## 7. Đề xuất cho phần dùng chung (file không thuộc phiên 5)

| File | Việc | Phiên nhận |
|---|---|---|
| `web/src/lib/server/error-map.ts`, `errors.ts` | L4, L5, C4, câu chung 409 | 5 (quyết định 4), đã làm ở bước 5 |
| `web/src/lib/format.ts:128` | Giữ `k₫`/`tr₫` cho nhãn trục biểu đồ, không sửa code | Quyết định 4 |
| `web/src/app/api/seller/media/route.ts:135` | L6 | 3 |
| `web/src/app/(admin)/layout.tsx:39` và 4 trang admin | L7 | 6 |
| `services/payment/src/service.rs:7742-7801` | L8 | 6 |
| `notification.go:3039-3052` (gửi thêm cho quản trị viên), `:498` (Web Push) | L9 và Web Push | 6 |
| `web/src/features/account/AuthForms.tsx:215,957,1166` | Bỏ kiểm "tối thiểu 6 ký tự" ở form đăng nhập, "≥ 8" → "ít nhất 8 ký tự", "chúng tôi" → "hệ thống" | 5 (quyết định 4), đã làm ở bước 5 |
| `web/src/app/(site)/s/[host]/register/page.tsx:57` | "Xác thực email một lần tại …" → "Nhập mã xác thực đã gửi tới email của bạn." | 4 |
| `web/src/features/account/orderMeta.ts:73,580` | Lời cảm ơn nhắc tên cửa hàng. Người mua thấy "Bạn đã cập nhật…" | 4 |
| Placeholder địa chỉ ở trang thanh toán | Đổi sang mẫu rõ là ví dụ ("Ví dụ: Số 12 Đường Lê Lợi") | 4 |
| `services/assistant/internal/service/chat.go:32` | Bỏ "Xin lỗi", "Bạn vui lòng" | 2 |
| `tools/seed/seed.mjs:419-425` | Mô tả "Kho Đại Lý NexusMart" bỏ chữ "kiểm thử" | 6 |

Phát sinh ở bước 5 (12/12): `error-map.ts` đã có câu riêng cho các mã dưới đây, nhưng route BFF tự che lỗi trước khi tới `error-map`, nên người dùng chưa thấy câu mới.

| File | Việc | Phiên nhận |
|---|---|---|
| `web/src/features/commerce/checkoutErrors.ts` (`mapCartError`), dùng ở `web/src/app/api/cart/items/route.ts` và `cart/items/[skuId]/route.ts` | Thêm `CART_LIMIT_EXCEEDED`, `INVALID_PRICE`, hoặc để lỗi rơi xuống `sanitizeGatewayError` | 4 |
| `web/src/features/commerce/checkoutErrors.ts` (`mapVoucherError`), dùng ở `web/src/app/api/checkout/route.ts` | Thêm `VOUCHER_NEW_USER_ONLY` | 4 |
| `web/src/app/api/checkout/flash-sales/[id]/queue/route.ts` | Lỗi 429 bị gộp làm một; tách `FLASH_SALE_QUEUE_FULL` ra trước khi gộp | 4 |
| `web/src/app/(site)/s/[host]/register/page.tsx:56-57` | Khi `step=otp`: tiêu đề "Xác thực email", phụ đề "Nhập mã xác thực đã gửi tới email của bạn." (trang đăng ký của nền tảng đã làm) | 4 |
| `web/src/features/account/AccountClientView.tsx:1578` | "≥ 8" → "ít nhất 8 ký tự" | 4 |
| `web/src/lib/server/proxy-security.ts` | Câu báo tệp quá 2 MB theo mẫu "Tệp vượt quá dung lượng cho phép (tối đa 2 MB). Vui lòng chọn tệp nhỏ hơn." | Chưa có chủ |
| `services/payment/src/error.rs` | Tiền tố mã lỗi để `error-map` nhận đúng mã | 6 |
| `web/src/lib/server/error-map.ts` (nhánh `GUARDRAIL_BLOCKED` nhận diện theo câu) | **Xong ở tàu 2** (nhánh `feat/r2-cau-chu-t2`). Bỏ nhánh dự phòng `isGuardrailText`, chỉ còn nhận diện theo mã `GUARDRAIL_BLOCKED`, vì phiên 2 đã thêm mã này vào danh sách tiền tố của `grpcErrorMessage` (`services/assistant/internal/grpcserver/server.go`). Đã chạy `rg` hai câu "vượt ngoài phạm vi báo cáo" và "chứa nội dung không hợp lệ" trên `services/` (gồm gateway), `pkg`, `proto`, `gen`, `web/src`, `tools`, không tính file test. Kết quả: chỉ `assistant/service/seller.go` trả các câu này (dòng 98, 814–825), và lần nào cũng kèm mã `GUARDRAIL_BLOCKED`. `guardrail.go:476` chỉ ghi vào `CheckResult.Reason`, không đi ra response lỗi. Gateway không có câu nào khớp | 5 |

## 8. Câu hỏi cho chủ dự án

1. **Thư gửi người mua mang tên cửa hàng hay tên NexusMart?** Shopify, Haravan và Sapo đều gửi bằng tên cửa hàng. Đề xuất: thư đơn hàng mang tên cửa hàng, thư tài khoản giữ NexusMart.
2. **Gộp thư đặt hàng:** COD gửi 1 thư; VietQR gửi 2 thư (chờ thanh toán, rồi đã xác nhận). Đồng ý không?
3. **Email HTML** (có logo, nút bấm) làm trong vòng này, hay giữ chữ thuần?
4. **Quyền sửa file:** `error-map.ts`, `errors.ts`, `format.ts` hiện chưa có chủ. `AuthForms.tsx` theo bảng thuộc phiên 4, nhưng `PROMPTS.md` lại giao phiên 5 sửa form đăng nhập và đăng ký. `templateValidator.ts` thuộc phiên 4 nhưng phục vụ trình sửa website của phiên 1. Đề xuất: phiên 5 sửa **chữ** trong `error-map.ts`, `errors.ts`, `format.ts` và `AuthForms.tsx`; còn `templateValidator.ts` giao phiên 1.
5. **Giọng "Thân thiện" của Trợ lý AI** được dùng "ạ", "nhé" không? Glossary §3 đang cấm hai từ này (luật áp cho chữ của NexusMart). Đề xuất cho phép làm ngoại lệ: câu trả lời của trợ lý ở mức "Thân thiện" là giọng do cửa hàng tự chọn, được dùng "ạ" và "nhé" ở cuối câu, tối đa một lần mỗi câu trả lời. Mức "Trang trọng" (mặc định) và mọi chữ trên giao diện vẫn theo §3. Cùng câu hỏi này: phiên 5 đề xuất đổi "chuyển cho người bán" thành "chuyển cho nhân viên cửa hàng" (§3). Đó là chữ trên trang Trợ lý AI chủ dự án đã duyệt cho phiên 2, nên cần chủ dự án đồng ý.

## 9. Quyết định của chủ dự án (12/12/2026)

Chủ dự án duyệt cả 5 đề xuất:

1. Thư đơn hàng gửi người mua mang tên cửa hàng (bỏ tiền tố "NexusMart - ", tên hiển thị người gửi là tên cửa hàng). Thư tài khoản giữ NexusMart.
2. Gộp thư theo sự việc: COD 1 thư, VietQR 2 thư (chờ thanh toán, đã xác nhận), hết hạn thanh toán 1 thư, giao COD 1 thư.
3. Giữ email chữ thuần trong vòng này, theo §5.
4. Phiên 5 sửa chữ trong `web/src/lib/server/error-map.ts`, `errors.ts`, `web/src/lib/format.ts` và `web/src/features/account/AuthForms.tsx`. `templateValidator.ts` giao phiên 1. Với `format.ts`, giữ `k₫`/`tr₫` cho nhãn trục biểu đồ: glossary ghi ngoại lệ, không sửa code.
5. Giọng "Thân thiện" của Trợ lý AI được dùng "ạ"/"nhé" như đề xuất. Đổi thành "chuyển cho nhân viên cửa hàng".

Glossary đã cập nhật (mục "Bổ sung đã duyệt 12/12"). `giong-van.md` đã duyệt.

## 10. Nghiệm thu bước 5 (12/12/2026, nhánh `feat/r2-cau-chu`; gate chạy trên 8571c6b8, các commit sau chỉ đổi chữ và test)

| Việc | Kết quả |
|---|---|
| `make lint`, `make test` | Xanh (worktree, 8571c6b8) |
| `make test-db` | Đỏ 1 test: `TestChatIntegrationPostgresRedisAndTwoInstances`. Do b84650e2 trên `main` (cửa sổ lời chào 24 giờ), không do nhánh này; phiên 6 đã sửa ở eadaf8f6 (L-01) |
| `make e2e` | Đỏ 1 test: `TestNotificationW2B`, đúng 2 assertion đổi theo L2 và L10. Đã sửa ở c373dc41 (phiên 6 đồng ý), chạy lại riêng trên stack: xanh 5/5 test con. Hai test đỏ ở gate g-r4 nay xanh |
| `make e2e-web` | Xanh |
| Web | Unit test 1233/1233 (bài đo thời gian ReDoS của trợ lý AI fail một lần khi máy có load 64, chạy lại xanh), lint, format, build xanh |
| Trình duyệt 1440 và 390 px | 7 trang nền tảng: 200, 0 từ cấm, không tràn ngang, 0 lỗi console/mạng. Đăng nhập thiếu mật khẩu báo "Vui lòng nhập mật khẩu.". `/register?step=otp` tiếp tục đúng bước nhập mã |
| Mailpit, đơn COD đặt trên trình duyệt | Người mua: 1 thư khi đặt (trước: 2), 1 thư khi hủy. Người gửi "Xưởng Dệt Bạch Đằng" (RFC 2047), người bán "NexusMart", link tuyệt đối tới `/seller/orders/<id>` |
| Mailpit, đơn do e2e tạo | VietQR: 2 thư ("Chờ thanh toán", "Đã xác nhận"). Hết hạn thanh toán: chỉ thư hủy, không còn thư "Hết hạn thanh toán". Giao COD: không còn thư "Đã thu tiền". Trả hàng: người mua 1 thư chấp nhận + 1 thư mã vận đơn, người bán 1 thư "Chờ hàng trả về" (trước: 2). 0 thư đơn hàng còn tiền tố "NexusMart - " |
| Rà bảo mật | Không có lỗ hổng mức cao/trung bình. Tên người gửi lọc CR/LF và mã hóa bằng `net/mail` |
| Kiến trúc | Không đổi proto, payload event, RPC nội bộ, migration; không đọc DB service khác; `contracts.md` vẫn khớp |
| Test tái hiện lỗi | Unit test cho L1–L10, C1, C4–C8. Chạy test của notification trên `notification.go`/`sitelink.go` cũ (677f6181): L1, L2, L10 fail đúng lỗi (VietQR 3 thư, COD có thư ở `order.created`, trả hàng 2 thông báo, link mã giảm giá tương đối); code mới xanh. Web: `error-map-cau-chu.test.mjs` fail 9/9 trên code cũ |
