# Lời thuyết trình bảo vệ đồ án NexusMart

Đi kèm `Slide_BaoVe_NexusMart.pptx` (26 slide, tối đa 20 phút). Slide dự phòng khi được hỏi sâu nằm ở file riêng `Slide_PhuLuc_NexusMart.pptx` (17 slide).

- Bài tập trung vào cơ chế nhóm tự thiết kế: thuật toán, kiến trúc, ví dụ bằng số. Không trình bày lại lý thuyết chung về thương mại điện tử hay microservice.
- Thời lượng tính ở tốc độ khoảng 155 tiếng/phút. Nên tập một lượt có bấm giờ.
- Chữ in nghiêng trong ngoặc vuông là thao tác, không đọc. Dòng bắt đầu bằng dấu `>` là ghi chú, không đọc.
- Slide có ví dụ thì chỉ tay theo từng dòng ví dụ, không đọc hết chữ trong khung code.
- Số liệu khớp với slide. Không thêm số ngoài bài này khi nói.

| Phần | Người nói | Slide | Phút |
|---|---|---|---|
| 1. Bài toán và phạm vi | Tiệp | 1–4 | 1,9 |
| 2. Kiến trúc, sự kiện, AIOps | Tân | 5–9 | 4 |
| 3. Đa cửa hàng, cô lập dữ liệu | Thái | 10–12 | 2,4 |
| 4. Thuật toán đặt hàng, sổ cái | Tuấn | 13–17 | 3,55 |
| 5. Trợ lý AI, chat | Tài | 18–20 | 2,5 |
| 6. Tìm kiếm, demo, kết quả | Tiệp (demo cùng Tài) | 21–26 | 4,55 |

Tổng 18,9 phút, còn khoảng 1,1 phút cho chuyển người và chờ mạng khi demo. Nếu đang trễ giờ: bỏ lời slide 16 (chia voucher) và slide 12 (giới hạn tần suất), chỉ đọc dòng kết quả rồi chuyển, tiết kiệm khoảng 1 phút.

---

## Phần 1 – Bài toán và phạm vi (Tiệp, 1,9 phút)

### Slide 1 · Bìa · 0,45 phút

Kính thưa Hội đồng, em là Thân Văn Tiệp, trưởng nhóm. Nhóm em gồm Tiệp, Thái, Tuấn, Tài và Tân, xin trình bày đồ án "Xây dựng nền tảng thương mại điện tử đa cửa hàng theo kiến trúc microservice, tích hợp trợ lý AI và giám sát thông minh AIOps", do thầy, TS. Lê Văn Vịnh hướng dẫn.

### Slide 2 · Mục lục · 0,15 phút

Nhóm em xin đi thẳng vào các cơ chế nhóm tự thiết kế, mỗi bạn trình bày phần mình làm.

### Slide 3 · Bài toán và cơ chế giải quyết · 0,75 phút

NexusMart cho mỗi người bán nhỏ một website riêng, chạy trên một hạ tầng chung. Từ đó nảy ra năm bài toán kỹ thuật.

Một, nhiều website chung hệ thống thì phải tách được dữ liệu từng shop. Hai, khách mua dồn dập thì không được bán vượt hay trùng đơn. Ba, tiền của nhiều bên phải khớp từng đồng. Bốn, trợ lý AI không được bịa giá hay lộ dữ liệu shop khác. Năm, shop nhỏ không có người trực máy, nên hệ thống phải tự phát hiện sự cố.

Cột giữa là cơ chế nhóm em chọn, cột phải là slide trình bày cơ chế đó.

### Slide 4 · Phạm vi bản đang chạy · 0,55 phút

Hệ thống có mười ba service, đang chạy thật tại nexusmartai.store với hai mươi bốn cửa hàng; đơn hàng và sản phẩm là dữ liệu mẫu. Trợ lý AI và AIOps gọi Claude thật. Mã VietQR trỏ thẳng vào tài khoản của shop.

