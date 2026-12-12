# Swarm `thu`: thư và thông báo trong ứng dụng (`services/notification`)

Đọc `common.md` cùng thư mục trước.

## Được sửa

`services/notification/**`, gồm code, mẫu thư và test của module này.

**Không** sửa `services/order`, `services/payment`, `tests/e2e`, `proto/` và mọi thứ ngoài `services/notification`. Có thể đọc chúng để hiểu payload.

## Việc cần làm

### L2: một sự việc, một thư (chủ dự án đã duyệt)

Áp cho thư **và** thông báo trong ứng dụng của **người mua**. Web Push đi theo thông báo trong ứng dụng như hiện nay. Thư và thông báo của người bán giữ nguyên số lượng.

| Sự việc | Bây giờ (đã thấy trong Mailpit) | Sau khi sửa |
|---|---|---|
| Đặt COD | `order.created` gửi "Đã đặt đơn hàng X (thanh toán khi nhận hàng)" **và** `order.confirmed` gửi "Xác nhận đơn hàng X" trong cùng một giây | Chỉ `order.confirmed` gửi, tiêu đề "Đã xác nhận đơn hàng X". `order.created` của đơn COD không gửi gì cho người mua |
| Đặt VietQR/ZaloPay rồi thanh toán | 3 thư: Đã đặt, Đã thanh toán, Xác nhận | 2 thư. `order.created` gửi "Chờ thanh toán đơn hàng X" (số tiền, hạn thanh toán nếu payload có, liên kết tới đơn). `order.confirmed` gửi "Đã xác nhận đơn hàng X" và nói đã thanh toán số tiền. `payment.succeeded` của chính thanh toán đó không gửi gì cho người mua |
| Hết hạn thanh toán | `payment.expired` gửi "Hết hạn thanh toán" **và** `order.cancelled` gửi "Hủy đơn hàng", cả hai có "Mua lại" | Một thư: giữ thư của `order.cancelled` (lý do quá hạn, liên kết "Mua lại"). `payment.expired` không gửi cho người mua |
| Giao xong đơn COD | "Đơn hàng X đã giao thành công" **và** "Đã thu tiền đơn hàng X (…)" | Người mua chỉ nhận thư "đã giao". Nếu thư "Đã thu tiền" đang gửi người bán thì giữ |

Trước khi bỏ một thư, rà mọi trường hợp event đó có thể đến: thanh toán lại, đổi phương thức, đơn nhiều cửa hàng (`checkout_group_id`), thanh toán thành công sau khi đơn đã hủy. Nếu một trường hợp mà thư đó là thông báo **duy nhất** cho người mua thì giữ thư cho trường hợp ấy. Trong báo cáo, liệt kê bảng event → người nhận → thư/thông báo trước và sau khi sửa.

### L1: thư trả hàng gửi đôi (sửa dự phòng phía notification)

Khi cửa hàng chấp nhận trả hàng, order phát `order.return_updated` hai lần: lần một `PENDING→AWAITING_SHIPMENT`; lần hai `AWAITING_SHIPMENT→AWAITING_SHIPMENT`, có `return_tracking_code`, `reason` = "Đã tạo phiếu vận đơn trả hàng." (`services/order/internal/store/postgres_returns.go:677`). Hiện cả hai lần đều gửi thư "Chấp nhận trả hàng" (`notification.go:2942-2958`).

Sửa: event có `status == previous_status == "AWAITING_SHIPMENT"` và có mã vận đơn thì gửi **người mua** đúng một thư và một thông báo riêng: tiêu đề "Mã vận đơn trả hàng đơn X" (đổi hàng thì "Mã vận đơn đổi hàng đơn X"). Thân thư có mã vận đơn, hạn gửi hàng nếu có, liên kết tới đơn. Người bán **không** nhận gì từ event này. Các event cùng trạng thái khác giữ nguyên hành vi. **Không** bỏ hàng loạt mọi event có `status == previous_status`.

### L3: đăng ký ở website cửa hàng

- `internal/mailer/mailer.go:134` "Cảm ơn bạn đã đăng ký tài khoản tại NexusMart." Nếu payload `user.registered` hoặc mã OTP có tên cửa hàng/website thì dùng tên đó. Không có thì viết "Cảm ơn bạn đã đăng ký tài khoản." Không sửa service khác để thêm trường.
- `notification.go:858-859`: thông báo trong ứng dụng "Chào mừng đến với NexusMart / … Vui lòng kiểm tra email để nhập mã xác thực OTP." trỏ tới `/register`. Người dùng chỉ thấy thông báo này **sau khi** đã xác thực, nên đổi thành tiêu đề "Đã tạo tài khoản", thân "Tài khoản của bạn đã được tạo.", bỏ liên kết `/register`.

### L8: chữ hoàn tiền ở đối soát

`payment.reconciliation.resolved` với `action=REFUND` (`notification.go:2420-2459`) báo "Đã hoàn tiền …". Đọc `services/payment/src/service.rs` (khoảng `7742-7801` và `5408`, chỉ đọc) để trả lời hai câu: (a) lúc phát event này, khoản hoàn ở trạng thái gì; (b) khi tiền chuyển xong, có `payment.refund_settled` cho **chính** khoản đó không, và notification gửi gì.

- (a) là `pending` và (b) là có: đổi chữ ở event đối soát thành "Đang hoàn tiền X cho đơn hàng Y". Chỉ `refund_settled` mới viết "Đã hoàn tiền".
- Không đúng như trên: không sửa, ghi bằng chứng vào báo cáo.

