# Lời thuyết trình bảo vệ đồ án NexusMart

Nói khoảng 6 phút với `Slide_BaoVe_NexusMart.pptx` (10 slide): 5 phút lời và khoảng 1 phút chuyển người, chỉ slide. Sau đó demo khoảng 4 phút. Slide chi tiết nằm ở `Slide_PhuLuc_NexusMart.pptx` (35 slide), chỉ mở khi được hỏi: slide 1 là trang tra cứu, gõ số slide rồi Enter để nhảy tới.

- Mỗi slide đi theo một mạch: bài toán, giải pháp, kết quả.
- Thời lượng tính ở tốc độ khoảng 155 tiếng/phút. Nên tập một lượt có bấm giờ.
- Chữ in nghiêng trong ngoặc vuông là thao tác, không đọc. Dòng bắt đầu bằng dấu `>` là ghi chú, không đọc.

| Người nói | Slide | Phút |
|---|---|---|
| Tiệp | 1, 2, 9 | 1,25 |
| Tân | 3, 4 | 1,1 |
| Thái | 5 | 0,65 |
| Tuấn | 6, 7 | 1 |
| Tài | 8 | 1 |

---

## Phần nói

### Slide 1 · Bìa (Tiệp) · 0,35 phút

Kính thưa Hội đồng, em là Thân Văn Tiệp, trưởng nhóm. Nhóm em xin trình bày đồ án NexusMart, nền tảng thương mại điện tử đa cửa hàng, do thầy, TS. Lê Văn Vịnh hướng dẫn. Nhóm em nói ngắn về các bài toán đã giải quyết, rồi demo trực tiếp.

### Slide 2 · Bài toán của người bán nhỏ (Tiệp) · 0,45 phút

Người bán nhỏ lên sàn thì mất thương hiệu. Tự làm website thì phải tự lo ba việc: đông khách dễ bán vượt và trùng đơn, không có người tư vấn, không có người trực máy chủ.

NexusMart cho mỗi shop một website riêng, còn hạ tầng thì dùng chung. Bốn giải pháp ở cột phải ứng với bốn bài toán đó. Mời bạn Tân nói về hệ thống.

### Slide 3 · Kiến trúc hệ thống (Tân) · 0,5 phút

Em là Phạm Ngọc Tân. Hệ thống có mười ba service. Các shop dùng chung hạ tầng, nên một service hỏng không được kéo sập tất cả.

Vì vậy mỗi service giữ CSDL riêng, không đọc chéo của nhau. Việc không cần trả lời ngay, như gửi thông báo, thì đi qua NATS, bên nhận xử lý sau. Còn aiops đứng ngoài đường gọi của khách. Vì vậy thông báo hay aiops hỏng thì khách vẫn mua hàng được.

> Hỏi sâu: phụ lục 11 đến 13. Nói thẳng nếu được hỏi: CSDL, Redis, NATS chỉ nằm ở máy 1, máy 1 hỏng thì hệ thống dừng.

### Slide 4 · AIOps (Tân) · 0,6 phút

Shop nhỏ không có ai trực, nên hệ thống phải tự trực. Mười giây một lần, aiops so từng service với chính nó: lệch xa mức trung bình, hoặc tăng vọt so với vừa rồi, thì coi là bất thường.

Khi payment chết, gateway cũng báo lỗi theo. Aiops gom hai tín hiệu về đúng payment. Claude tìm nguyên nhân, còn luật cố định trong code quyết định có được khởi động lại hay không. Nhóm em gây năm kiểu lỗi trên môi trường thử, hệ thống phát hiện đủ năm, trung bình sau 19 giây.

> Hỏi sâu: phụ lục 14, 15. Ngoài công thức trên slide còn có ngưỡng cứng: vượt là báo ngay. Số 19,2 giây đo trên Docker Compose, lúc đó aiops chưa bật tự xử lý; prod bật từ 23/12.

### Slide 5 · Mỗi shop một website (Thái) · 0,65 phút

Em là Bùi Thiên Thái. Hai mươi bốn website chạy chung một mã nguồn. Bài toán là không được lẫn dữ liệu giữa các shop.

Nhóm em chỉ tin tên miền. Yêu cầu tới, hệ thống tra tên miền ra shop, rồi gắn shop đó vào mọi lời gọi: sản phẩm, đơn hàng, chat và trợ lý AI. Khách tự khai mình ở shop khác thì bị bỏ qua. Tên miền lạ thì trả 404. Phía sau, từng service vẫn kiểm lại quyền, nên không ai xem được đơn của người khác.

> Hỏi sâu: phụ lục 20 đến 24. Phần Cloudflare của tên miền riêng đang giả lập.

### Slide 6 · Đặt hàng (Tuấn) · 0,6 phút

Em là Đặng Anh Tuấn. Một đơn hàng chạm bốn service. Bài toán là hỏng giữa chừng thì hàng bị treo, và khách bấm hai lần thì trùng đơn.

Nhóm em dùng saga. Thanh toán lỗi thì đi ngược lại: trả voucher, trả tồn kho. Mỗi lần đặt có một mã riêng, bấm lại thì nhận đúng đơn cũ.

Hai người mua chiếc cuối cùng thì ai cập nhật trước sẽ được. Người sau thấy phiên bản đã đổi, đọc lại và được báo hết hàng.

> Hỏi sâu: phụ lục 26, 27. Tiền và sổ cái ghi kép: phụ lục 30.

### Slide 7 · Flash Sale (Tuấn) · 0,4 phút

Flash Sale khó hơn, vì hàng nghìn người bấm trong một giây. Đầu tiên, hàng chờ cho năm mươi người vào mỗi giây. Sau đó một script Lua trên Redis kiểm tất cả điều kiện trước, đủ hết mới trừ. Thiếu một điều thì dừng, chưa trừ gì.