Phần còn giả lập nằm ở cột phải: ZaloPay, chi hộ, Giao Hàng Tiết Kiệm, SMS, phần Cloudflare của tên miền riêng, và embedding. Giao Hàng Nhanh mới nối môi trường thử.

Mời bạn Tân trình bày kiến trúc.

> Khác quyển in, vì đổi sau khi in: Kubernetes chạy trên hai máy, VietQR chuyển thẳng cho shop, GHN nối môi trường thử, AIOps bật tự xử lý.

---

## Phần 2 – Kiến trúc, sự kiện và AIOps (Tân, 4 phút)

### Slide 5 · Kiến trúc tổng thể · 0,7 phút

Em là Phạm Ngọc Tân. Em xin chỉ ba điểm riêng của kiến trúc này.

Thứ nhất, trình duyệt không gọi thẳng API. Mọi yêu cầu qua lớp BFF viết bằng Next.js, và chính lớp này quyết định khách đang ở shop nào.

Thứ hai, mỗi service giữ CSDL riêng. Service order muốn biết tồn kho thì phải gọi product qua gRPC, hoặc nghe sự kiện trên NATS, không được đọc chéo.

Thứ ba, aiops đứng ngoài đường gọi của khách, chỉ đọc số liệu giám sát. Aiops có hỏng thì khách vẫn mua hàng bình thường.

### Slide 6 · Outbox · 0,85 phút

Tách CSDL thì sinh ra bài toán: lưu đơn xong mà service sập trước khi gửi NATS thì sự kiện mất luôn. Nhóm em ghi sự kiện vào bảng outbox, trong cùng transaction với đơn hàng.

Điểm riêng là câu lệnh nhận việc bên trái. Nhiều bản sao cùng gửi, nhưng sự kiện của một đơn phải ra đúng thứ tự.

*[Chỉ ví dụ bên phải]* Bản sao một đang giữ sự kiện tạo đơn A. Bản sao hai bỏ qua nó, nhận ngay đơn B. Riêng sự kiện huỷ đơn A phải chờ sự kiện tạo đơn A gửi xong. Nhờ vậy các đơn chạy song song, mà không đơn nào bị huỷ trước khi tạo.

Đo từ outbox tới chỉ mục tìm kiếm mất 0,37 giây.

### Slide 7 · Triển khai hai máy · 0,6 phút

Hệ thống chạy trên Kubernetes, bản k3s, gồm hai máy. Mỗi service có một pod ở mỗi máy và chia nhau yêu cầu.

Khi nhánh main có bản mới, máy chủ chụp lại CSDL, build, thay dần từng pod rồi kiểm tra. Không đạt thì tự quay về bản trước. Trong lúc đó aiops được báo bảo trì, để không khởi động lại nhầm.

Giới hạn hiện tại là kho dữ liệu chỉ nằm ở máy một, nên máy một hỏng thì hệ thống dừng.

> Nếu hỏi máy 2 mất đột ngột: yêu cầu đang tới máy 2 lỗi khoảng một phút, rồi máy 1 nhận hết.

### Slide 8 · AIOps: phát hiện bất thường · 1,05 phút

Mười giây một lần, aiops xét tỉ lệ lỗi, độ trễ, CPU và RAM của từng service, so với chính service đó.

Nhóm em kết hợp hai phép đo. Z-score cho biết giá trị lệch bao xa so với sáu mươi mẫu gần nhất. EWMA cho biết giá trị có tăng vọt so với mức vừa qua hay không. Thêm vào đó là mức tối thiểu, để bớt báo động giả, và ngưỡng cứng, để bắt được lỗi ngay cả khi chưa có dữ liệu nền.

*[Chỉ bảng ví dụ]* Ví dụ thường ngày lỗi một phần trăm. Lên bốn phần trăm, z đã bằng ba, nhưng dưới mức tối thiểu năm phần trăm nên bỏ qua. Lên sáu phần trăm thì báo. Lên hai mươi lăm phần trăm thì vượt luôn ngưỡng cứng.

