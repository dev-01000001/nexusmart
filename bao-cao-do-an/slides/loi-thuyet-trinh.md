# Lời thuyết trình bảo vệ đồ án NexusMart

Bài này viết để **đọc nguyên văn**. Lời đọc khoảng 6,4 phút, tính cả chuyển người thì khoảng 7 phút, rồi demo khoảng 5 phút.

- Chữ thường: đọc to.
- Dòng bắt đầu bằng 👉: việc cần làm, **không đọc**.
- Hết mỗi đoạn thì nghỉ một nhịp.
- Lời này cũng có sẵn trong phần ghi chú dưới từng slide. Mở PowerPoint ở chế độ Presenter View là thấy.

| Người đọc | Slide | Phút | Demo |
|---|---|---|---|
| Tiệp | 1, 2, 9 | 1,5 | Bước 1, 2, 3 và kết thúc |
| Tân | 3, 4 | 1,5 |  |
| Thái | 5 | 0,8 |  |
| Tuấn | 6, 7 | 1,4 |  |
| Tài | 8 | 1,3 | Bước 4 |

---

# Phần nói

### Slide 1 · Bìa · TIỆP đọc

Kính thưa Hội đồng, em là Thân Văn Tiệp, trưởng nhóm.

Hôm nay nhóm em xin trình bày đồ án NexusMart, nền tảng thương mại điện tử đa cửa hàng, do thầy, tiến sĩ Lê Văn Vịnh hướng dẫn.

Nhóm em xin nói ngắn gọn hệ thống giải quyết những bài toán nào, rồi demo trực tiếp.

👉 Bấm sang slide 2.

### Slide 2 · Bài toán của người bán nhỏ · TIỆP đọc

Một người bán nhỏ thường gặp bốn khó khăn.

Một, bán trên sàn thì mất thương hiệu riêng. Hai, đông khách thì dễ bán vượt số hàng đang có, hoặc trùng đơn. Ba, không có người tư vấn cho khách. Bốn, không có người trực máy chủ.

NexusMart giải quyết bằng cách cho mỗi shop một website riêng, còn phần hạ tầng phía sau thì dùng chung. Mỗi khó khăn bên trái có một giải pháp bên phải.

Em mời bạn Tân nói về hệ thống.

👉 Bấm sang slide 3.

### Slide 3 · Kiến trúc hệ thống · TÂN đọc

Em là Phạm Ngọc Tân.

Hệ thống của nhóm em gồm mười ba service. Các shop dùng chung hạ tầng, nên một service hỏng không được kéo sập cả hệ thống.

Nhóm em làm ba việc. Thứ nhất, mỗi service giữ cơ sở dữ liệu riêng. Thứ hai, việc không cần làm ngay, như gửi thông báo, thì gửi đi dưới dạng sự kiện để xử lý sau. Thứ ba, phần giám sát aiops đứng hẳn bên ngoài đường mua hàng.

Nhờ vậy, khi phần thông báo hoặc phần giám sát lỗi, khách vẫn đặt hàng được.

👉 Bấm sang slide 4.

### Slide 4 · AIOps · TÂN đọc

Shop nhỏ không có ai trực khi hệ thống lỗi, nên hệ thống phải tự trực.

Cứ mười giây một lần, aiops kiểm tra từng service. Nếu số đo lệch quá xa mức trung bình, hoặc tăng vọt so với vừa rồi, thì coi là bất thường.

Ví dụ service thanh toán bị chết, cổng vào cũng báo lỗi theo. Aiops gom hai tín hiệu này lại và tìm ra đúng chỗ hỏng là thanh toán. Claude tìm nguyên nhân, còn có được khởi động lại hay không là do luật cố định trong code quyết định.

Nhóm em gây năm kiểu lỗi trên môi trường thử. Hệ thống phát hiện đủ cả năm, trung bình sau mười chín giây.

Em mời bạn Thái trình bày tiếp.

👉 Bấm sang slide 5.

### Slide 5 · Mỗi shop một website · THÁI đọc

Em là Bùi Thiên Thái.

Hiện có hai mươi bốn website chạy chung một mã nguồn. Bài toán là dữ liệu của shop này không được lẫn sang shop khác.

Nhóm em chỉ tin vào tên miền. Khách mở website nào, hệ thống nhìn tên miền để biết đó là shop nào. Từ đó, sản phẩm, đơn hàng, tin nhắn và cả trợ lý AI đều chỉ lấy dữ liệu của đúng shop đó.