Kết quả: một nghìn yêu cầu tranh một trăm suất, bán đúng một trăm.

> Hỏi sâu: phụ lục 28.

### Slide 8 · Trợ lý AI (Tài) · 1 phút

Em là Nguyễn Minh Tài. Shop nhỏ không có người tư vấn, nên nhóm em làm trợ lý AI. Nhưng AI có thể bịa giá, lộ dữ liệu, hoặc bị khách cài lệnh.

Giải pháp là không tin mô hình. Câu cài lệnh bị chặn trước khi tới Claude, như ảnh bên phải. Claude chỉ tra được những gì chính khách đó được xem. Và mỗi câu Claude viết ra phải khớp dữ liệu thật của shop.

Ví dụ bộ cốc giá 259 nghìn. Câu "hai bộ hết 518 nghìn" thì đúng, cho hiện. Câu "đang giảm còn 239 nghìn" thì không có giá này, bị chặn.

Chấm trên Claude thật, trợ lý đạt 108 đến 109 trên 109 câu.

> Hỏi sâu: phụ lục 32, 33; chat: phụ lục 34. Điểm chấm ngày 13/12 trên Claude Sonnet 5.5. Prod chạy Sonnet 5.6 từ 23/12, chưa chấm lại. Câu 239.000đ là câu giả định để minh hoạ.

### Slide 9 · Đã giải quyết tới đâu (Tiệp) · 0,45 phút

Bốn bài toán ban đầu đều đã có giải pháp chạy thật. Nhóm em xin nói thẳng phần chưa xong: tắt giới hạn tần suất thì đặt hàng chậm tới 7,9 giây, dữ liệu mới nằm trên một máy, trợ lý AI trả lời sau khoảng năm giây, và một số cổng như ZaloPay còn giả lập.

Sau đây nhóm em xin demo.

> 7,9 giây là p95 khi 200 người đặt cùng lúc và tắt giới hạn tần suất. Bật giới hạn thì p95 là 205 ms, phần vượt hạn mức nhận mã 429. Bảng đủ số đo: phụ lục 4; hạn chế và hướng xử lý: phụ lục 5.

---

## Demo · slide 10 (Tiệp thao tác, Tài nói bước 4; khoảng 4 phút)

*[Trước buổi: đăng nhập sẵn tab người bán và tab người mua của Kho Basic Sài Gòn (`saigon-basics.nexusmartai.store`). Tập đủ bốn bước ít nhất một lượt, sau khi prod đã deploy xong bản mới nhất.]*

**Bước 1 – Mỗi shop một website (Tiệp, khoảng 40 giây).** Đây là Kênh Người Bán. Em đổi màu chủ đạo rồi bấm Xuất bản. *[Mở website shop, tải lại sau khoảng 5 giây]* Website đổi ngay, không cần sửa code, vì giao diện chỉ là một cấu hình của shop.

**Bước 2 – Đặt hàng (Tiệp, khoảng 70 giây).** Sang người mua. *[Gõ: ao thun den, chọn "Áo thun Oversize 260gsm Vai xuôi Đen tuyền và Đen than"]* Gõ không dấu vẫn ra áo thun đen. Em thêm vào giỏ, đặt hàng, chọn VietQR. Lúc này saga vừa giữ hàng và tạo thanh toán. Mã QR trỏ thẳng vào tài khoản của shop, tiền không đi qua nền tảng.

**Bước 3 – Shop xác nhận tiền (Tiệp, khoảng 30 giây).** *[Sang tab người bán, mở đơn vừa đặt, bấm "Đã nhận tiền"]* Ở đây nhóm em không chuyển tiền thật; em bấm thay bước shop kiểm tra tài khoản. *[Quay lại tab người mua]* Trang đơn tự cập nhật, không cần tải lại.

**Bước 4 – Trợ lý AI và chat (Tài, khoảng 90 giây).** *[Ở trang chiếc áo vừa đặt, Hỗ trợ → Trợ lý AI, gõ: "Mình mua áo này tặng bạn trai cao 1m75, nặng 70kg thì chọn size nào?"]* Trong lúc chờ, câu hỏi đang qua các lớp em vừa trình bày. *[Khi có câu trả lời]* Giá và tên áo ở đây đều đã được kiểm. *[Gõ: "Đơn hàng gần nhất của mình đang tới đâu rồi?"]* Trợ lý tra đúng đơn vừa đặt, bằng quyền của chính người mua. *[Nhắn một tin cho shop, sang tab người bán]* Tin nhắn hiện ngay bên người bán.

**Kết (Tiệp).** Phần trình bày của nhóm em đến đây là hết. Nhóm em cảm ơn Hội đồng đã lắng nghe, và mong nhận được câu hỏi, góp ý.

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

---

## Câu hỏi dễ gặp và câu trả lời ngắn

### Chung và nghiệp vụ

**Khác gì Haravan, Sapo, Shopify? (Tiệp)**
Các nền tảng đó cho shop website và cổng thanh toán, còn niềm tin của khách và khiếu nại là việc shop tự lo. NexusMart thêm khiếu nại và kiểm duyệt qua nền tảng, sổ cái kép, giữ tiền 72 giờ với đơn trả qua nền tảng, và trợ lý AI chỉ dùng dữ liệu đúng shop.

**VietQR chuyển thẳng cho shop thì khách được bảo vệ thế nào? (Tuấn)**
Với đơn VietQR, nền tảng không giữ tiền nên không tự hoàn tiền được. Khách vẫn khiếu nại qua nền tảng, nhưng việc trả tiền do shop làm. Đổi lại, tiền về thẳng shop, không chờ 72 giờ. Nhóm đã ghi điểm này ở phụ lục 5.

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
