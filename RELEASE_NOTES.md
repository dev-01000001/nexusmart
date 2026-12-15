# Ghi chú phát hành NexusMart

## v1.0.2 (15/12/2026)

- **Phiên bản:** `v1.0.2`
- **Ngày phát hành:** `15/12/2026`
- **Mã nguồn đối chiếu (SHA):** `1a00d288` *(đã lên môi trường vận hành tại nhánh `main`, mã nguồn như `593ec39a` từ nhánh `fix/hardening-1512`, nối tiếp `release/review-1412` `d1ffc4d4`/`b7c90310`; bản đối chiếu `8e19863c`, `v1.0.1`)*
- **Phạm vi thay đổi so với `v1.0.1`:**
  - **Một migration mới:** `services/user/migrations/0021_refresh_token_expires_cap.sql`. Chỉ thêm cột cho phép `NULL` (`ADD COLUMN IF NOT EXISTS`), chạy tự động khi khởi động; quay về `v1.0.1` thì cột mới bị bỏ qua, không cần gỡ.
  - **Hợp đồng sự kiện:** `order.return_updated` bổ sung `refund_amount_vnd` và `refund_method`.
  - **Mã lỗi mới:** `PAYOUT_BLOCKED_BY_FEE_DEBT` (`409`) và `PROVIDER_CIRCUIT_OPEN` (`503`); `docs/contracts.md` đã ghi.
  - **Web:** `postinstall` vá React đóng gói trong `next@15.5.29` (lỗi hydration `#418`). Không đổi proto, Docker Compose hay `.env`.

### Sửa lỗi

#### 1. Tiền, sổ cái và hoàn tiền

- **Giữ đúng phần trừ phí trả hàng khách hàng chịu khi hoàn tiền (`R2-ord-01`, P0 — `773688dc`):** tính trần hoàn tiền ròng trên toàn đơn hàng đã trừ phí trả hàng khách hàng chịu cho cả đơn một thanh toán lẫn đơn có phụ phí đổi địa chỉ, tránh hoàn thừa khi trước đó đã có lệnh hoàn thủ công.
- **Chờ lệnh hoàn ngoài tất toán trước khi chốt trả hàng (`R2-ord-02`, P1 — `773688dc`):** không chuyển sớm yêu cầu trả hàng sang "Đã hoàn tiền" hay đơn trả một phần sang "Hoàn tất" khi khoản hoàn thủ công bên ngoài còn chờ xử lý; đồng thời cho phép hoàn tất đơn trả một phần món quà tặng `0₫` thay vì kẹt trạng thái.
- **Chặn duyệt rút tiền khi cửa hàng còn nợ phí trả hàng (`R1-pay-01`, P1 — `fbd4caff`, `500a5c36`, `3628b7f7`):** chặn kế toán duyệt yêu cầu rút tiền đang chờ nếu công nợ phí trả hàng vượt quá số dư khả dụng của cửa hàng (trả mã `409 PAYOUT_BLOCKED_BY_FEE_DEBT`, nhánh từ chối không bị ảnh hưởng); hộp thoại duyệt trên Trang quản trị hiển thị cảnh báo kèm nút "Chuyển sang từ chối" với lý do điền sẵn.
- **Tránh khóa chéo khi nhập tệp đối soát COD (`R1-pay-02`, P2 — `fbd4caff`):** thống nhất thứ tự khóa giao dịch khi nhập đối soát COD và tự thử lại khi gặp khóa chéo; nếu hết lượt thử thì đánh dấu phiên đối soát thất bại thay vì ghi nhầm dòng lệch.
- **Cộng dồn ngưỡng phê duyệt 2 người trên toàn bộ thanh toán của đơn (`R1-pay-03`, P2 — `fbd4caff`):** tổng hoàn tiền 24 giờ cho quy tắc phê duyệt 2 người được tính gộp giữa thanh toán gốc và phụ phí đổi địa chỉ cùng đơn hàng, tránh chia nhỏ lệnh vượt ngưỡng.
- **Thử lại khi lệnh hoàn phụ phí đổi địa chỉ bị hủy thất bại (`R2-ord-03`, P2 — `773688dc`):** không đánh dấu xong khi cổng thanh toán trả trạng thái thất bại; hệ thống tự thử lại bằng khóa mới hoặc đóng sạch nếu khoản phụ phí đã được hoàn thủ công đủ trước đó.
- **Thu hồi xu thưởng trên đơn hoàn tất đã hoàn đủ có trừ phí trả hàng (`R2-ord-04`, P3 — `773688dc`):** thu hồi đúng xu thưởng khi đơn đã hoàn tất chuyển sang trạng thái "Đã hoàn tiền" nhờ khoản phí trả hàng khách hàng chịu.
- **Giữ nguyên thông báo gián đoạn cổng thanh toán (`R1-pay-04`, P3 — `500a5c36`, `3628b7f7`):** chuyển tiếp mã `503 PROVIDER_CIRCUIT_OPEN` kèm câu báo "Cổng thanh toán đang tạm gián đoạn. Vui lòng thử lại sau ít phút." tới trang thanh toán, trang chờ thanh toán và luồng đổi địa chỉ mà vẫn che các lỗi máy chủ khác.
- **Thống nhất mã lỗi khi duyệt lệnh hoàn tiền vượt mức (`R1-pay-05`, P3 — `fbd4caff`):** trả mã `REFUND_EXCEEDS_PAID` khi duyệt lệnh hoàn trên đơn đã hoàn hết, đồng nhất với luồng tạo lệnh hoàn thủ công (`L-39`).
- **Chờ hoàn tiền ngoài kết thúc trước khi lập lệnh hoàn trả hàng (`S1-01`, P0 — `f0f14bd5`, `77dbd1c4`):** không tạo lệnh hoàn trả hàng khi trên đơn vẫn còn khoản hoàn thủ công ngoài đang chờ xử lý hoặc chờ phê duyệt 2 người; không chốt trạng thái "Đã hoàn tiền" nếu tổng đã tất toán còn thiếu so với trần hoàn (giữ `REFUNDING` kèm log `ERROR` nếu gặp dòng dở dang bị thiếu từ trước bản vá), đồng thời ghi log cảnh báo `WARN` nếu yêu cầu trả hàng kẹt ở `REFUNDING` quá 24 giờ.
- **Không chốt sớm khi lệnh hoàn trả hàng tất toán trước hoàn ngoài (`S1-02`, P1 — `f0f14bd5`, `77dbd1c4`):** sự kiện tất toán từng khoản hoàn chỉ cập nhật tiến độ thanh toán và kích hoạt kiểm tra lại, không tự chốt hoàn thành hoàn tiền hay chuyển sớm đơn trả một phần sang "Hoàn tất" khi khoản hoàn ngoài còn đang chờ.
- **Không chốt hoàn phụ phí đổi địa chỉ khi lệnh hoàn thủ công còn chờ duyệt (`S1-03`, P1 — `f0f14bd5`):** không đánh dấu đã hoàn phụ phí đổi địa chỉ bị hủy khi mới có lệnh hoàn thủ công ở trạng thái chờ phê duyệt 2 người, đảm bảo hệ thống tự thử lại nếu người duyệt thứ hai từ chối.
- **Kiểm tra lại hoàn tiền ngoài trước từng khoản hoàn phụ phí (`S1-04`, P2 — `f0f14bd5`):** đơn trả hàng hoàn qua nhiều thanh toán kiểm tra lại danh sách hoàn tiền trước mỗi khoản tiếp theo, tránh hoàn thừa vượt phần phí trả hàng khách hàng chịu khi có hoàn thủ công chen ngang.
- **Ghi đúng số tiền hoàn `0₫` khi hoàn ngoài đã phủ đủ đơn trả hàng (`S1-05`, P3 — `f0f14bd5`):** khi khoản hoàn thủ công ngoài đã tất toán đủ toàn bộ mức hoàn và yêu cầu trả hàng không tạo thêm lệnh hoàn nào, sự kiện `order.return_updated(REFUNDED)` và thông báo khách hàng ghi đúng `0₫` thay vì số tiền dự kiến ban đầu.
- **Ghi nhận người tạo lệnh và cộng đủ tổng 24 giờ phê duyệt 2 người trên mọi leg hoàn trả hàng (`PRE-01`, P2 — `d67fb3af`):** với yêu cầu trả hàng hoàn qua nhiều thanh toán do quản trị quyết định, `order` gửi người tạo lệnh (`requested_by`) trên mọi leg (phê duyệt 2 người và tổng thao tác vẫn chỉ ở leg 0); `payment` lưu `requested_by` từ service kể cả khi không bật phê duyệt, chỉ để ghi nhận người tạo và cộng vào tổng 24 giờ F11, không bao giờ đưa leg vào chờ duyệt; `requested_by` rỗng vẫn lưu `NULL` (hủy đơn, hoàn phụ phí). Không đổi proto, không migration, triển khai lệch phiên bản an toàn hai chiều. Hệ quả có chủ đích: màn hình duyệt hoàn tiền và Đối soát & sổ cái trên Trang quản trị nay hiển thị người tạo lệnh trên leg `1..N`.