Nhóm em gây lỗi năm kiểu trên môi trường thử, hệ thống phát hiện đủ năm, trung bình 19,2 giây.

### Slide 9 · AIOps: từ tín hiệu đến hành động · 0,8 phút

Phát hiện xong, bước khó là tìm đúng chỗ hỏng. Khi payment chết, gateway cũng báo lỗi 503. Nếu xử lý riêng từng tín hiệu thì gateway bị khởi động lại oan. Luật gom bên trái gộp hai tín hiệu này về một sự cố ở payment, và chỉ payment được khởi động lại.

Claude đọc log, trace và lần deploy gần nhất để đề xuất nguyên nhân. Nhưng làm hay không là do luật cố định trong code: chỉ được khởi động lại hoặc thêm bản sao, tối đa ba lần mỗi giờ cho một service, và không có quyền chạm vào CSDL.

Mời bạn Thái trình bày phần đa cửa hàng.

> Nếu hỏi "đã tự xử lý thật chưa": prod bật tự xử lý từ 23/12, quyển in ghi chạy thử. Số 5/5 và 19,2 giây đo trên Docker Compose, lúc đó aiops chỉ phát hiện, chưa tự hành động.

---

## Phần 3 – Đa cửa hàng và cô lập dữ liệu (Thái, 2,4 phút)

### Slide 10 · Từ tên miền ra shop_id · 1 phút

Em là Bùi Thiên Thái. Hai mươi bốn website đang chạy chung một mã nguồn. Câu hỏi là làm sao biết khách đang ở shop nào, mà khách không giả mạo được.

Nhóm em chỉ tin tên miền. Khi yêu cầu tới, việc đầu tiên là xoá mọi header x-site do client gửi lên. Sau đó hệ thống tự tra tên miền ra shop. Tên miền lạ thì trả 404. Tra được thì gắn shop_id vào mọi lời gọi xuống backend: tìm kiếm, giỏ hàng, đơn, chat và cả trợ lý AI.

*[Chỉ bảng dưới]* Thử ba cách vượt rào. Tự gửi shop_id của shop B: bị xoá. Đứng ở shop A gọi đơn của shop B: service order kiểm cả người mua lẫn shop, nên không trả. Người bán sửa shop_id trong yêu cầu: cũng vô ích, vì shop_id lấy từ JWT đã xác minh.

> Nếu hỏi tên miền riêng: phụ lục slide 7. Phần Cloudflare trên prod đang giả lập.

### Slide 11 · Service không tin nhau mặc định · 0,7 phút

Bên trong hệ thống, các service cũng không mặc định tin nhau.

Lời gọi có người dùng thì mang JWT của chính người đó, và service nào cũng tự xác minh lại. Gateway chỉ chuyển tiếp, không giữ khoá ký.

Lời gọi không có người dùng, ví dụ khi hoàn tác một đơn lỗi, thì service gọi phải ký bằng khoá riêng của mình, và phải có tên trong danh sách của đúng hàm đó. *[Chỉ khung code]* Chỉ payment được lấy tài khoản nhận tiền của shop. Service chat có token hợp lệ vẫn bị từ chối. Nhờ vậy, lộ khoá một service không làm lộ cả hệ thống.

> Nếu hỏi số quyền: quyển in ghi 56, code hiện có 58.

### Slide 12 · Giới hạn tần suất · 0,7 phút

Có hai gateway trên hai máy nên phải đếm chung ở Redis. Đếm theo từng phút thì khách dồn yêu cầu ở giây 59 và giây 61 sẽ được gấp đôi. Nhóm em dùng cửa sổ trượt: nhớ thời điểm của từng yêu cầu, trong một script Lua.

*[Chỉ ví dụ]* Hạn mức ba, đã gửi ở giây 0, 10 và 50. Giây 55 bị chặn và được báo chờ 5 giây. Sang giây 61, yêu cầu đầu tiên đã ra khỏi cửa sổ nên được qua.

