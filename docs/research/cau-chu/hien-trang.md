# Hiện trạng câu chữ, câu báo lỗi và thông báo (Phiên 5, bước 1)

- **Ngày đi luồng:** 12/12/2026, 13:30–15:00 (giờ máy Mac).
- **Stack:** audit `http://nexusmart.localhost:43000`, bản chụp `g-r4` = commit `7d005f2c`. Main hiện ở `677f6181`, đi trước 13 commit. Hai commit trong số đó đụng web mua hàng (`b84650e2`, `ece3af9c`), không commit nào đụng `services/notification`, `(shop)`, `features/platform` hay `lib/server/error-map.ts`. Lỗi "Mua ngay" thanh toán cả giỏ đã sửa ở `b84650e2`, stack audit vẫn chạy bản cũ nên **không tính** vào danh sách lỗi dưới đây.
- **Gate của bản chụp** (`snap-gate.sh 7d005f2c g-r4`): up=0, testdb=2, e2e=2, e2eweb=0. Hai mục đỏ có từ trước phiên này, chuyển phiên 6.
- **Công cụ:** Playwright 1.64 headless chạy bằng script riêng (MCP Playwright đang bị phiên khác giữ). Khung 1440×900 và 390×844, `locale vi-VN`. Mailpit API `127.0.0.1:48025` để đọc email. `psql` trong `nexusmart-audit-postgres-1` và NATS `:48222/jsz` để đối chiếu backend.
- **Ảnh:** `.runs/cau-chu/shots/` (git-ignore). Chữ trên từng trang: `.runs/cau-chu/text/`.
- **Dữ liệu đã tạo trên stack audit:** người mua thử `cauchu-212736@nexusmart.test` (đã xác thực email và số điện thoại; mật khẩu nằm trong script nháp, không ghi ở đây); đơn COD `NM-20261212-B2CA4F0A` 224.500₫, đã hủy với lý do "Không còn nhu cầu mua". Giỏ của `buyer@nexusmart.local` (tài khoản dùng chung): tôi bấm "Mua ngay" làm "Áo thun Cotton Compact 220gsm Trắng / S" tăng từ 1 lên 2. Đã trả về 1 lúc 12/12 khoảng 22:10, giỏ còn 3 dòng như trước.

## 1. Trang nền tảng và xác thực (host gốc)

| Trang | Việc người dùng | Thao tác | Chỗ vướng / chữ chưa rõ | Console / mạng |
|---|---|---|---|---|
| `/` | Hiểu NexusMart là gì, chọn mở cửa hàng hoặc xem cửa hàng | Cuộn, 2 nút đầu trang | Câu ghép đôi kiểu quảng cáo AI: "Một nền tảng vận hành trọn vẹn. Không cần tích hợp rời rạc." (`PlatformHome.tsx:274`), "Tùy chỉnh giao diện. Không cần lập trình." (`:742`). Chữ chuyên môn "trừ suất tức thời" (`:971`). Chữ hoa cứng "34 TỈNH THÀNH", "COD VÀ VIETQR" (`PlatformGlobe.tsx:135-151`). "Size L", "cotton pique" trong khung minh họa (`PlatformHome.tsx:236,259,350`). | 200, 0 lỗi console (cả 1440 và 390) |
| `/about`, `/help` | Đọc giới thiệu, tìm hướng dẫn | Cuộn | "Danh sách cửa hàng" viết hoa giữa câu (`help/page.tsx:94`) | 200, 0 lỗi |
| `/shops` | Tìm một cửa hàng để mua | Cuộn danh sách 15 cửa hàng | Có "Kho Đại Lý NexusMart" (cửa hàng catalog dùng để kiểm thử). Website của nó chạy được, mô tả SEO ghi "…phục vụ tìm kiếm và **kiểm thử** trên NexusMart." (`tools/seed/seed.mjs:419-425`, phiên 6) | 200, 0 lỗi |
| `/login` | Người bán hoặc quản trị đăng nhập | Nhập sai mật khẩu, sai email, để trống, đúng | Báo lỗi đúng sự thật: "Email hoặc mật khẩu chưa đúng." (401). Nhãn "Vai trò sử dụng" (`PlatformAuthFrame.tsx:111`) khó hiểu. Kiểm tra ở trình duyệt "Mật khẩu cần tối thiểu 6 ký tự" (`AuthForms.tsx:215`), trong khi lúc đăng ký đòi 8 | 401 đúng, 0 lỗi console |
| `/register` | Mở cửa hàng | Email đã có, mật khẩu yếu, nhập lại không khớp | 409 "Địa chỉ email này đã được đăng ký. Vui lòng đăng nhập hoặc dùng email khác." (tốt). Nhãn "Mật khẩu (≥ 8 ký tự)" dùng ký hiệu toán (`AuthForms.tsx:957`). Phụ đề "Mở cửa hàng mang tên riêng miễn phí, tồn kho cập nhật theo thời gian thực." (`PlatformAuthFrame.tsx:35`) ghép hai ý không liên quan | 409 đúng |
| `/forgot-password`, `/reset-password` | Lấy lại mật khẩu | Email không tồn tại, mã sai | Câu trả lời trung tính, không để lộ email nào đã đăng ký (tốt). Lại dùng "chúng tôi" (`AuthForms.tsx:1166`), lệch với giọng còn lại | 200 / 400 đúng |
| 404 | Lạc đường | `/khong-ton-tai-abc` | Ổn | 1 lỗi console, chính là request 404 |