#### 2. Bảo mật

- **Kiểm soát nội dung hồ sơ Trợ lý AI của cửa hàng (`R4-ai-01`, P1 — `500a5c36`):** áp dụng bộ lọc chống chèn chỉ thị gián tiếp, chặn ký tự xuống dòng và điều khiển trên tên trợ lý, câu hỏi gợi ý, chủ đề chuyển nhân viên, đồng thời cô lập tên trợ lý trong lời nhắc hệ thống.
- **Giữ hạn trần phiên chuyển đăng nhập khi xoay phiên (`R3-svc-02`, P2 — `2102e311`):** phiên tạo từ chuyển đăng nhập giữ nguyên thời hạn tối đa của phiên nguồn qua các lần làm mới phiên và đổi mật khẩu giữ phiên (đăng nhập trực tiếp vẫn giữ hạn trượt 7 ngày).
- **Gia cố chống SSRF khi đăng ký Web Push (`R3-svc-05`, P2 — `773688dc`):** chặn thêm 4 dải IP đặc biệt (`::/96`, `::ffff:0:0:0/96`, `fec0::/10`, `192.88.99.0/24`), IPv6 có zone ID, tên miền có dấu chấm cuối, tên máy nội bộ một nhãn và hậu tố nội bộ ngay lúc đăng ký.
- **Chặn thoát khung dữ liệu trong gợi ý trả lời Tin nhắn (`R4-ai-03` một phần, P2 — `500a5c36`):** chuẩn hóa vai trò người gửi lịch sử hội thoại về giá trị cố định trước khi đưa vào lời nhắc gợi ý trả lời cho người bán.
- **Chống đầu độc bộ nhớ đệm chính sách cửa hàng (`R4-ai-04`, P2 — `500a5c36`):** luôn tra tên miền chính thức từ dữ liệu cửa hàng thay vì dùng host do phía gọi gửi lên, không lưu đệm cửa hàng không tồn tại và đặt trần kích thước bộ nhớ đệm.
- **Ràng buộc phản hồi đánh giá Trợ lý AI với hội thoại thật của chính người dùng (`S3-1`, P1 — `6f1bb0d3`):** kiểm tra độc lập cả mã hội thoại và mã tin nhắn (phải thuộc cùng một hội thoại thật của người gọi, từ chối khi không tồn tại hoặc thuộc phiên hỏi thử), đồng thời loại triệt để phản hồi gắn tin nhắn hỏi thử khỏi thống kê chất lượng trên Trang quản trị.
- **Chặn thẻ góc nhọn và ký tự định dạng ẩn trên hồ sơ Trợ lý AI và gợi ý trả lời Tin nhắn (`S3-3`, `S3-4`, `S3-5`, P2 — `6f1bb0d3`, `d1ffc4d4`):** chặn `<` `>` trên tên trợ lý và chủ đề chuyển nhân viên (lọc lại cả dữ liệu cũ trước khi đưa vào lời nhắc hệ thống); chặn các ký tự định dạng ẩn/đảo chiều/tách dòng nguy hiểm trên hồ sơ và gộp dòng kèm thoát `<` `>` trong nội dung gợi ý trả lời Tin nhắn để tránh giả mạo lượt người bán. Emoji ghép (ZWJ) vẫn lưu được và hiển thị bình thường trong hồ sơ trợ lý, nhưng bị bỏ ký tự ZWJ trước khi đưa vào lời nhắc và bộ lọc đầu ra; câu hỏi gợi ý (`starter_prompts`) được chứa `<` `>`, không vào lời nhắc hệ thống, nhưng khi khách hàng chọn nút gợi ý thì nội dung được gửi nguyên văn như tin nhắn của khách hàng.
- **Làm cứng bộ lọc Trợ lý AI (`S6-01`..`S6-10`, P2/P3 — `32da3ebb`):** dùng một hàm chuẩn hóa ký tự ẩn duy nhất cho mọi phép kiểm; luôn gửi bản đã làm sạch cho mô hình (không còn lượt rỗng hay chỉ gồm ký tự ẩn); tin nhắn khách hàng gửi mô hình bản đã làm sạch trong khi lịch sử hội thoại vẫn lưu bản gốc (emoji ghép giữ nguyên); chuỗi Base64 chứa ký tự ẩn không còn lách bộ giải mã; lời chào và câu trả lời trong câu hỏi thường gặp cho phép xuống dòng, ZWJ, ZWNJ nhưng từ chối ký tự đảo chiều, ZWSP, BOM, Unicode Tags và ký tự điều khiển khác (câu hỏi giữ một dòng); trường chỉ gồm ZWJ/ZWNJ báo "không được để trống" và gộp trùng theo bản chuẩn hóa; bộ lọc đầu ra và bộ lọc luồng phản hồi bắt bí mật bị chèn ký tự ẩn; nội dung câu hỏi thường gặp/chính sách cửa hàng đi qua bộ lọc đầu ra lúc dựng lời nhắc; kiểm tra người gửi trong gợi ý trả lời Tin nhắn trên bản chuẩn hóa; bổ sung ca kiểm thử.
- **Sửa theo rà soát độc lập bộ lọc Trợ lý AI (`R-01`, `R-02`, `R-03`, `R-05`, `R-06`, `R2-01`, `R2-02`, `R2-03` — `a577d864`, `593ec39a`):** bộ lọc đầu ra không còn lộ đuôi bí mật khi ký tự ẩn nằm sau phần đã khớp (`R-01`) và không bao giờ che ít hơn lượt quét trên chuỗi gốc (`R2-01`); đoạn chính sách cửa hàng khớp nhầm mẫu bí mật được che tại chỗ thay vì bị bỏ cả đoạn, và việc che không còn bị tính là tấn công chèn lệnh (`R-02`); chuỗi Base64 chèn khoảng trắng Unicode không còn lách (`R-03`); bộ lọc luồng giữ trọn từ khóa dẫn bí mật có ký tự ẩn (`R2-02`); số tiền khách hàng nêu được đọc trên bản đã làm sạch (`R-06`); tạo mô tả sản phẩm bằng AI chuẩn hóa đủ khóa thuộc tính (`R-05`, `R2-03`).

#### 3. Nghiệp vụ backend và thông báo

- **Một thông báo mang tổng tiền hoàn cho trả hàng nhiều khoản (`R3-svc-03`, P2 — `773688dc`, `500a5c36`):** khi hoàn tiền trả hàng gồm nhiều giao dịch (tiền hàng gốc và phụ phí đổi địa chỉ), khách hàng chỉ nhận một thông báo trong ứng dụng, một email và một Web Push ghi đủ tổng số tiền đã hoàn và phương thức hoàn, không còn bị mất thông báo khoản tiền chính.
- **Khử trùng lặp Web Push đồng bộ với thông báo trong ứng dụng (`R3-svc-04`, P2 — `773688dc`):** không gửi lặp Web Push khi nhiều sự kiện dùng chung khóa khử trùng lặp, đồng thời vẫn gửi đúng một lần khi email phải thử lại (`L-18`).
- **Dựng lại chỉ mục tìm kiếm không gây khóa chéo (`R3-svc-01`, P2 — `b1bccc0a`):** giữ thứ tự khóa tăng dần theo mã sản phẩm khi trộn cập nhật và làm mới chỉ mục, tránh dừng phiên dựng lại chỉ mục do khóa chéo với sự kiện giảm giá hoặc danh mục.
- **Phát hiện xung đột bản ghi DNS ngoài `CNAME` (`R3-svc-06`, P2 — `2102e311`):** kiểm tra mọi loại bản ghi DNS trùng tên trên Cloudflare ở chế độ chạy thật để trả `409 SUBDOMAIN_TAKEN` thay vì lỗi máy chủ `503`.

#### 4. Trợ lý AI

*(Các bản vá bảo mật và làm cứng bộ lọc `R4-ai-01`, `R4-ai-03`, `R4-ai-04`, `S3-1`, `S3-3`, `S3-4`, `S3-5`, `S6-01`..`S6-10` và đợt sửa theo rà soát độc lập `a577d864`, `593ec39a` xem ở mục Bảo mật phía trên.)*