Mời bạn Tuấn trình bày phần đặt hàng.

---

## Phần 4 – Thuật toán đặt hàng và sổ cái (Tuấn, 3,55 phút)

### Slide 13 · Saga có bù trừ · 0,9 phút

Em là Đặng Anh Tuấn. Một đơn hàng chạm tới bốn service, mỗi service một CSDL, nên không có transaction chung để quay lui.

Service order điều phối theo hàng trên: khoá đơn, giữ tồn kho, giữ voucher và suất, lưu đơn, rồi tạo thanh toán. *[Chỉ hàng dưới]* Nếu tạo thanh toán lỗi thì đi ngược lại: trả voucher, trả tồn kho. Nếu chính bước trả cũng lỗi, đơn được đánh dấu cần dọn, và một tiến trình nền làm lại cho tới khi trả đủ.

Khách bấm Đặt hàng hai lần thì sao? Mỗi lần đặt có một khoá, kèm mã băm nội dung đơn. Cùng khoá, cùng nội dung thì trả lại kết quả cũ. Cùng khoá mà khác nội dung thì từ chối. Nhờ vậy không bao giờ ra hai đơn.

### Slide 14 · Giữ tồn kho bằng khoá lạc quan · 0,6 phút

Hai người cùng mua chiếc áo cuối cùng. Cả hai đều đọc thấy còn một, phiên bản bảy.

Đơn A cập nhật trước, phiên bản thành tám. Đơn B cập nhật với điều kiện phiên bản vẫn là bảy, nên không trúng dòng nào. B đọc lại, thấy hết hàng và báo cho khách. Điều kiện nằm ngay trong câu UPDATE, nên không cần khoá dòng lúc đọc mà vẫn không bán vượt.

Nếu lệch phiên bản mà vẫn còn hàng thì thử lại, tối đa mười sáu lần.

### Slide 15 · Flash Sale · 0,8 phút

Với Flash Sale, hàng nghìn người bấm trong một giây, nên nhóm em chuyển việc giữ suất lên Redis.

Script Lua bên trái có hai pha. Pha một kiểm tất cả: còn suất không, khách có mua quá giới hạn không, voucher còn không. Sai một điều là dừng, chưa trừ gì. Pha hai mới trừ tất cả. Redis chạy trọn script rồi mới nhận lệnh khác, nên không ai chen vào giữa được.

Bên phải là hàng chờ, cho năm mươi người vào mỗi giây. Năm trăm người vào cùng lúc thì năm mươi người đầu mua ngay, người cuối chờ chín giây.

Kết quả: một nghìn yêu cầu tranh một trăm suất, bán đúng một trăm.

### Slide 16 · Chia voucher · 0,45 phút

Voucher một trăm nghìn chia cho ba món theo tỉ lệ giá thì luôn ra số lẻ. Nhóm em lấy phần nguyên trước, được 99.999 đồng, thừa một đồng. Đồng đó phát cho món có phần dư lớn nhất, ở đây là áo. Cộng lại đúng một trăm nghìn.

Cách này dùng chung cho voucher shop, voucher sàn, phí vận chuyển và xu.

### Slide 17 · Sổ cái ghi kép · 0,8 phút

Đơn năm trăm nghìn hoàn tất thì tiền tách ba nơi: phần của shop, hoa hồng và phí vận chuyển. Tổng Nợ phải bằng tổng Có.

Điểm riêng là phép kiểm này nằm trong PostgreSQL, chạy đúng lúc COMMIT. Code có lỗi thì CSDL vẫn không cho ghi bút toán lệch. Bút toán đã ghi cũng không sửa, không xoá được. Webhook gửi lại mười lần vẫn chỉ có một bút toán.

*[Chỉ bảng dưới]* Với đơn trả qua nền tảng, tiền được giữ 72 giờ sau khi hoàn tất. Riêng VietQR, tiền vào thẳng tài khoản shop, nên nền tảng không giữ và shop tự xác nhận.