## 2. Luồng người mua trên website cửa hàng (xem câu báo lỗi và thông báo)

Đăng ký ở `bach-dang` (390 px) → mã OTP email → đăng nhập → xác thực số điện thoại → đặt hàng COD → hủy đơn.

- **Đăng ký:** phụ đề bước OTP "Xác thực email một lần tại Xưởng Dệt Bạch Đằng." (`register/page.tsx:57`) đọc gượng. Mở bước OTP từ nút "Nhập mã xác thực email" ở trang đăng nhập thì thấy tiêu đề "Tạo tài khoản" và câu "Mã … đang được gửi tới …", dù lúc đó không có mã mới nào được gửi. Xác thực xong bị đưa về `/login`, phải đăng nhập lại.
- **Câu báo lỗi đúng sự thật (đạt):** OTP sai → 400 "Mã xác thực không đúng hoặc đã hết hạn. Vui lòng kiểm tra lại email hoặc yêu cầu gửi mã mới." Đăng nhập khi chưa xác thực → 409 "Tài khoản chưa xác thực email…", kèm nút gửi lại. Đặt COD khi chưa xác thực số điện thoại → "Vui lòng xác minh số điện thoại trong mục Tài khoản trước khi đặt hàng thanh toán khi nhận hàng (COD)."
- **Ô nhập địa chỉ:** placeholder trông như dữ liệu thật ("Nguyễn Minh Quân", "0912 486 305", "Số 248 Võ Văn Tần"). Thuộc phiên 4.
- **Hủy đơn:** chọn lý do ngay trên trang rồi bấm "Xác nhận hủy đơn hàng" (không có hộp thoại). Đúng trạng thái.

## 3. Email và thông báo theo sự kiện (Mailpit + outbox + NATS)

Đối chiếu backend cho đơn `NM-20261212-B2CA4F0A`: `order_db` ghi `CANCELLED`/COD/lý do. Outbox có `order.created`, `order.confirmed`, `order.cancelled`, đều đã phát (attempts=1). Notification đã xử lý. `NEXUSMART_DLQ` đứng ở 300, lần cuối 08:05:05Z, do e2e cố ý bơm event hỏng. `dead_letter_events` của notification = 150, cũng do e2e bơm.

| Sự kiện | Người mua nhận | Người bán nhận | Nhận xét |
|---|---|---|---|
| Đặt COD | **2 email cùng giây**: "NexusMart - Đã đặt đơn hàng X (thanh toán khi nhận hàng)" và "NexusMart - Xác nhận đơn hàng X", kèm 2 thông báo trong ứng dụng | "NexusMart - Đơn hàng mới X", không có liên kết | Shopify gửi 1 email "Đã xác nhận đơn hàng #…", có nút "Xem đơn hàng" cho cả hai phía (`shopify-tan-mat.md`) |
| Đặt VietQR rồi thanh toán | **3 email**: Đã đặt, Đã thanh toán, Xác nhận | 1 | |
| VietQR hết hạn | 2 email: "Hết hạn thanh toán" và "Hủy đơn hàng", cả hai có nút "Mua lại" | 1 | Một sự việc mà gửi hai thư |
| Hủy đơn | "NexusMart - Hủy đơn hàng X" | "NexusMart - Đơn hàng X đã hủy", thân thư "…của cửa hàng đã hủy" | Đúng người nhận |
| Giao xong đơn COD | 2 thư: "Đơn hàng X đã giao thành công" và "Đã thu tiền đơn hàng X (473.500₫)" | – | Một sự việc mà gửi hai thư (`mailpit-tra-hang-trung.png`) |
| Trả hàng (cả luồng) | khoảng 8 email | khoảng 6 email | **Trùng y hệt**: "Chấp nhận trả hàng đơn X" ×2 (người mua) và "Chờ hàng trả về đơn X" ×2 (người bán), cách nhau ~40 ms. Vẫn tái hiện lúc 14:34:55Z |
| Đăng ký ở website cửa hàng | Email OTP "Cảm ơn bạn đã đăng ký tài khoản tại **NexusMart**" | – | Khách đăng ký ở Xưởng Dệt Bạch Đằng mà thư lại nói NexusMart |