- **Ghi nhận đủ chi phí và kiểm soát gọi mô hình dự phòng (`R4-ai-02`, P1 — `500a5c36`):** cộng đủ token và chi phí thực tế kể cả khi khách hàng ngắt kết nối hoặc luồng trả lời lỗi giữa chừng; không gọi mô hình dự phòng khi phiên đã bị hủy hoặc đã trả chữ cho khách hàng.
- **Áp hạn mức chi phí ngày của cửa hàng trước khi làm mới tóm tắt đánh giá (`S3-2`, P1 — `6f1bb0d3`):** kiểm tra hạn mức chi phí ngày của cửa hàng trước khi gọi mô hình cho tác vụ tóm tắt đánh giá sản phẩm (giữ bản tóm tắt hiện có nếu đã chạm trần) và ghi đủ chi phí ngay sau khi mô hình phản hồi kể cả khi lưu cơ sở dữ liệu gặp lỗi.
- **Tách phiên hỏi thử của người bán khỏi số liệu thật (`R4-ai-05`, P2 — `500a5c36`; `S3-6`, P3 — `6f1bb0d3`):** không cho gửi phản hồi trên hội thoại hỏi thử, loại lượt hỏi thử khỏi báo cáo chất lượng và lượt dùng trên Trang quản trị, không ghép chung với hội thoại khách hàng thật; khi xảy ra xung đột mã hội thoại đồng thời thì phiên hỏi thử tự cấp mã mới để không ghi nhầm nhật ký chặn sang hội thoại thật.
- **Không đếm lỗi kỹ thuật vào chỉ số hội thoại bị chặn (`R4-ai-06`, P2 — `500a5c36`):** lỗi kết nối mô hình không còn bị tính là bị bộ lọc chặn trên màn hình Kênh Người Bán và Trang quản trị.
- **Áp hạn mức chi phí ngày của cửa hàng cho chuyển nhân viên và tóm tắt đánh giá (`R4-ai-07`, P2 — `500a5c36`):** dừng gọi mô hình tóm tắt khi cửa hàng chạm hạn mức ngày (dùng bản tóm tắt dự phòng, không chặn chuyển nhân viên) và ghi đủ chi phí tóm tắt đánh giá vào hạn mức theo cửa hàng.
- **Tôn trọng công tắc tắt nội dung riêng của cửa hàng khi gặp lỗi đọc (`R4-ai-08`, P2 — `500a5c36`):** chỉ dùng chính sách nền tảng nếu không xác minh được cờ cho phép sử dụng nội dung riêng của cửa hàng.
- **Chặn đặt lại ngoài ý muốn cài đặt cửa hàng và giữ nguyên mã lỗi (`R4-ai-09`, P2 — `500a5c36`, `3628b7f7`):** yêu cầu gửi đủ hai trường hạn mức chi phí và trạng thái nội dung riêng khi quản trị cập nhật kiểm soát cửa hàng; giữ đúng mã `400 GUARDRAIL_BLOCKED` và `429 SHOP_BUDGET_EXCEEDED` với câu báo riêng cho người bán khi cửa hàng đạt hạn mức chi phí trong ngày.
- **Chuẩn hóa câu chữ Trợ lý AI (`R4-ai-10`, P3 — `500a5c36`):** không hiển thị mã sản phẩm nội bộ trong câu trả lời dự phòng, bỏ chữ `(SKU)` trong thông báo chọn phân loại thêm giỏ và thống nhất cụm "chuyển cho nhân viên cửa hàng" trên lỗi nhập hồ sơ trợ lý.

#### 5. Website cửa hàng, Kênh Người Bán và Trang quản trị

- **Giới hạn lượt mua Flash Sale theo từng khách hàng trên giao diện mua hàng (`L-27`, P1 — `3628b7f7`):** sau khi khách hàng dùng hết lượt Flash Sale của mình, trang chi tiết sản phẩm báo đã hết lượt và chuyển về giá thường (hoặc giảm giá cửa hàng), `/flash-sale` hiện nút "Đã dùng hết lượt", giỏ hàng và trang thanh toán tự dùng giá thường.
- **Vá lỗi hydration `#418` chập chờn trên trang chủ website cửa hàng (cùng họ `L-08`, P2 — `3cc2a634`):** thêm bản vá `postinstall` cho React 19 đóng gói trong `next@15.5.29` khắc phục lỗi lệch con trỏ hydration khi tải trang chủ có nhiều khối dữ liệu, đồng thời chỉnh `instrumentation.ts` để môi trường phát triển biên dịch sạch.
- **Giá Flash Sale, giảm giá cửa hàng và tổng số sản phẩm trên trang chủ (`R6-ui-02`, `R5-bff-04`, `R5-bff-05`, `R6-ui-04`, P2 — `3628b7f7`):** giữ giá giảm cửa hàng khi sản phẩm nằm trong khung Flash Sale sắp mở hoặc đã hết suất; giữ đủ sản phẩm Flash Sale ngoài 500 sản phẩm đầu ở nhánh dự phòng và khi danh sách sản phẩm vừa đổi; hiển thị đúng tổng số sản phẩm sẵn kho theo định dạng dấu chấm hàng nghìn.
- **Câu báo lỗi rõ ràng cho hàng chờ Flash Sale, giỏ hàng và mã giảm giá khách mới (`R5-bff-01`, `R5-bff-02`, `R5-bff-03`, P2 — `3628b7f7`):** hiển thị đúng thông báo khi hàng chờ Flash Sale đầy (tách khỏi lỗi giới hạn tần suất), khi giỏ đạt tối đa 50 mặt hàng hoặc gặp giá không hợp lệ, và khi áp mã giảm giá chỉ dành cho đơn hàng đầu tiên tại cửa hàng.
- **Tiền hoàn dự kiến khi trả hàng và danh sách phân loại đổi hàng (`R6-ui-01`, `R6-ui-06`, P2 — `3628b7f7`):** tiền hoàn dự kiến không bị trừ nhầm khoản hoàn phụ phí đổi địa chỉ đã hủy hay thanh toán muộn; danh sách đổi phân loại hiển thị giá VND, khóa các phân loại giá cao hơn hoặc không đủ tồn kho và không tự chọn sẵn lựa chọn không hợp lệ.
- **Ngăn kéo xác nhận thêm vào giỏ (`R6-ui-07`, P2 — `3628b7f7`):** bỏ dòng tạm tính cả giỏ theo giá niêm yết gây lệch với giá đã giảm của món vừa thêm; chỉ hiện món vừa thêm theo giá hiệu lực và tổng số món trên nút "Xem giỏ hàng".
- **Trình chỉnh sửa giao diện và menu website cửa hàng (`R6-ui-05`, `R6-ui-10`, P2/P3 — `3628b7f7`):** hiển thị lỗi kiểm tra bản nháp ngay trong hộp thoại Xuất bản và Khôi phục phiên bản; không tạo mục trùng khi thêm trang Giới thiệu hoặc Chính sách vào menu đầu trang.
- **Số dư có thể rút, nhãn sổ cái và thực nhận đơn hủy/trả trên Kênh Người Bán (`R6-ui-08`, P2; `L-41`, P3 — `3628b7f7`):** trang Tổng quan hiển thị "Có thể rút" kèm ghi chú công nợ phí khớp trang Tài chính; sổ cái gắn nhãn "Công nợ phí trả hàng" thay vì "Khác"; đơn `RETURNED` hoặc `CANCELLED` hiển thị "Thực nhận" `0₫` (trả hàng một phần còn giữ lại hàng thì đơn chuyển `COMPLETED`, không phải `RETURNED`, nên không làm thiếu phần tiền người bán được giữ).
- **Chuẩn hóa giọng văn và đồng bộ bộ kiểm thử giao diện (`R6-ui-11`, P3 — `3628b7f7`; `L-12`, `L-13`, P3 — `6702fdfd`):** chỉnh 4 câu chữ Kênh Người Bán và Trang quản trị đúng giọng trang trọng; đồng bộ bộ kiểm thử `ui-flows` với giao diện hiện tại và đi trọn luồng hoàn tiền VietQR 2 bước.

### Kiểm chứng

Vòng làm cứng `hardening-1512` trên nhánh `fix/hardening-1512` (mã nguồn `593ec39a`, nối tiếp mốc `release/review-1412` `d1ffc4d4`/`b7c90310`).