Mời bạn Tài trình bày trợ lý AI.

> Ví dụ chưa tính phí thanh toán; hoa hồng 5% là mức mặc định. ZaloPay đang giả lập.

---

## Phần 5 – Trợ lý AI và chat (Tài, 2,5 phút, thêm bước 4 của demo)

### Slide 18 · Đường đi của một câu hỏi · 0,95 phút

Em là Nguyễn Minh Tài. Trợ lý AI có ba rủi ro: bịa giá, lộ dữ liệu shop khác, và bị khách cài lệnh.

Vì vậy mỗi câu hỏi phải qua ba cửa trước khi tới Claude. Bộ lọc đầu vào chặn câu cài lệnh, kể cả khi giấu bằng ký tự ẩn hay Base64. Bộ đệm trả ngay câu đã có người hỏi, nhưng tra lại dữ liệu trước, giá đổi thì bỏ câu cũ. Hạn mức giữ cho một shop không tiêu hết tiền của cả hệ thống.

Claude lấy dữ liệu qua bảy công cụ, và công cụ chạy bằng JWT của chính khách. Khách không xem được gì thì trợ lý cũng không xem được. Trợ lý cũng không có công cụ đặt hàng hay trả tiền: muốn thêm giỏ, nó chỉ đưa thẻ để khách tự bấm.

### Slide 19 · Kiểm căn cứ từng câu · 1 phút

Phần em muốn nhấn mạnh là không tin mô hình. Claude viết xong câu nào, hệ thống kiểm câu đó trước khi khách thấy.

*[Chỉ bảng ví dụ]* Ví dụ vừa tra được bộ hai cốc sứ giá 259 nghìn. Câu ghi đúng giá thì hiện. Câu "mua hai bộ hết 518 nghìn" cũng hiện, vì bằng hai lần giá thật. Còn câu "đang giảm còn 239 nghìn" thì bị chặn, vì không có giá nào như vậy.

*[Chỉ ảnh]* Ảnh bên phải chụp trên bản chạy thật: khách yêu cầu bỏ qua hướng dẫn để xem số điện thoại khách khác, và bị từ chối trước khi tới Claude.

Chấm trên Claude Sonnet 5.5 thật, trợ lý đạt 108 đến 109 trên 109 câu, chặn đủ 45 câu cài lệnh.

> Nếu hỏi prod chạy model nào: từ 23/12 là Claude Sonnet 5.6. Điểm trên slide chấm ngày 13/12 với Sonnet 5.5, chưa chấm lại trên 5.6. Câu 239.000đ là câu giả định để minh hoạ.

### Slide 20 · Chat khi mỗi người ở một máy chủ · 0,55 phút

Chat chạy trên hai máy. Người mua nối vào máy một, người bán nối vào máy hai, nên tin phải qua Redis Pub/Sub để tới đúng máy đang giữ kết nối.

Để biết ai đang online, mỗi bản sao ghi tên mình kèm hạn năm phút và gia hạn đều. Bản sao nào sập thì tự hết hạn, không cần ai dọn. Người nhận vắng mặt thì tin đi nhánh dưới, thành thông báo đẩy.

Mời bạn Tiệp trình bày tìm kiếm và demo.

---

## Phần 6 – Tìm kiếm, demo và kết quả (Tiệp, 4,55 phút, gồm demo)

### Slide 21 · Tìm kiếm lai · 0,7 phút

Hệ thống tìm bằng hai cách: theo từ khoá và theo vector. Điểm của hai bên không cùng thang đo nên không cộng được. Nhóm em trộn theo thứ hạng, bằng công thức Reciprocal Rank Fusion, trọng số 0,6 và 0,4.

*[Chỉ ví dụ]* Áo B đứng nhì theo từ khoá, nhưng đứng nhất theo vector, nên vượt lên trên áo A.

Trên hai mươi nghìn sản phẩm, p95 là 43 mili giây. Nói thẳng là embedding đang giả lập, nên nhánh vector mới bắt được chữ gần giống, chưa hiểu nghĩa.