### L10: liên kết thông báo mã giảm giá sắp hết hạn

`notification.go:1532` dùng link tương đối `/account?tab=vouchers`. Mã của một cửa hàng thì dựng link tuyệt đối tới website cửa hàng bằng `sitelink.go` (giống cách `resolveOrderURL` làm). Không xác định được website thì để trống link, không để link tương đối.

### C1: tên người gửi và tiêu đề (chủ dự án đã duyệt)

- **Thư người mua** về đơn hàng, thanh toán, vận chuyển, trả hàng/hoàn tiền: tên hiển thị người gửi là **tên cửa hàng** (bảng `shop_owners.shop_name` mà notification đã lưu, hoặc tên lấy cùng chỗ với link website). Địa chỉ gửi giữ như cấu hình. Dựng header bằng `net/mail` (`mail.Address{Name, Address}.String()`) để mã hoá tiếng Việt đúng chuẩn. Làm sạch CR/LF. Không có tên thì dùng "NexusMart".
- **Mọi thư về đơn hàng** (người mua và người bán): bỏ tiền tố `"NexusMart - "` ở tiêu đề. Thư người bán và quản trị: tên hiển thị người gửi là "NexusMart".
- **Thư tài khoản** (OTP, đặt lại hoặc đổi mật khẩu, đổi email, OTP tài khoản ngân hàng): giữ tiêu đề và tên gửi như hiện nay, chỉ sửa giọng văn (C7).
- Không thêm dòng tên cửa hàng vào đầu thân thư. Tên người gửi là đủ.

### C2: liên kết trong thư người bán

Mọi thư gửi người bán có đúng một liên kết tuyệt đối dựng từ `WEB_BASE_URL`: đơn hàng tới `/seller/orders/<order_id>`, trả hàng tới `/seller/returns`. Route có thật: `web/src/app/(seller)/seller/orders/[id]`, `web/src/app/(seller)/seller/returns`. Thư không gắn với đơn nào thì dẫn tới trang liên quan nhất trong `/seller`.

### C3: thư hoàn tiền

Thư hoàn tiền (`payment.refunded`, `payment.refund_settled`, trả hàng `REFUNDED`) phải nêu số tiền và phương thức nhận tiền **nếu payload có**. Không bịa thời gian tiền về.

### C6, C7, C8: câu chữ trong thư và thông báo (cả người mua lẫn người bán)

- Luồng trả hàng gọi là "yêu cầu trả hàng/hoàn tiền" (glossary). Nói về tiền thì dùng "hoàn tiền". Không viết lặp kiểu "trả hàng/hoàn tiền … hoàn tiền" trong cùng một câu.
- Với người bán, chủ thể là "cửa hàng". Không dùng "bạn"/"của bạn" (`notification.go:2995`, `:3014`, và mọi chỗ cùng kiểu).
- "Lý do:" chỉ dùng cho lý do do người dùng chọn hoặc nhập, và lý do hủy đơn. Ghi chú hệ thống (ví dụ "Đã tạo phiếu vận đơn trả hàng.", "Đồng ý nhận lại hàng", câu tiếng Anh như "Seller confirmed…") không được in sau "Lý do:". Sau lý do phải có dấu chấm (hiện có chỗ ra "Lý do: Quá thời hạn thanh toán Bạn có thể…").
- "Đơn hàng X đã xác nhận" đổi thành "đã được xác nhận". Người mua không đọc câu "đã hoàn về kho"; viết theo góc nhìn người mua.
- "Cảm ơn bạn đã mua sắm tại NexusMart." (`notification.go:1915`) đổi thành tên cửa hàng.
- "Nếu không phải bạn, hãy đặt lại mật khẩu ngay" (`mailer.go:189`, `notification.go:2510`) đổi thành "Nếu không phải bạn thực hiện, vui lòng đặt lại mật khẩu ngay".
- Ngày giờ trong thư: định dạng `15:04, 02/01/2006` (giống web), bỏ "(GMT+7)" (`notification.go:3776`, `mailer.go:310`).
- Thuật ngữ theo glossary: "đặt đơn" thành "đặt hàng", "Xu thưởng" thành "xu thưởng", "ví điện tử ZaloPay" thành "Ví ZaloPay".

## Ràng buộc với e2e (thư mục `tests/e2e` thuộc phiên 6, không sửa)

Với mỗi tiêu đề hoặc câu bạn đổi, `rg` trong `tests/e2e` xem có test nào tìm cụm đó không. Giữ các cụm e2e đang khẳng định: mã `NM-…` trong tiêu đề, "Tạo vận đơn thất bại", "in lại phiếu vận đơn", "địa chỉ"; mã OTP 6 chữ số và `reset_token` trong thân thư phải giữ dạng regex đang tìm. Bắt buộc phải đổi một cụm e2e đang tìm thì liệt kê test, dòng và cụm mới trong báo cáo, để manager chuyển cho phiên 6.

## Kiểm (chạy trong `services/notification`)

```bash
export PATH="$HOME/.local/bin:$HOME/go/bin:$PATH"
cd services/notification
go test -race -count=1 ./internal/mailer/ ./internal/service/   # chạy từng gói; quá 2 phút thì chạy theo -run
golangci-lint run ./...
gofmt -l <các file đã sửa>
```