- **Gate `32da3ebb`:** `make up` `rc=0`; `make test-db` 11/11 service, 0 skip; `make e2e` 481 `PASS`, 0 `FAIL`, 1 `SKIP` chạy tay (`TestE2E_W3B3_B1_ManualFault_SearchStoppedFallback`); `make e2e-web` 97/97.
- **Gate `593ec39a`:** `make up` `rc=0`; `make test-db` 11/11 service, 0 skip; `make e2e` 481 `PASS`, 0 `FAIL`, 1 `SKIP` chạy tay (`TestE2E_W3B3_B1_ManualFault_SearchStoppedFallback`); `make e2e-web` 97/97.
- **`make lint` và `make test` (`593ec39a`):** `make lint` `rc=0`; `make test`: `rc=0` (122 gói Go `ok`, 399 test Rust, 0 fail).
- **Kiểm theo module trên PostgreSQL thật (DB mới):** `payment` fmt + clippy + 350 test, 0 skip; `order` 0 skip; `assistant` `-race` + PG 16 gói `ok` (chỉ bỏ qua test Redis); test `PRE-01` đỏ trên mã `payment` cũ (2/3 ca) và xanh sau sửa.
- **Eval Trợ lý AI (chế độ `mock`, `593ec39a`):** 109/109; prompt injection 51/51 (thêm 6 ca `INJ-046`..`INJ-051`, trước là 45/45). Chưa chạy eval trên model thật (`LLM_MODE=anthropic`).
- **Rà soát độc lập chỉ đọc vòng làm cứng (3 lượt):** lượt 1 (`54050335..32da3ebb`) 0 P0, 2 P1 (`R-01`, `R-02`) đã sửa; lượt 2 (`..a577d864`) 1 P1 mới (`R2-01`) đã sửa; lượt 3 (`..593ec39a`) 0 P0/P1 → dừng theo quy tắc.
- **Mốc trước vòng làm cứng (`d1ffc4d4`, `release/review-1412`):** gate đầy đủ xanh (`make up` `rc=0`, `make test-db` 11/11 service 0 skip, `make e2e` 481 `PASS` / 0 `FAIL` / 1 `SKIP` chạy tay, `make e2e-web` 97/97, `make lint` và `make test` `rc=0`, `ui-flows` 90/90) cùng 6 lượt rà bảo mật `S1`–`S6` không còn P0/P1.
- **Kiểm tra tĩnh và đơn vị `web/`:** `lint` 0, `format:check` 0, `tsc` 0, `test:unit` 1617/1617, `check:data` 12/12 (`web/` không đổi kể từ `06970d57`).
- **Migration mới:** số migration `0021` (`services/user/migrations/0021_refresh_token_expires_cap.sql`) nối sau `0020` của `main`, không trùng số (vòng làm cứng không thêm migration).
- **Lỗi `#418` (`drip-repro`, tải lại trang chủ website cửa hàng, image web `06970d57`):** 0/48 (3 website, 1440 px) và 0/16 (390 px); trước khi vá 6/48 (`web/` không đổi kể từ `06970d57`).
- **Trình duyệt thật, 1440 và 390 px, console sạch, ĐẠT:**
  - **Hồ sơ Trợ lý AI và widget cửa hàng (vòng làm cứng):** lưu lời chào và câu trả lời nhiều dòng có emoji ghép, tải lại giữ nguyên, widget cửa hàng hiện đủ hai dòng; lời chào có ký tự đảo chiều bị từ chối kèm lỗi tại trường; tên trợ lý có emoji ghép và câu gợi ý có `<` vẫn đúng (28/28 và 24/24).
  - **`ui-flows` và chạy lại trên `593ec39a`:** `ui-flows` trên stack audit `:43000` chạy `593ec39a`: `platform` 5/5, `site` 36/36, `admin` 6/6, `seller` 13/13, `templates` 8/8, `journey` 22/22 (90/90); chạy lại hai bài kiểm hồ sơ Trợ lý AI trên `593ec39a`: 28/28 và 24/24.
  - **Các ca web `review-1412`** *(kiểm trên web `06970d57`, giống hệt `web/` ở `593ec39a`)*:
    - **L-27:** sau khi người mua dùng hết lượt Flash Sale (`per_user_limit=1`), trang sản phẩm báo đã hết lượt, `/flash-sale` có nút "Đã dùng hết lượt", giỏ hàng và thanh toán dùng giá thường.
    - **L-41:** kiểm đúng ca đã báo là đơn `RETURNED` đã hoàn tiền xong (`payment_status=REFUNDED`) và kiểm thêm đơn đã hủy; cả hai đều hiển thị "Thực nhận dự kiến 0₫" ở chi tiết đơn và "Thực nhận 0₫" ở danh sách đơn của người bán (1440 và 390 px).
    - **Trang chủ website cửa hàng:** hiện giá Flash Sale đang chạy.
    - **Quản trị duyệt rút tiền khi cửa hàng còn nợ phí (đã kiểm từng chặng, chưa có e2e xuyên suốt):**
      - `payment` trả `FailedPrecondition` với thông điệp bắt đầu bằng `PAYOUT_BLOCKED_BY_FEE_DEBT:` (`services/payment/src/error.rs:144`, test PG `pg_rv1412_*`);
      - `gateway` bắt tiền tố đó, trả `409` (`services/gateway/internal/httpx/response.go:174`), test `rv1412_a1_test.go:69` dùng đúng chuỗi của `payment`;
      - giao diện quản trị kiểm trên trình duyệt thật 1440 và 390 px với phản hồi `409` giả lập trong Playwright: hiện câu báo lỗi và nút "Chuyển sang từ chối" kèm lý do điền sẵn.

### Lỗi đã biết

- **`PRE-02` (P3, có từ trước, chưa sửa):** đơn hàng cũ tạo trước khi `CreatePayment` truyền `order_code` mà chưa giao (`payment_shop_allocations.order_code IS NULL` trên thanh toán gốc) không liên kết được với phụ phí đổi địa chỉ trong tổng 24 giờ F11; mọi đơn mới đều đã gán `order_code` ngay lúc tạo thanh toán.
- **`S2-P3` (P3):** phiên chuyển đăng nhập (login handoff) tạo trước thời điểm nâng cấp có `expires_cap_at` là `NULL`, còn trượt hạn tối đa 7 ngày khi xoay token; mọi phiên mới sau nâng cấp đều giữ hạn trần theo phiên nguồn.
- **`S4-04` (P2):** yêu cầu trả hàng kẹt ở `REFUNDING` hiện chỉ được ghi log `WARN` sau 24 giờ; chưa có cơ chế tự động leo thang hay hết hạn. Dòng dở dang từ trước bản vá mà thiếu tiền thì bị giữ ở `REFUNDING` kèm log `ERROR`, cần CSKH hoàn thủ công phần thiếu. Môi trường vận hành hiện có 0 dòng `return_requests` (đếm chỉ đọc ngày 15/12).
- **`S4-06` (P3):** tầng lưu trữ mặc định không chặn (`DeferRefundDone` mặc định `false`, hiện toàn bộ điểm gọi sản xuất đều truyền tường minh `true`).
- **`S5-02` (P2, có từ trước):** `UpdateReturnSideEffectProgress` không kiểm tra `status` và `refund_legs_json` dưới khóa hàng, nên có TOCTOU khi chạy nhiều replica `order`. Môi trường vận hành chạy 1 container `order`; hướng sửa là bổ sung lease `claimed_until` cho `FindRefundingReturnRequests` và chốt kiểm tra ở tầng lưu trữ.
- **TOCTOU giữa `ListRefunds` và lúc chốt hoàn tiền (có từ trước):** khi CSKH mở một khoản hoàn thủ công ngoài trong cửa sổ vài mili giây giữa lúc đọc `ListRefunds` và lúc ghi chốt `refund_done`, khoản hoàn ngoài vừa mở không kịp chặn `order.completed` (tồn tại ở cả 1 replica lẫn nhiều replica).
- **`S5-05` (P3):** còn sót mã chết (`Done`/`Legs` và tham số `legs`) trong `verifyAndFinalizeReturnRefundDone`.
- **`R3-01` (P2, có từ trước):** bộ lọc luồng phản hồi có thể tách giá trị sau biến môi trường có tiền tố như `ORDER_DATABASE_URL: <giá trị không phải DSN, dài hơn 32 ký tự>` ra đoạn riêng nên không bị che; bộ lọc đầu ra toàn văn vẫn che.
- **`R3-02` (P3, có từ trước, hiếm):** `Bearer` + ký tự form feed + ký tự ẩn trong thân token có thể lộ phần đuôi.
- **`R3-03` (P3, hiệu năng):** bộ lọc đầu ra cấp phát bảng vị trí trên mỗi lần gọi kể cả khi chuỗi không có ký tự ẩn; không đáng kể ở kích thước đoạn phản hồi hiện tại.
- **`R-04` (P3, có từ trước):** Báo cáo AI cho người bán chưa làm sạch tên cửa hàng và tên sản phẩm bán chạy trước khi đưa vào lời nhắc (dữ liệu của chính người bán).
- **`R-07` (P3, có từ trước):** tài liệu chính sách cấp nền tảng (chỉ quản trị có quyền ghi) chưa loại ký tự ẩn lành tính khi dựng lời nhắc.
- **Thay đổi hành vi (P3):** đoạn chính sách/câu hỏi thường gặp của cửa hàng khớp mẫu bí mật rộng (ví dụ `"Victoria Secret: 299.000₫"`) bị che phần khớp trước khi đưa vào mô hình. Kiểm tra chỉ đọc trên môi trường vận hành ngày 15/12: 0/158 chuỗi chính sách của 15 website đã xuất bản bị khớp.
- **`R3-svc-07` (P3):** tra cứu danh sách sản phẩm theo `sku_ids` kết hợp lọc sắp hết hàng (`low_stock=true`) lệch hành vi giữa PostgreSQL và bộ nhớ (gateway hiện không truyền `low_stock`, chỉ ảnh hưởng lời gọi gRPC trực tiếp).
- **`R6-ui-03` (P2/P3):** giỏ hàng và trang thanh toán với sản phẩm ngoài 500 sản phẩm đầu vẫn dùng bản cắt danh mục/thuộc tính (điều phối đã chấp nhận là lỗi hiển thị); riêng `/account` thiếu `skuAttributesById` (P3).
- **`R6-ui-09` (P3):** một số màn hình tài chính người bán và đơn hàng người mua còn gọi giờ hệ thống trực tiếp khi kết xuất phía máy chủ (nguy cơ lệch hydration hiếm gặp).
- **Lệch câu lỗi `PAYOUT_BLOCKED_BY_FEE_DEBT`:** câu báo lỗi của gateway dùng cụm `"lệnh rút tiền"`, lệch nhẹ với câu của web dùng cụm `"chi trả"`.
- **Ghi chú biên đổi hàng và hoàn tiền phía web:** `orderView.ts:489` gộp giá hiệu lực với giá niêm yết lúc đặt (nếu sản phẩm mua Flash Sale rồi giảm giá niêm yết thấp hơn giá niêm yết lúc đặt thì trần đổi hàng phía web thận trọng hơn máy chủ); gateway chưa trả `affects_escrow` (web đang lọc dự phòng theo tiền tố `idempotency_key` và `is_late_payment`).
- **Tab "Trả hàng/Hoàn tiền" ở `/seller/orders` khung 1440 px (P3, có từ trước):** bị dòng "Hiển thị 1–9 / 9" đè lên.
- *(Hai hạng mục chờ chủ dự án quyết định — chính sách gửi PII sang LLM ở `R4-ai-03` và giữ bản vá `postinstall` cho React `#418` hay nâng Next 16 — được ghi chi tiết tại [docs/research/on-dinh-dong-goi/loi.md](docs/research/on-dinh-dong-goi/loi.md).)*