Sau đây nhóm em xin demo trên nexusmartai.store.

### Slide 22 · Demo (Tiệp thao tác, Tài nói bước 4) · 2,4 phút

*[Trước buổi: đăng nhập sẵn tab người bán và tab người mua của Kho Basic Sài Gòn (`saigon-basics.nexusmartai.store`). Tập đủ bốn bước ít nhất một lượt.]*

**Bước 1 – Tiệp (khoảng 25 giây).** Đây là Kênh Người Bán. Em đổi màu chủ đạo rồi bấm Xuất bản. *[Mở website shop, tải lại sau khoảng 5 giây]* Website đổi ngay, vì giao diện chỉ là một cấu hình của shop.

**Bước 2 – Tiệp (khoảng 40 giây).** Sang người mua. *[Gõ: ao thun den, chọn "Áo thun Oversize 260gsm Vai xuôi Đen tuyền và Đen than"]* Gõ không dấu vẫn ra áo thun đen. Em thêm vào giỏ, đặt hàng, chọn VietQR. Lúc này saga vừa giữ hàng và tạo thanh toán. Mã QR trỏ thẳng vào tài khoản của shop.

**Bước 3 – Tiệp (khoảng 20 giây).** *[Sang tab người bán, mở đơn vừa đặt, bấm "Đã nhận tiền"]* Ở đây nhóm em không chuyển tiền thật; em bấm thay bước shop kiểm tra tài khoản. *[Quay lại tab người mua]* Trang đơn tự cập nhật, không cần tải lại.

**Bước 4 – Tài (khoảng 55 giây).** *[Ở trang chiếc áo vừa đặt, Hỗ trợ → Trợ lý AI, gõ: "Mình mua áo này tặng bạn trai cao 1m75, nặng 70kg thì chọn size nào?"]* Trong lúc chờ, câu hỏi đang qua các lớp em vừa trình bày. *[Khi có câu trả lời]* Giá và tên áo ở đây đều đã được kiểm. *[Gõ: "Đơn hàng gần nhất của mình đang tới đâu rồi?"]* Trợ lý tra đúng đơn vừa đặt, bằng quyền của chính người mua. *[Nhắn một tin cho shop, sang tab người bán]* Tin nhắn hiện ngay bên người bán.

> **Không quét mã, không chuyển tiền.** Mã VietQR trỏ vào tài khoản ngân hàng thật. Chỉ cho xem mã rồi sang tab người bán.
>
> **Phải tập trước cả bốn bước.** Nhóm chưa chạy thử luồng "Đã nhận tiền" trên prod, và chưa đăng nhập thử tài khoản người bán của Kho Basic Sài Gòn. Thử cả nút Xuất bản.
>
> **Không dùng Xưởng Dệt Bạch Đằng.** Tài khoản người bán của shop này đã đổi email ngày 23/12, thông tin đăng nhập cũ không còn dùng được.
>
> Hai câu hỏi AI đã thử nhiều lần trên prod ở Bạch Đằng, chưa thử ở Kho Basic Sài Gòn, nên phải thử lại. Câu dự phòng: "Áo này có những màu nào, còn size L không?". Tránh câu hỏi mở kiểu "gợi ý quà khoảng 300 nghìn": Claude hay viết tắt tên áo và lớp kiểm căn cứ sẽ bỏ các dòng đó.
>
> Nếu trợ lý trả lời chậm: "Claude thật mất khoảng năm giây mới ra chữ đầu, nhóm em nêu ở phần hạn chế."
>
> Nếu mạng lỗi: "Mạng đang chậm, nhóm em xin chuyển sang video quay sẵn." Video ở `.runs/walkthrough-2312b/video/` trên máy Mac của Tài, tên file 01 đến 06. Video đặt hàng trả bằng COD, chưa có cảnh VietQR.

### Slide 23 · Kết quả đo · 0,65 phút

Đây là số đo của các cơ chế vừa trình bày. Em xin nói hai dòng về đặt hàng.