Nếu có người cố tình khai mình ở shop khác, hệ thống bỏ qua. Phía sau, từng service vẫn kiểm tra quyền thêm một lần nữa, nên không ai xem được đơn hàng của người khác.

Em mời bạn Tuấn trình bày phần đặt hàng.

👉 Bấm sang slide 6.

### Slide 6 · Đặt hàng · TUẤN đọc

Em là Đặng Anh Tuấn.

Một đơn hàng cần bốn service cùng làm. Nếu lỗi giữa chừng, hàng có thể bị giữ mãi mà không bán được. Nếu khách bấm hai lần, có thể ra hai đơn.

👉 Chỉ hàng trên, rồi hàng dưới.

Nhóm em dùng saga. Hệ thống làm lần lượt từng bước như hàng trên. Nếu thanh toán lỗi, hệ thống đi ngược lại như hàng dưới: trả lại voucher, rồi trả lại hàng. Mỗi lần đặt có một mã riêng, nên bấm lần thứ hai vẫn nhận về đúng đơn cũ.

Còn khi hai người cùng mua chiếc cuối cùng, ai cập nhật trước thì được. Người đến sau được báo là đã hết hàng.

👉 Bấm sang slide 7.

### Slide 7 · Flash Sale · TUẤN đọc

Flash Sale khó hơn, vì hàng nghìn người có thể cùng bấm trong một giây.

Đầu tiên, khách đi qua một hàng chờ, mỗi giây cho năm mươi người vào. Sau đó, hệ thống kiểm tra hết các điều kiện: còn suất không, có mua quá giới hạn không, voucher còn dùng được không. Đủ hết thì mới trừ. Thiếu một điều kiện thì dừng, chưa trừ gì cả.

Nhóm em cho một nghìn yêu cầu tranh nhau một trăm suất. Kết quả là bán đúng một trăm.

Em mời bạn Tài trình bày trợ lý AI.

👉 Bấm sang slide 8.

### Slide 8 · Trợ lý AI · TÀI đọc

Em là Nguyễn Minh Tài.

Shop nhỏ không có người tư vấn, nên nhóm em làm trợ lý AI để trả lời khách. Nhưng AI có thể bịa giá, làm lộ dữ liệu, hoặc bị khách cài lệnh. Vì vậy nhóm em đặt ba lớp bảo vệ.

👉 Chỉ ô "Lọc câu hỏi", rồi chỉ ảnh bên phải.

Lớp thứ nhất là lọc câu hỏi. Như trong ảnh, có người đòi xem số điện thoại của khách khác, và bị từ chối ngay, trước khi tới Claude.

👉 Chỉ ô "Claude".

Lớp thứ hai là giới hạn quyền. Claude chỉ tra được những gì chính khách đó được xem.

👉 Chỉ ô "Kiểm từng câu", rồi chỉ bảng.

Lớp thứ ba là kiểm từng câu trả lời với dữ liệu thật của shop. Ví dụ bộ cốc sứ có giá hai trăm năm mươi chín nghìn. Claude viết "hai bộ hết năm trăm mười tám nghìn" thì đúng, được hiện ra. Claude viết "đang giảm còn hai trăm ba mươi chín nghìn" thì shop không có giá này, nên bị chặn.

Nhóm em chấm một trăm linh chín câu hỏi trên Claude thật, trợ lý đạt ít nhất một trăm linh tám câu, và chặn đủ bốn mươi lăm câu cài lệnh.

Em mời bạn Tiệp tổng kết và demo.

👉 Bấm sang slide 9.

### Slide 9 · Đã giải quyết tới đâu · TIỆP đọc

Như vậy, cả bốn khó khăn ban đầu đều đã có giải pháp đang chạy.

Nhóm em cũng xin nói thẳng những phần chưa xong. Khi tắt giới hạn truy cập, hai trăm người đặt cùng lúc thì đặt hàng chậm tới gần tám giây. Dữ liệu mới chỉ nằm trên một máy. Trợ lý AI mất khoảng năm giây mới trả lời. Và một số phần như ZaloPay, tin nhắn SMS vẫn đang giả lập.

Sau đây, nhóm em xin demo trực tiếp.

👉 Bấm sang slide 10, rồi chuyển sang trình duyệt.

---

# Phần demo

👉 Mở sẵn 4 tab trước khi vào phòng, đúng thứ tự này:

👉 Tab 1: `menlam-ceramics.nexusmartai.store` · Tab 2: `saigon-basics.nexusmartai.store`, đã đăng nhập người mua, đã có địa chỉ nhận hàng, giỏ hàng trống · Tab 3: `nexusmartai.store/seller/orders`, đã đăng nhập người bán của Kho Basic Sài Gòn · Tab 4: video dự phòng.

### Bước 1 · Hai website, một hệ thống · TIỆP · 40 giây

👉 Mở tab 1, cuộn nhẹ trang chủ.

Đây là website của một shop bán gốm.

👉 Mở tab 2, cuộn nhẹ trang chủ.

Còn đây là website của một shop bán quần áo. Hai website có tên miền, giao diện và sản phẩm khác nhau, nhưng chạy chung một hệ thống phía sau. Bây giờ em sẽ mua thử một chiếc áo.

### Bước 2 · Tìm áo và đặt hàng · TIỆP · 90 giây

👉 Ở tab 2, bấm ô tìm kiếm, gõ: `ao thun den`, bấm **Tìm kiếm**.

Em gõ "ao thun den", không có dấu, hệ thống vẫn tìm ra áo thun đen.

👉 Chọn "Áo thun Oversize 260gsm Vai xuôi Đen tuyền và Đen than". Chọn màu, chọn size, bấm **Thêm vào giỏ**.

Em chọn chiếc áo này, chọn size, rồi thêm vào giỏ.

👉 Bấm **Xem giỏ hàng**, rồi **Tiến hành thanh toán**. Chọn **Thanh toán khi nhận hàng**.

Địa chỉ nhận hàng và phí vận chuyển đã có sẵn. Em chọn thanh toán khi nhận hàng.

👉 Bấm **Đặt hàng**, chờ trang chi tiết đơn hiện ra.

Đơn đã đặt thành công. Lúc này hệ thống vừa giữ hàng, vừa lưu đơn, đúng như các bước bạn Tuấn đã trình bày.

### Bước 3 · Shop xử lý đơn · TIỆP · 40 giây

👉 Mở tab 3, tải lại trang, bấm vào đơn mới nhất.

Đây là trang của người bán. Đơn em vừa đặt đã có ở đây.

👉 Bấm **Chuẩn bị hàng**.

Shop bấm chuẩn bị hàng.

👉 Quay lại tab 2, tải lại trang đơn hàng.

Bên người mua, đơn đã chuyển sang trạng thái đang chuẩn bị. Tiếp theo, em mời bạn Tài demo trợ lý AI.

### Bước 4 · Trợ lý AI và chat · TÀI · 110 giây

👉 Ở tab 2, mở lại trang chiếc áo. Bấm **Hỗ trợ**, chọn **Trợ lý AI**.

Bây giờ em hỏi trợ lý AI về chính chiếc áo này.

👉 Gõ: `Mình mua áo này tặng bạn trai cao 1m75, nặng 70kg thì chọn size nào?`

Em nhờ trợ lý chọn size cho người cao một mét bảy lăm, nặng bảy mươi ký. Trợ lý cần khoảng năm giây để tra dữ liệu của shop và kiểm tra câu trả lời.

👉 Chờ câu trả lời hiện ra.

Trợ lý đã trả lời cho đúng chiếc áo đang xem. Giá và tên sản phẩm đều được đối chiếu với dữ liệu của shop.

👉 Gõ: `Đơn hàng gần nhất của mình đang tới đâu rồi?`

Em hỏi tiếp về đơn hàng vừa đặt.

👉 Chờ câu trả lời hiện ra.

Trợ lý tìm ra đúng đơn đó. Trợ lý chỉ xem được đơn của chính người đang hỏi.

👉 Mở lại trang đơn hàng, bấm **Chat với cửa hàng**, gửi: `Shop ơi, đơn này khi nào giao ạ?` Sang tab 3, mở mục **Tin nhắn**.

Nếu muốn gặp người thật, khách nhắn thẳng cho shop, và bên người bán nhận được tin nhắn. Em mời bạn Tiệp kết thúc.

### Kết thúc · TIỆP · 15 giây

Phần trình bày của nhóm em đến đây là hết. Nhóm em xin cảm ơn Hội đồng đã lắng nghe, và rất mong nhận được câu hỏi, góp ý của các thầy cô ạ.

---

# Khi gặp trục trặc thì đọc

**Sắp hết giờ:** bỏ phần chat với shop. Vẫn thiếu giờ thì bỏ luôn câu hỏi AI thứ hai.

**Trợ lý AI trả lời chậm:**
Dạ, trợ lý cần khoảng năm giây để tra dữ liệu và kiểm tra câu trả lời. Đây là hạn chế nhóm em vừa nêu ạ.