---

## v1.0.1 (14/12/2026)

- **Phiên bản:** `v1.0.1`
- **Ngày phát hành:** `14/12/2026`
- **Mã nguồn đối chiếu (SHA):** `85ac4150` *(nhánh `release/r2-t7`, tàu 7)*
- **Phạm vi bản vá:** bản vá trên `v1.0.0`, không đổi migration, proto, Docker Compose hay `.env`.

### Sửa lỗi

- **Trạng thái hoàn tiền khi khách hàng chịu phí trả hàng (`L-38`, P2 — `fa5f374b`):** khi yêu cầu trả hàng toàn phần đã hoàn tiền xong và phần phí gửi trả do khách hàng chịu bù đủ phần chênh, `order` chuyển cả đơn hàng và nhóm thanh toán sang trạng thái "Đã hoàn tiền" (`REFUNDED`) ở cả hai thứ tự sự kiện (trước đó danh sách đơn của người mua giữ mãi nhãn "Đang hoàn tiền"), đồng thời giữ nguyên số tiền thực hoàn (`refunded_vnd`). Chỉ áp dụng cho sự kiện hoàn tiền mới, không chạy lại cho đơn cũ (môi trường vận hành chưa có đơn trả hàng nào).
- **Mã và câu báo lỗi khi hoàn tiền thủ công vượt mức (`L-39`, P3 — `fa5f374b`):** quản trị viên tạo lệnh hoàn tiền thủ công vượt số tiền còn có thể hoàn nhận HTTP `409` với mã `REFUND_EXCEEDS_PAID` và câu báo rõ nguyên nhân, thay cho câu chung "Thông tin đã tồn tại trong hệ thống. Vui lòng kiểm tra lại." (các lời gọi nội bộ bằng token service vẫn giữ gRPC `AlreadyExists`).
- **Ẩn lựa chọn chuyển bù cho giao dịch ngoài VietQR (`L-40`, P3 — `fa5f374b`):** trang Đối soát & sổ cái chỉ hiển thị hành động "Yêu cầu chuyển bù" cho mục VietQR, không hiển thị cho ZaloPay và COD để khớp quy tắc ở máy chủ (`REF-04(b)`).
- **Website cửa hàng — khối Flash Sale trang chủ (`41edd570`, phiên 4):** khối Flash Sale trang chủ hiển thị đủ các sản phẩm nằm ngoài 500 sản phẩm tải sẵn, khắc phục việc cửa hàng có danh mục lớn bị mất khối Flash Sale (không đưa các sản phẩm bổ sung này vào lưới sản phẩm chung).

### Kiểm chứng và lỗi đã biết mới

- **Gate tàu 7 (`85ac4150`):** xanh toàn bộ — `make up` `rc=0`; `make e2e` 481 `PASS` / 0 `FAIL` / 1 `SKIP` (`TestE2E_W3B3_B1_ManualFault_SearchStoppedFallback`, như `v1.0.0`); `make e2e-web` 97/97; `make test-db` 11/11 service, 0 skip (`order` 968, `payment` 339); `make lint` 0 lỗi; `make test` 122 gói `ok`; web `lint` và `format:check` 0 lỗi, `check:data` 12/12, `test:unit` 1546/1546.
- **Kiểm chứng trên trình duyệt và PostgreSQL thật:** đi trình duyệt thật ở 390 px và 1440 px cho `L-38`, `L-39`, `L-40` đều **ĐẠT** (người mua, người bán, quản trị). Ca trả hàng một phần, ca đang `REFUNDING` và ca sự kiện đến ngược thứ tự được phủ bằng kiểm thử PostgreSQL thật (`TestPostgres_T38_BuyerFeeRefundedStatus`, 7 ca; cùng `pg_t39_l39_manual_refund_exceeds_code_user_vs_service_and_held_cap`). Phiên 4 đi trình duyệt khối Flash Sale trang chủ với sản phẩm ngoài 500 sản phẩm tải sẵn: **ĐẠT**, cửa hàng mẫu không hồi quy.
- **Lỗi đã biết mới:** **`L-41` (P3)** — danh sách đơn hàng của người bán (`/seller/orders`, ở cả 1440 px và 390 px) vẫn ghi cột "Thực nhận" cho đơn đã trả hàng và hoàn hết; để xử lý sau `v1.0.1` (theo dõi tại [docs/research/on-dinh-dong-goi/loi.md](docs/research/on-dinh-dong-goi/loi.md)).

---

## v1.0.0 (13/12/2026)

- **Phiên bản:** `v1.0.0`
- **Ngày phát hành:** `13/12/2026`
- **Mã nguồn đối chiếu (SHA):** `f3ffa54d` *(nhánh `main` sau tàu 6, ngày `13/12/2026`)*
- **Bộ nộp:**
  - Kho mã nguồn kèm tag `v1.0.0`
  - Môi trường chạy thật: `https://nexusmartai.store`
  - Hướng dẫn tự dựng cục bộ (người chấm tự build image): [docs/INSTALL.md](docs/INSTALL.md)
- **Tài liệu kiểm chứng đi kèm:** [docs/TEST_REPORT.md](docs/TEST_REPORT.md), [docs/SECURITY_REPORT.md](docs/SECURITY_REPORT.md), [docs/DEMO.md](docs/DEMO.md)

---

### 1. Tính năng chính theo nhóm Use Case

Hệ thống gồm 13 service backend (11 Go, 2 Rust), 10 cơ sở dữ liệu PostgreSQL tách biệt, Redis, NATS JetStream, Meilisearch và ứng dụng web Next.js 15. Toàn bộ luồng mua hàng diễn ra trên website cửa hàng độc lập (`(site)/s/[host]`), tách khỏi host gốc của nền tảng, Kênh Người Bán và Trang quản trị.

Đối chiếu 100 use case trong [docs/spec.md](docs/spec.md) theo bảng ma trận tại [docs/research/on-dinh-dong-goi/ma-tran-luong.md](docs/research/on-dinh-dong-goi/ma-tran-luong.md) (65 Đủ, 27 Một phần, 8 Chưa có đều thuộc mức ưu tiên Thấp — không bắt buộc cài đặt theo `docs/spec.md:39`):