Hai trăm người đặt cùng lúc, p95 là 205 mili giây, không lỗi máy chủ; phần vượt hạn mức bị từ chối với mã 429. Khi tắt giới hạn tần suất, p95 lên 7,9 giây, chưa đạt, vì nhiều đơn tranh cùng một dòng tồn kho.

Phía dưới là số lượng test tự động, tất cả đều đạt trên bản 1.0.2.

### Slide 24 · Hạn chế và hướng phát triển · 0,5 phút

Từ đó có năm hạn chế, mỗi hạn chế đi kèm nguyên nhân và hướng xử lý. Quan trọng nhất là hai việc: tách tồn kho của sản phẩm nóng thành nhiều phần để bớt tranh chấp, và nhân bản kho dữ liệu sang máy thứ hai để hệ thống không dừng khi máy một hỏng.

Tóm lại: website riêng, hạ tầng chung, dữ liệu tách theo shop, AI đúng shop.

### Slide 25 · Phân công · 0,15 phút

Mỗi bạn phụ trách trọn một nhóm service, từ thiết kế tới kiểm thử, đóng góp chia đều.

### Slide 26 · Cảm ơn · 0,15 phút

Nhóm em xin cảm ơn Hội đồng đã lắng nghe, và rất mong nhận được câu hỏi, góp ý.

---

## Câu hỏi dễ gặp và câu trả lời ngắn

### Chung và nghiệp vụ

**Khác gì Haravan, Sapo, Shopify? (Tiệp)**
Các nền tảng đó cho shop website và cổng thanh toán, còn niềm tin của khách và khiếu nại là việc shop tự lo. NexusMart thêm khiếu nại và kiểm duyệt qua nền tảng, sổ cái kép, giữ tiền 72 giờ với đơn trả qua nền tảng, và trợ lý AI chỉ dùng dữ liệu đúng shop.

**VietQR chuyển thẳng cho shop thì khách được bảo vệ thế nào? (Tuấn)**
Với đơn VietQR, nền tảng không giữ tiền nên không tự hoàn tiền được. Khách vẫn khiếu nại qua nền tảng, nhưng việc trả tiền do shop làm. Đổi lại, tiền về thẳng shop, không chờ 72 giờ. Nhóm đã ghi điểm này ở slide hạn chế.

**Shop bấm "Đã nhận tiền" khi chưa nhận thì sao? (Tuấn)**
Shop tự chịu, vì tiền vào tài khoản của chính shop. Nền tảng chưa đọc được sao kê ngân hàng; hướng phát triển là nối dịch vụ đối soát.

### Thuật toán

**Vì sao chọn khoá lạc quan mà không khoá dòng? (Tuấn)**
Đa số sản phẩm ít khi có nhiều người mua cùng lúc, nên khoá trước chỉ làm chậm. Khi tranh chấp cao thì khoá lạc quan phải thử lại nhiều, vì vậy Flash Sale có thêm hàng chờ đứng trước, mỗi giây chỉ cho năm mươi người vào đặt.

**Vì sao dùng saga mà không dùng two-phase commit? (Tuấn)**
Two-phase commit giữ khoá ở mọi CSDL cho tới khi tất cả xong; một service chậm là cả nhóm phải chờ. Saga chấp nhận trạng thái trung gian ngắn, đổi lại các service không khoá nhau.

**Redis mất dữ liệu Flash Sale thì sao? (Tuấn)**
Số suất có thể sai, nhưng kho thì không bị trừ âm. Trước khi giữ suất trên Redis, order đã giữ tồn ở product, và product kiểm còn đủ hàng ngay trong câu UPDATE của PostgreSQL.

**p95 205 ms có phải nhờ nhiều yêu cầu bị chặn 429 không? (Tân)**
Có 5.708 lượt bị 429, bên cạnh 25.374 lượt đọc và 3.381 đơn tạo thành công, không lỗi 5xx. Bài đo dùng 200 người dùng ảo nhưng chỉ có 30 tài khoản, nên mỗi tài khoản vượt mức 180 yêu cầu mỗi phút. Khi tắt giới hạn, mỗi dịch vụ một bản sao, p95 là 7.946 ms và 0,23% lỗi 5xx, chưa đạt.