Câu chữ chung của email: mọi chủ đề đều mở đầu "NexusMart - ", trừ "Mật khẩu tài khoản NexusMart đã được thay đổi" (`mailer.go:198`). Người gửi là `no-reply@nexusmart.local`, không có tên hiển thị. Chỉ có bản chữ thuần, email gửi người bán không có liên kết. "Lý do:" dùng cho cả những chỗ không phải lý do ("Lý do: Đã tạo phiếu vận đơn trả hàng"). Thiếu dấu chấm: "Lý do: Quá thời hạn thanh toán Bạn có thể…". Thiếu chữ: "Đơn hàng X đã xác nhận" (đúng ra "đã được xác nhận"). Người mua được báo hàng "đã hoàn về kho". Lời cảm ơn "Cảm ơn bạn đã mua sắm tại NexusMart." (`notification.go:1915`). Email OTP ngân hàng in mã "Ngân hàng: TCB" thay vì tên ngân hàng.

## 4. Kênh Người Bán và Trang quản trị (chỉ dò chữ)

Đã mở 23 trang người bán và 12 trang quản trị ở cả hai khung (`p5-seller-*`, `p5-admin-*`). Không có chữ tiếng Anh trên giao diện, trừ dữ liệu do e2e tạo (tên mã giảm giá và Flash Sale thử, `GPKD-UCB21-PENDING`). Ở 390 px, trang quản trị gọi `/api/admin/shops/names?ids=…` dồn dập rồi dính 429. Khi đó trang hiện tiêu đề **"Không thể xác minh phiên quản trị"** với thân "Bạn thao tác quá nhanh…" (`(admin)/layout.tsx:39`, `admin/page.tsx:43`, `admin/shops/page.tsx:42`, `admin/sites/page.tsx:26`, `admin/settings/page.tsx:35`). Tiêu đề nói sai nguyên nhân. Một phần 429 là do tôi dò quá nhanh, cần thử lại với tốc độ bình thường.

## 5. Số liệu nền

- Hai lệnh `rg` gốc (`t-text.md`): web/src rg1=472, rg2=40; services rg1=604, rg2=2. Sau khi lọc tay thì **0** vi phạm trên web. Ở services có **1** vi phạm: `services/assistant/internal/service/chat.go:32` "Xin lỗi… Bạn vui lòng…" (phiên 2). Chi tiết ở `kiem-ke-chu.md` §A.
- Regex đã lọc (bỏ chữ con, giữ ranh giới chữ) để đo lại sau bước 5: `(?<![\p{L}])((?i:gian hàng|site riêng|…|phí ship)|Flash sale|Freeship)(?![\p{L}])`, bản đầy đủ ghi ở `de-xuat.md` §6.
- Theo glossary và giọng văn: 153 chỗ vi phạm, 191 chuỗi tiếng Anh/enum/mã lỗi có thể hiện ra UI, 31 chuỗi tiếng Anh trong payload 200 OK (`kiem-ke-chu.md` §B–C).

## 6. Lỗi

Mức độ: **P0** sai sự thật hoặc mất thông báo, **P1** báo sai nguyên nhân hoặc gửi trùng, **P2** gây khó hiểu.