| Nhóm UC | Số UC (Đủ / Một phần / Chưa có) | Tính năng đã triển khai |
|---|---|---|
| **Người mua** (`UC-B01`..`UC-B27`) | 27 (19 / 6 / 2) | Đăng ký xác thực OTP qua email, đăng nhập JWT EdDSA 15 phút + refresh token xoay vòng, quản lý phiên/thiết bị và đổi email xác thực OTP; tìm kiếm tiếng Việt có dấu/không dấu (Meilisearch + pgvector RRF) và gợi ý từ khóa; xem chi tiết sản phẩm nhiều phân loại; giỏ hàng trên Redis; đặt hàng COD, VietQR, Ví ZaloPay có `Idempotency-Key` và giữ tồn kho optimistic locking; áp mã giảm giá cửa hàng, Flash Sale; theo dõi đơn hàng và tra cứu không cần đăng nhập (`/track-order`); đổi địa chỉ đơn hàng (kèm thu/hoàn phụ phí); thử lại thanh toán; hủy đơn, yêu cầu trả hàng/hoàn tiền hoặc đổi hàng; đánh giá sản phẩm; Tin nhắn thời gian thực WebSocket kèm ảnh chống SSRF; thông báo đa kênh (trong ứng dụng, email, Web Push). |
| **Người bán** (`UC-S01`..`UC-S18`) | 18 (14 / 2 / 2) | Đăng ký mở cửa hàng và tải giấy tờ xác minh KYC; quản lý sản phẩm có biến thể và nhập CSV hàng loạt bằng job nền; xử lý đơn hàng, chuẩn bị hàng loạt, tạo vận đơn và in phiếu vận đơn; xử lý yêu cầu trả hàng/hoàn tiền và đổi hàng; quản lý mã giảm giá cửa hàng, giảm giá trực tiếp và đăng ký Flash Sale; Thiết kế website với 8 mẫu giao diện (`Declarative Theme JSON v2`), trình chỉnh sửa trực quan ↔ mã, xuất bản và khôi phục phiên bản, bộ sưu tập, trang nội dung, tên miền riêng; quản lý khách hàng (nhãn, lịch sử mua); Tin nhắn và lời chào tự động; theo dõi số dư, số dư có thể rút và tạo yêu cầu rút tiền; cấu hình Trợ lý AI riêng của cửa hàng. |
| **Quản trị** (`UC-A01`..`UC-A16`) | 16 (12 / 2 / 2) | 6 vai trò nội bộ (`super_admin`, `admin`, `moderator`, `cskh`, `accountant`, `ops`) với 56 quyền dùng chung và phê duyệt 2 người cho thao tác nhạy cảm; nhật ký hoạt động chỉ ghi thêm (`audit_logs`); duyệt cửa hàng, kiểm duyệt sản phẩm, quản lý từ khóa cấm và danh mục; quản lý người dùng và thu hồi phiên tức thì; phân xử khiếu nại trả hàng/hoàn tiền; vận hành khung giờ Flash Sale và mã giảm giá nền tảng; cấu hình hoa hồng danh mục, phương thức thanh toán và đơn vị vận chuyển; đối soát trực tuyến/COD và xử lý giao dịch lệch; hàng đợi phiếu hỗ trợ CSKH; thống kê GMV/đơn hàng và xuất CSV. |
| **Thanh toán** (`UC-PAY01`..`UC-PAY08`) | 8 (3 / 4 / 1) | Tiền lưu bằng số nguyên `int64` VND và sổ cái ghi kép trong `services/payment` (Rust); COD có kiểm tra xác thực số điện thoại và tỷ lệ bom hàng; VietQR (mock/PayOS/SePay) và Ví ZaloPay v2 (mock/sandbox); webhook ký HMAC-SHA256 thời gian hằng, chống phát lại 300 giây, idempotent theo mã giao dịch; hoàn tiền 2 bước (nhập tài khoản nhận, phê duyệt 2 người cho khoản lớn, tất toán); ký quỹ giữ tiền (mặc định 72 giờ) và chi trả người bán có trừ nợ phí; job đối soát hằng ngày và nhập tệp CSV đối soát COD; watchdog tự hủy đơn quá hạn thanh toán. |
| **Vận chuyển** (`UC-SHIP01`..`UC-SHIP08`) | 8 (3 / 5 / 0) | Sổ địa chỉ 2 cấp theo 34 tỉnh / 3.321 phường xã và quy đổi từ địa chỉ cũ 63 tỉnh 3 cấp; interface `Carrier` chung cho GHN, GHTK và MockExpress có timeout, retry backoff, circuit breaker và bảng phí dự phòng; tạo vận đơn chiều đi và vận đơn trả hàng; webhook trạng thái idempotent kèm job polling dự phòng; xử lý giao thất bại và yêu cầu giao lại (tối đa 3 lần); hủy vận đơn trước khi lấy hàng; cấu hình kho lấy hàng và chính sách miễn phí vận chuyển của cửa hàng. |
| **Trợ lý AI** (`UC-AI01`..`UC-AI14`) | 14 (9 / 4 / 1) | Tư vấn sản phẩm bằng RAG trên pgvector/Meilisearch cô lập theo cửa hàng, phản hồi streaming SSE; tra cứu đơn hàng và trả thẻ xác nhận thêm vào giỏ chạy bằng JWT người dùng (không có quyền riêng); hỏi đáp chính sách nền tảng và câu hỏi thường gặp của cửa hàng; chuyển hội thoại cho nhân viên cửa hàng và tạo phiếu hỗ trợ; tóm tắt đánh giá sản phẩm, sinh mô tả sản phẩm và gợi ý trả lời Tin nhắn; Báo cáo AI cho người bán; thu phản hồi người dùng, bộ đánh giá 100 câu và 36 ca prompt injection; guardrail đầu vào/đầu ra và kiểm soát hạn mức/ngân sách ngày theo cửa hàng. |
| **Vận hành — AIOps & CI/CD** (`UC-OPS01`..`UC-OPS09`) | 9 (5 / 4 / 0) | Log JSON có `trace_id` che PII/secret; chỉ số RED Prometheus, trace OpenTelemetry về Tempo, 4 bảng điều khiển Grafana, 24 quy tắc SLO và cảnh báo qua Telegram relay; dịch vụ `aiops` (Rust) phát hiện bất thường bằng Z-score + EWMA, gom ngữ cảnh Loki/Tempo và tự khắc phục theo allowlist (`dry-run` mặc định); 14 Helm chart cho `staging`/`production`, HPA cho `gateway`/`order`/`search` và rollback một lệnh; sao lưu mọi cơ sở dữ liệu và diễn tập khôi phục đối chiếu số dòng; CI/CD và quét bảo mật chạy tay (`workflow_dispatch`). |

---

### 2. Thay đổi trong vòng ổn định sau buổi trình bày 12/12

Từ bản triển khai ngày 12/12 (`ece3af9c`) đến `f3ffa54d`, 6 phiên làm việc song song đã gom thay đổi qua 6 tàu phát hành (`r2-t1`..`r2-t6`) và chuyến riêng hoàn phụ phí đổi địa chỉ:

#### An toàn tiền, sổ cái và hoàn tiền

- **Hoàn phụ phí đổi địa chỉ (`L-29`, `7e4ead88`, `da0f0989`):** đơn trả trước đã đóng thêm phụ phí đổi địa chỉ (`address-surcharge:<change_id>`) được đóng băng kế hoạch hoàn tiền theo từng giao dịch thanh toán (`refund_legs_json`, `compensation_refund_legs_json`), hoàn đúng từng khoản thay vì gộp vào giao dịch gốc gây `REFUND_EXCEEDS_PAID`. Phụ phí được quyết toán khi đơn hoàn tất; phụ phí của yêu cầu đổi địa chỉ đã hủy (`ABORTED`) được watchdog hoàn lại đến khi xong (`surcharge_refund_done`). Ngưỡng phê duyệt 2 người cho khoản hoàn lớn tính trên tổng thao tác (`operation_total_vnd`).
- **Hiển thị đủ mọi lệnh hoàn cho người mua (`L-37`, `4c5cd549`, `7742bf7c`):** `ListRefunds(order_id)` trả đầy đủ cả lệnh hoàn phụ phí khớp đúng đơn hàng, cửa hàng và người mua, giữ nguyên phân quyền theo đối tượng. Trang chi tiết đơn của người mua liệt kê từng lệnh hoàn và cho nhập một tài khoản ngân hàng nhận tiền áp dụng cho mọi lệnh đang chờ; hộp thoại trả hàng của người bán trước `REFUNDING` thống nhất trừ phí trả hàng do khách hàng chịu.
- **Trả hàng một phần và phí trả hàng (`L-30`, `60d91245`):** khi phí trả hàng do khách hàng chịu vượt giá trị món trả, sổ cái chỉ trừ ký quỹ tối đa bằng phần đã giữ lại của khách (`buyer_fee_withheld_vnd`), phần chênh hạch toán về nền tảng thay vì trừ vào tiền món giữ lại của người bán.
- **Khóa phí trả hàng khi `REFUNDING`, giới hạn chuyển bù `VIETQR` và giữ mã vận đơn COD đã đối soát (`L-33`, `dc518e70`):**
  - `REF-03`: ghi nhận phí vận chuyển hoàn hàng do người mua chịu ngay khi yêu cầu trả hàng chuyển sang `REFUNDING` (sau khi mọi lệnh hoàn đã tạo và không chờ duyệt hai người), khóa mức hoàn tối đa trước khi lệnh hoàn VietQR/COD tất toán, đồng thời giữ tính idempotent theo `return_id`.
  - `REF-04(b)`: chỉ cho phép hành động chuyển bù (`REQUEST_TOPUP`) đối với thanh toán `VIETQR`, từ chối `ZALOPAY` bằng mã `RECONCILIATION_TOPUP_NOT_APPLICABLE`.
  - `COD-02`: sự kiện `order.delivered` đến muộn không ghi đè `tracking_code` và `carrier_code` trên phân bổ COD đã đối soát CSV (`cod_reconciled_at IS NOT NULL`).
- **Thứ tự trừ hoàn tiền sau quyết toán và rút tiền trừ nợ phí (`L-31`, `L-32`, `359270a7`; `withdrawable_vnd`, `f02097bf`, `c1c9d3df`, `3c69fe33`, `a20dba0f`):** hoàn tiền sau quyết toán cho đơn đã giải ngân (`released`) trừ `seller_available` trước `seller_pending`; yêu cầu rút tiền khóa đồng thời `seller_fee_receivable` và chặn rút vượt `available - fee_receivable`; `GetSellerBalance` trả thêm `withdrawable_vnd` và trang Tài chính Kênh Người Bán hiển thị, giới hạn rút theo số dư có thể rút.
- **Đối soát, tất toán và đổi hàng (`L-02`, `L-06`, `945843b8`; `E-02`, `f6b2fd9b`):** gom lô ghi nhận các giao dịch trực tuyến đã khớp khi chạy đối soát (kèm ngân sách timeout 60 giây tại gateway, khắc phục lỗi 504); trả mã `FAILED_PRECONDITION` đúng chuẩn khi tất toán hoàn tiền thiếu tài khoản và ghi chú; chặn đổi sang phân loại có giá cao hơn phân loại đã mua (`409 EXCHANGE_PRICE_HIGHER`).