**Câu trả lời của AI bị thiếu vài dòng:**
Dạ, lớp kiểm tra đã bỏ những dòng không khớp với dữ liệu của shop. Nhóm em chọn bỏ bớt, còn hơn để hiện sai giá hoặc sai tên ạ.

**Mạng lỗi, không vào được trang:**
Dạ, mạng đang chậm, nhóm em xin phép chuyển sang video đã quay sẵn ạ.

👉 Mở video trong `.runs/walkthrough-2312b/video/` trên máy Mac của Tài, file 01 đến 06.

**Được hỏi câu mình không chắc:**
Dạ, phần này em chưa có số liệu chắc chắn, em xin phép ghi nhận và kiểm tra lại ạ.

---

# Ghi chú, không đọc

**Trước buổi demo**
- Tập đủ bốn bước ít nhất một lượt. Chưa ai thử trên prod: đăng nhập người bán của Kho Basic Sài Gòn và hai câu hỏi AI ở shop này. Luồng đặt COD và xử lý đơn đã chạy được trên prod đêm 23/12, ở shop Bạch Đằng.
- Ngay trước giờ demo, tải lại tab 2 và tab 3 để chắc cả hai còn đăng nhập, vì phiên có thể bị thoát giữa chừng. Người mua và người bán mở chung một trình duyệt được.
- Trả bằng **COD**, không chọn VietQR: mã VietQR hiện tài khoản ngân hàng thật.
- Dừng ở nút Chuẩn bị hàng, không bấm Tạo vận đơn: nút đó gọi sang Giao Hàng Nhanh nên phải chờ thêm.
- Không dùng Xưởng Dệt Bạch Đằng: tài khoản người bán đã đổi email ngày 23/12.
- Câu hỏi AI dự phòng: `Áo này có những màu nào, còn size L không?` Tránh câu mở kiểu "gợi ý quà khoảng 300 nghìn".

**Mở phụ lục khi bị hỏi sâu** (`Slide_PhuLuc_NexusMart.pptx`, gõ số slide rồi Enter)

| Slide đang nói | Phụ lục | Điều cần nhớ |
|---|---|---|
| 3 · Kiến trúc | 11–13 | CSDL, Redis, NATS chỉ ở máy 1; máy 1 hỏng thì hệ thống dừng |
| 4 · AIOps | 14, 15 | Số 19,2 giây đo trên Docker Compose, lúc đó chưa bật tự xử lý; prod bật từ 23/12 |
| 5 · Website | 20–24 | Phần Cloudflare của tên miền riêng đang giả lập |
| 6 · Đặt hàng | 26, 27, 30 | Slide 30 là sổ cái ghi kép |
| 7 · Flash Sale | 28 | Người thứ 500 chờ 9 giây |
| 8 · Trợ lý AI | 32–35 | Chấm ngày 13/12 trên Sonnet 5.5; prod nay chạy 5.6, chưa chấm lại. Câu 239.000đ là ví dụ giả định |
| 9 · Kết quả | 4, 5 | Tắt giới hạn: p95 7,9 giây. Bật giới hạn: 205 ms, phần vượt hạn mức nhận mã 429 |

---

# Câu hỏi dễ gặp và câu trả lời ngắn

## Chung và nghiệp vụ

**Khác gì Haravan, Sapo, Shopify? (Tiệp)**
Các nền tảng đó cho shop website và cổng thanh toán, còn niềm tin của khách và khiếu nại là việc shop tự lo. NexusMart thêm khiếu nại và kiểm duyệt qua nền tảng, sổ cái kép, giữ tiền 72 giờ với đơn trả qua nền tảng, và trợ lý AI chỉ dùng dữ liệu đúng shop.

**VietQR chuyển thẳng cho shop thì khách được bảo vệ thế nào? (Tuấn)**
Với đơn VietQR, nền tảng không giữ tiền nên không tự hoàn tiền được. Khách vẫn khiếu nại qua nền tảng, nhưng việc trả tiền do shop làm. Đổi lại, tiền về thẳng shop, không chờ 72 giờ. Nhóm đã ghi điểm này ở phụ lục 5.

**Shop bấm "Đã nhận tiền" khi chưa nhận thì sao? (Tuấn)**
Shop tự chịu, vì tiền vào tài khoản của chính shop. Nền tảng chưa đọc được sao kê ngân hàng; hướng phát triển là nối dịch vụ đối soát.

## Thuật toán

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

## Trợ lý AI và chat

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