| # | Tái hiện | Mong đợi | Thực tế | Nghi ở | Mức | Kiểm bằng | Phiên |
|---|---|---|---|---|---|---|---|
| L1 | Người bán đồng ý trả hàng, hệ thống tự tạo phiếu vận đơn trả hàng | Mỗi bên 1 thư, thư người mua có mã vận đơn | Người mua nhận "Chấp nhận trả hàng đơn X" ×2: thư sau giống thư trước, chỉ thêm "Mã vận đơn trả hàng: MOCK-…" và "Lý do: Đã tạo phiếu vận đơn trả hàng.". Người bán nhận "Chờ hàng trả về đơn X" ×2 | Order phát `order.return_updated` lần hai với `AWAITING_SHIPMENT→AWAITING_SHIPMENT` khi tạo phiếu (`services/order/internal/store/postgres_returns.go:677`; outbox 14:34:55.820 và .868). Notification coi cả hai là "đã chấp nhận" (`notification.go:2948-2958`) | P1 | Chạy thật + Mailpit + outbox | 6 (order) / 5 (notification) |
| L2 | Đặt COD / VietQR | 1 email xác nhận đơn | COD: 2 email cùng giây; VietQR: 3; hết hạn thanh toán: 2 | `notification.go:1543` (`order.created`) và `:1603` (`order.confirmed`) đều gửi email người mua | P1 | Chạy thật + Mailpit | 5 |
| L3 | Đăng ký ở website cửa hàng | Thư mang tên cửa hàng, thông báo trong ứng dụng mất đi sau khi đã xác thực | Thư OTP: "Cảm ơn bạn đã đăng ký tài khoản tại NexusMart" (`mailer.go:134`). Thông báo trong ứng dụng "Chào mừng đến với NexusMart… Vui lòng kiểm tra email để nhập mã xác thực OTP" vẫn còn sau khi xác thực, liên kết tới `/register` (`notification.go:858-859`) | Mẫu email/thông báo | P1 | Chạy thật | 5 |
| L4 | Yêu cầu mã OTP đổi email quá giới hạn (429, "too many email otp requests", `services/user/internal/service/sessions_email.go:359`) | "Bạn đã yêu cầu mã quá nhiều lần…" | Câu về **OTP tài khoản ngân hàng** | `error-map.ts:483-488` khớp chữ "otp" rồi trả câu ngân hàng, đè lên câu riêng của route `api/users/me/email/otp` | P1 | Đọc code, chưa chạy | chưa có chủ (`lib/server`) |
| L5 | Tải ảnh sai định dạng (415) hoặc quá lớn (413) | "Định dạng ảnh không hỗ trợ…" / "Ảnh vượt quá dung lượng…" | 415 thành 503 "dịch vụ tạm gián đoạn". 413 ra câu chung "Không thể xử lý yêu cầu…" | `errors.ts` `kindFromStatus` không có 415. `errorResponse` dùng `e.safeMessage` trước `SAFE_MESSAGES[kind]` | P1 | Đọc code | chưa có chủ |
| L6 | Cửa hàng bị tạm khóa tải ảnh lên (409 `SHOP_SUSPENDED`) | Báo cửa hàng đang bị tạm khóa | 503 "dịch vụ tạm gián đoạn" | `web/src/app/api/seller/media/route.ts:135` chỉ giữ 400/401/403/413/415/429 | P1 | Đọc code | 3 |
| L7 | Trang quản trị dính 429 | Tiêu đề nói "thao tác quá nhanh" | Tiêu đề "Không thể xác minh phiên quản trị" | 5 file `(admin)` nêu ở §4 | P2 | Chạy thật (một phần do tôi dò nhanh) | 6 |
| L8 | Đối soát VietQR chọn hoàn tiền | "Đang hoàn tiền", đến khi chuyển xong mới báo "Đã hoàn tiền" | Báo "Đã hoàn tiền X…" ngay (`notification.go:2420-2432`). Theo agy, khi tiền thật sự chuyển (`refund_settled`) thì gửi thêm email thứ hai | Payment phát `reconciliation.resolved` lúc refund còn `pending` (`payment/src/service.rs:7742-7801`, agy) | P0 nếu đúng | Chuỗi chữ đã đọc; trạng thái `pending` chưa chạy lại | 5 (chữ) + 6 (payment) |
| L9 | Khiếu nại trả hàng chuyển `ESCALATED`; hội thoại chuyển cho người hỗ trợ mà chưa ai nhận | Quản trị viên được báo | Chỉ người mua và người bán được báo "đã chuyển tới quản trị viên" | `notification.go:3039-3052` (agy) | P1 | Đọc code (agy), chưa chạy | 6 |
| L10 | Thông báo mã giảm giá sắp hết hạn | Liên kết mở đúng website cửa hàng | Liên kết tương đối `/account?tab=vouchers` (`notification.go:1532`). Mở trên host gốc thì 404 | Mẫu thông báo | P2 | Đọc code | 5 |

Các mục agy báo mà tôi **chưa kiểm**, chuyển phiên 6 kiểm trước khi sửa: Web Push bị bỏ khi SMTP thử lại (`notification.go:498`); `FLASH_SALE_QUEUE_FULL` hiện thành "thao tác quá nhanh"; `BUYER_BLOCKED_BY_SHOP` thiếu ở route chat của người mua; `REFUND_EXCEEDS_PAID` không bao giờ khớp qua gRPC; `CART_LIMIT_EXCEEDED`, `VOUCHER_NEW_USER_ONLY`, `INVALID_PRICE` bị che bằng câu chung (`kiem-ke-loi-thong-bao.md` §1).