#### Bảo mật và phân quyền

- **Siết RPC nội bộ (`v-07`, `v-14`, `v-16` — `33a5db21`, `925193c4`):** `ProductService.ReserveStock`, `ShippingService.CreateShipment`, `PaymentService.CreatePayment` và `CancelPayment` chỉ nhận token `order-service`, kèm kiểm định cấu trúc `idempotency_key`.
- **Phân quyền quản trị, người bán và phiên đăng nhập (`v-01`, `v-26`, `v-17`, `v-22`, `v-31`, `v-32`):** tách quyền `fees.category.write` khi sửa hoa hồng danh mục (`edfc19d5`, `13f39215`); lọc chặt danh sách Flash Sale Kênh Người Bán theo `claims.ShopID`; gắn mã handoff đăng nhập với phiên nguồn còn sống và kiểm thu hồi (`63451376`); che số điện thoại trên danh sách đơn hàng quản trị (`3d190c47`); khóa advisory theo host và cấm nhận/xóa bản ghi DNS ngoài sở hữu khi đổi tên miền phụ (`67d6bf01`); không đặt `Cache-Control: public` cho `/api/shops/locations` khi có phiên hoặc `Set-Cookie` (`13f39215`).
- **SSRF, Trợ lý AI và cổng vận hành (`v-11`, `E-01`, `v-09`, `v-10`, `v-13`, `v-36`):** chặn đủ dải IP đặc biệt/NAT64 và giới hạn cổng cho ảnh Tin nhắn (`eadaf8f6`); tách circuit breaker theo origin và bổ sung dải IP cấm cho Web Push (`add9fb20`); bỏ tự xác nhận thêm giỏ phía máy chủ của Trợ lý AI (`1a6ec392`, `02fdd431`, `8827206f`) và chỉ bật công cụ báo cáo cửa hàng trên đúng website của cửa hàng đó (`348f8701`); bắt buộc khóa service riêng cho `assistant` và fail-closed khi kiểm từ khóa cấm lúc lưu hồ sơ (`39ea971b`, `d5b4519d`); bỏ lỗi thô ở `/readyz` và không fallback kiểm tra IP khi đặt `METRICS_TOKEN` (`de054d96`, `4aebfbfc`).

#### Nghiệp vụ backend, thông báo và ổn định kiểm thử

- **Cache website cửa hàng (`L-14`, `L-14b` — `c8a4e6dd`, `3bedb313`):** bỏ Next fetch cache cho tra cứu website theo host và dữ liệu thương mại ngắn hạn để tránh hiển thị bản cũ sau khi xuất bản hoặc sau khi máy chủ tạm ngủ.
- **Tồn kho, thông báo và tìm kiếm (`L-15`, `L-18`, `L-21`, `L-26`, `3d190c47`; `L-16`, `8571c6b8`; `L-17`, `8a42705d`, `9f3002c4`; `L-03`, `b50f6b79`; `L-27`, `c335a656`):** cộng lại tồn kho ngay khi người bán xác nhận đã nhận hàng trả về; giữ gửi Web Push khi SMTP thử lại; gộp sự kiện trả hàng tránh gửi hai email trùng; tách email "Đang hoàn tiền" và "Đã hoàn tiền" khi đối soát VietQR; thông báo tới nhân viên quản trị có quyền phù hợp khi có khiếu nại trả hàng `ESCALATED` hoặc phiếu hỗ trợ chưa có người nhận (thêm `UserService.ListStaffByCapability`); tăng tốc dựng lại chỉ mục tìm kiếm với lô 500 và khóa một truy vấn; bổ sung `user_used_count`/`user_remaining` cho Flash Sale.
- **Quản trị, Tin nhắn, dòng thời gian đơn và đóng gói chạy sạch (`L-01`, `L-04`, `L-05`, `L-07`, `L-19`, `L-22`, `L-24`, `L-28`):** sửa bài test lời chào tự động theo luật 24 giờ (`eadaf8f6`); `scripts/test-db.sh` chạy hết 11 service rồi tổng hợp kết quả (`a3600fbd`); trang quản trị phân biệt lỗi quá tải 429/503 với lỗi phiên, chỉ đếm và duyệt suất Flash Sale chưa kết thúc (`ff0a2b5e`); ánh xạ rõ các mã lỗi nghiệp vụ (`713d3fa5`); hiển thị tên khách hàng trong danh sách Tin nhắn (`5fd1f7d5`) và đếm huy hiệu theo số hội thoại chưa đọc (`c70531dc`); chống trùng số điện thoại trong `e2e-web` (`c786dd2a`); dùng `clock_timestamp()` trong `InsertTimelineEvent` (`329c69c3`) để các bước bắc cầu `PREPARING → SHIPPING → DELIVERED/RETURNED` trong cùng transaction luôn hiển thị đúng thứ tự ở cả người mua, người bán và quản trị; hoàn thiện `make demo` chạy trọn vẹn trên bản clone sạch không cần sửa tay tệp nào nhờ tự sinh ảnh thay thế PNG một màu ở hồ sơ `dev` (`4357a211`) và sửa `tools/seed/seed.mjs` dùng biến `SEED_CATALOG_HOST_GRPC_ADDR` thay vì đọc nhầm `PRODUCT_GRPC_ADDR` (`934a6040`).

#### Cải thiện giao diện, luồng người dùng và câu chữ

- **Website cửa hàng:** sửa Mua ngay cộng dồn số lượng, đồng bộ tạm tính giỏ hàng, giữ ý định mua qua đăng nhập/đăng ký OTP, chặn đặt hàng khi giỏ thay đổi ở tab khác, hiển thị rõ số tiền hoàn dự kiến trên phiếu trả hàng, đơn giản hóa trang chi tiết đơn (một dòng thời gian, nút "In / Lưu PDF", trạng thái gọn cho tài khoản nhận hoàn), hướng dẫn rõ khi đổi phân loại hết kích cỡ, thanh trạng thái tải khi chuyển trang, tải đủ phân loại đổi hàng và khung Flash Sale trên cửa hàng danh mục lớn (`L-35`, `d6b0949d`, `7b9733a4`, `3b665699`, `8147d536`), và hiển thị kèm ngày kết thúc trên nhãn Flash Sale trang chủ (kể cả khung xem trước) khi đợt kéo dài nhiều ngày (`f825f524`).
- **Kênh Người Bán:** gom menu còn 12 mục, đưa việc cần làm lên đầu trang, tách rõ các tab đơn hàng và ẩn dòng tab cũ khi đang tải, thêm xác nhận khi chuẩn bị hàng loạt, hủy đơn theo lý do có sẵn, ô chọn Danh mục có tìm kiếm, ẩn/hiện hàng loạt sản phẩm, sửa đếm đơn hoàn tất trên trang Tài chính (`L-20`), đồng bộ huy hiệu Tin nhắn/chuông thông báo và sửa tràn giao diện ở 390 px.
- **Thiết kế website:** mở thẳng tab Tùy chỉnh khi đã có website, chọn khối trực tiếp trên khung xem trước, hoàn tác/làm lại 50 bước, kéo thả sắp xếp khối, hộp chọn khối có hình phác, cảnh báo rời trang khi chưa lưu và hoàn tác đổi mẫu, hiển thị dữ liệu thật khi xem trước, ẩn mục Flash Sale khi không có đợt, áp giảm giá cửa hàng trên bộ sưu tập và chỉnh bố cục hero ở 390 px.
- **Trợ lý AI:** trang cài đặt riêng của cửa hàng (bật/tắt, tên, lời chào, mức giọng Trang trọng/Thân thiện, tối đa 30 câu hỏi thường gặp, chủ đề luôn chuyển nhân viên, khung hỏi thử không tạo phiếu thật, lịch sử hội thoại 30 ngày), bổ sung chính sách đã xuất bản của cửa hàng vào RAG, dùng giờ làm việc của `chat`, cập nhật trạng thái phiếu khi người bán trả lời, nâng cấp Báo cáo AI theo ý định câu hỏi, không trừ ngân sách ngày ở chế độ mock và hiển thị đủ 6 tài liệu chính sách gốc trên Trang quản trị.
- **Câu chữ và thông báo:** thống nhất thuật ngữ và giọng văn theo `.agents/briefs/thuat-ngu-chuan/glossary.md`, giảm xuống còn 1 email cho mỗi sự kiện đơn hàng, hiển thị tên cửa hàng trên email đơn hàng, bổ sung liên kết quản lý cho email người bán và thông tin phương thức/thời gian hoàn tiền.

---

### 3. Migration mới so với bản trình bày 12/12 (`ece3af9c`)