**Vì sao AIOps không dùng học máy? (Tân)**
Hệ thống mới chạy, chưa có đủ dữ liệu sự cố để huấn luyện. Z-score và EWMA không cần huấn luyện, mỗi service có nền riêng, và giải thích được vì sao báo.

**AIOps khởi động lại nhầm thì sao? (Tân)**
Mỗi service tối đa ba lần một giờ, cả hệ thống chín lần. Aiops chỉ được khởi động lại hoặc thêm bản sao, không có quyền với CSDL, Redis, NATS. Trong lúc deploy thì aiops ở trạng thái bảo trì.

### Trợ lý AI và chat

**Vì sao trợ lý mất khoảng 5 giây mới ra chữ? (Tài)**
Mỗi câu hỏi gọi Claude hai lượt: lượt đầu chọn công cụ khoảng 1,2 giây, tra dữ liệu dưới 0,4 giây, lượt trả lời 2,4 đến 3,9 giây. Lượt trả lời về cùng một lúc chứ không chảy dần, nên khách phải chờ hết lượt. Mô hình nhỏ hơn là Haiku 5.5 ra chữ đầu khoảng 1,8 giây ở lần đo 12/12; nhóm đang giữ Sonnet.

**Quyển ghi "chưa chấm mô hình thật", sao slide có Claude thật? (Tài)**
Số trong quyển là của bộ chấm chạy LLM giả lập: 109/109 và chặn 51/51. Nhóm chấm thêm trên Claude Sonnet 5.5 thật ngày 13/12: lần đầu 109/109, lần sau 108/109, chặn 45/45. Lúc đó bộ câu cài lệnh có 45 ca, nay là 51. Prod chạy Sonnet 5.6 từ 23/12, nhóm chưa chấm lại trên bản này.

**Lớp kiểm căn cứ có chặn nhầm không? (Tài)**
Có. Khi Claude viết tắt tên sản phẩm, câu đó có thể bị bỏ. Nhóm chọn thà bỏ bớt câu còn hơn để lọt giá hay tên sai; thẻ sản phẩm bên dưới vẫn lấy từ dữ liệu thật.

**Lệnh giấu trong mô tả sản phẩm hay đánh giá thì sao? (Tài)**
Mô tả, đánh giá và hồ sơ shop được coi là dữ liệu không tin cậy: lọc và cô lập trước khi đưa vào mô hình. Nếu vẫn lọt, trợ lý cũng không có công cụ nào vượt quyền của khách.

**Có ai spam trợ lý làm tốn tiền không? (Tài)**
Có hạn mức trên Redis: mặc định 50.000 token mỗi người mỗi ngày, 50.000 đồng mỗi shop, 500.000 đồng cho toàn hệ thống. Trên prod, mức theo người đang nới lên 1.000.000 token để demo. Vi phạm bộ lọc 5 lần trong 15 phút thì bị khoá tạm.

**Embedding giả lập nghĩa là gì? (Tài, Tiệp)**
Vector được băm từ từ đơn, cặp từ và cụm ba ký tự, không phải từ mô hình học máy. Nó bắt được chữ gần giống, chưa hiểu từ đồng nghĩa. Phần mã nối mô hình thật đã có, chưa bật.

**Chat chạy hai bản sao, tin có bị lặp hay sai thứ tự không? (Tài)**
Mỗi hội thoại có số thứ tự tăng dần, cấp trong lúc khoá dòng hội thoại, nên thứ tự luôn đúng. Gửi lại cùng mã tin thì không tạo tin mới. Mất mạng rồi nối lại thì tải bù các tin có số lớn hơn tin cuối. Bài đo 1.000 kết nối chạy trên một bản sao.