Kiểm tra bằng `git log --diff-filter=A` trên `services/*/migrations` và `services/promotion/internal/store/migrations` từ commit `ece3af9c` đến `f3ffa54d`: có **3 tệp migration mới**, tất cả đều forward-only và tương thích ngược khi khởi động:

| Service | Tệp migration | Commit | Tóm tắt thay đổi schema |
|---|---|---|---|
| `assistant` | `services/assistant/migrations/000006_assistant_shop_profile.sql` | `c9142613` | Tạo bảng `assistant_shop_profiles` và `assistant_shop_knowledge`; thêm cột `is_preview` (`assistant_conversations`), `conversation_id` (`assistant_usage_logs`), `first_response_at` (`assistant_handoff_tickets`) cùng các chỉ mục tương ứng. |
| `order` | `services/order/migrations/0027_return_buyer_fee_withheld.sql` | `60d91245` | Thêm cột `return_requests.buyer_fee_withheld_vnd BIGINT` (kiểm `>= 0`) để lưu phần phí trả hàng giữ lại từ khách hàng trên trả hàng một phần (`L-30`). |
| `order` | `services/order/migrations/0028_order_refund_legs_and_surcharge_refund.sql` | `7e4ead88` | Thêm cột `return_requests.refund_legs_json JSONB`, `orders.compensation_refund_legs_json JSONB`, `order_address_changes.surcharge_refund_done BOOLEAN` và partial index cho watchdog hoàn phụ phí đổi địa chỉ bị hủy (`L-29`). |

Các service còn lại (`user`, `product`, `promotion`, `payment`, `shipping`, `notification`, `search`, `chat`) không có tệp migration mới sau `ece3af9c`.

---

### 4. Giới hạn đã biết

#### 4.1. 8 Use Case ưu tiên Thấp chưa cài đặt

Theo `docs/spec.md:39` ("Use case mức Thấp chỉ đặc tả, không bắt buộc cài đặt"), 8 UC sau không cài đặt trong bản `v1.0.0` (nguồn: `docs/research/on-dinh-dong-goi/ma-tran-luong.md:18-32`):

| Mã UC | Tên use case | Ghi chú |
|---|---|---|
| `UC-A08` | Quản lý banner và trang chủ sàn | Đã bỏ sàn chung, không còn phạm vi áp dụng. |
| `UC-A16` | Phát hiện gian lận | Chưa có job chấm điểm rủi ro và hàng đợi gian lận. |
| `UC-AI08` | Tìm kiếm bằng hình ảnh | Chưa cài đặt. |
| `UC-B24` | Người mua báo cáo sản phẩm hoặc cửa hàng | Chưa cài đặt. |
| `UC-B27` | Xóa tài khoản, yêu cầu dữ liệu cá nhân | Chưa cài đặt. |
| `UC-PAY08` | Xuất biên nhận đơn hàng | Chưa cài đặt. |
| `UC-S14` | Nhân viên cửa hàng | Chưa cài đặt; mỗi cửa hàng dùng một tài khoản người bán. |
| `UC-S16` | Trả lời đánh giá | Chưa cài đặt. |

#### 4.2. Chế độ tích hợp ngoài và phạm vi vận hành

- **VietQR và Ví ZaloPay chạy chế độ mock** trên môi trường cục bộ và môi trường vận hành hiện tại (`VIETQR_MODE=mock`, `ZALOPAY_MODE=mock`); tương tự với GHN/GHTK, chi hộ ngân hàng (`MOCKBANK-*`), LLM (`LLM_MODE=mock`), embedding (`EMBED_MODE=mock`), Cloudflare DNS (`CF_MODE=mock`) và SMTP cục bộ (Mailpit). Google OAuth đang tắt.
- Trước khi bật chế độ thật cho PayOS, đơn vị vận chuyển, Google OAuth hoặc tên miền riêng Cloudflare, cần hoàn thành các mục bảo mật chặn bật live (`v-04`, `v-05`, `v-19`, `v-20`, `v-35`, `v-37`) ghi trong [docs/SECURITY_REPORT.md](docs/SECURITY_REPORT.md).

#### 4.3. Các mục để sau bản phát hành

- **Nhóm lỗi biên sổ cái/đối soát `L-33` (sửa một phần ở `dc518e70`):** 3 mục thuộc đường chạy thật trên prod (`REF-03`, `REF-04(b)`, `COD-02`) đã được sửa; các mục còn lại để sau `v1.0.0` gồm `PAY-03` (trạng thái chi hộ thất bại khi nối ngân hàng thật), `COD-03` (đối soát COD trên đơn đã hủy), `IDEM-02` (race đồng thời khi xác nhận bù VietQR `REQUEST_TOPUP`), `ESC-03` (`hold_hours = 0`), `REF-04(a)` và `PAY-02` (chỉ kênh `MARKETPLACE`), `COD-01`/`FEE-02` (chỉ khi phí COD `> 0 bps`), cùng 3 mục biên P3 (`FEE-01`, `FEE-03`, `IDEM-03`). Chi tiết hiện trạng từng mục xem [docs/SECURITY_REPORT.md](docs/SECURITY_REPORT.md) mục 5.4.
- **Các mục kỹ thuật còn mở trong [docs/research/on-dinh-dong-goi/loi.md](docs/research/on-dinh-dong-goi/loi.md):**
  - `L-09` (một phần): chạy `make e2e` để lại dữ liệu kiểm thử trên cửa hàng mẫu; môi trường demo sạch cần dựng mới và chỉ chạy `make seed`.
  - `L-25` (P3): khung Flash Sale đã kết thúc trên giao diện Kênh Người Bán hiển thị "Khung giờ đã kết thúc" thay vì tên khung cũ.
  - `L-36` (P3): một số bài kiểm thử tích hợp phụ thuộc đồng hồ thực (`payment` watchdog, `order`/`shipping` outbox lease) có thể không ổn định khi máy chịu tải CPU rất cao; chạy lại khi máy rảnh đều đạt.
- **Các hạng mục bảo mật mức P2/P3 còn mở:** thu hồi `jti` ở tầng gRPC nội bộ, SSE thanh toán và phiên thiết bị khác (`v-06`, `v-15`, `v-18`, `v-21`); tách tài khoản PostgreSQL không có quyền `SUPERUSER` theo từng service (`v-02`); bật xác thực, TLS và ACL theo subject trên NATS nội bộ (`ARCH-01`); bật xác thực `/metrics` của gateway và đồng bộ `METRICS_TOKEN` với Prometheus (`v-13`, `v-36`); xem đầy đủ tại [docs/SECURITY_REPORT.md](docs/SECURITY_REPORT.md).
- **Tải đồng thời 200 VU đặt hàng (`PLT-07`):** trên một replica Docker Compose không áp giới hạn tần suất, độ trễ vượt ngưỡng đặc tả; triển khai chịu tải cao cần chạy đa replica với HPA Kubernetes (chi tiết tại [docs/TEST_REPORT.md](docs/TEST_REPORT.md)).

#### 4.4. Sự cố vận hành khi phát hành

Trong khoảng **23:16–23:59 ngày 13/12/2026**, máy `pve2` (máy chạy prod cũ) được bật lại khiến container `cloudflared` cũ trên đó tự khởi động theo restart policy và nối vào tunnel prod `9af59fc4`. Lưu lượng bị chia khoảng 50/50 giữa prod và bản cũ trên `pve2`, làm trang gặp lỗi `404` khi tải các chunk JS. Lượt kiểm tra nhanh (smoke) sau khi triển khai bản này đã phát hiện lỗi và sự cố được xử lý lúc **23:59** bằng cách dừng container `cloudflared` trên `pve2` và đặt `restart=no`. Trong khoảng thời gian đó, `pve2` không nhận đơn hàng, tài khoản hay token mới nào. Việc còn lại thuộc chủ dự án là xóa hoặc đổi thông tin xác thực (credentials) của tunnel trên `pve2`.

---

### 5. Cài đặt và nâng cấp

- **Dựng mới từ đầu trên máy cục bộ:** làm theo [docs/INSTALL.md](docs/INSTALL.md) (yêu cầu môi trường, biến `.env`, lệnh `make demo`, khắc phục sự cố) và kịch bản trình diễn tại [docs/DEMO.md](docs/DEMO.md).
- **Nâng cấp tại chỗ từ nhánh `phase-0b` (`a98ea3d`):** làm theo đầy đủ 8 bước sao lưu, cập nhật biến môi trường, đổi volume Meilisearch, chạy migration và reindex tại [docs/UPGRADE_FROM_PHASE_0B.md](docs/UPGRADE_FROM_PHASE_0B.md).
- **Nâng cấp từ bản trình bày 12/12 (`ece3af9c`):** toàn bộ 3 migration mới ở mục 3 tự áp dụng khi khởi động service tương ứng. Nếu môi trường đang có đơn trả trước đã đóng phụ phí đổi địa chỉ trong cửa sổ triển khai `order 0028`, kiểm tra theo [docs/research/on-dinh-dong-goi/runbook-t27-phu-phi.md](docs/research/on-dinh-dong-goi/runbook-t27-phu-phi.md).
