<!-- agy ux-researcher (gemini-4-neon-xhigh), conversation 69496739-2394-402c-a6c4-128d1fe66db8, 1 lượt, 351 s, 12/12/2026. Chưa kiểm chéo trừ khi ghi rõ ở de-xuat.md. -->

# Nghiên cứu UX: Shopee Chat, Trả lời tự động & Trợ lý Chat AI (Kênh Người Bán VN)

*Phạm vi & mốc thời gian:* Kênh Người Bán Shopee Việt Nam (`banhang.shopee.vn/edu`), Trung tâm Hỗ trợ (`help.shopee.vn` — **Điều khoản Dịch vụ Shopee AI** bản **28/08/2025**, **Điều khoản Dịch vụ Chatbot** bản **22/12/2025**), đối chiếu thêm tài liệu Shopee ĐNA (`seller.shopee.sg`, `seller.shopee.com.my`), tra cứu **12/2026** *(các bài trên `banhang.shopee.vn/edu/article/...` không hiển thị công khai ngày đăng trong bản lập chỉ mục)*.

> **Kiểm chéo của manager (12/12/2026):**
>
> - Hai URL `banhang.shopee.vn/edu/article/13596` và `/13670` mà báo cáo dẫn đều trả trang 404. Chưa đọc được nguồn chính thức nào của Shopee cho khu này.
> - Chrome đã đăng nhập Shopee nhưng tài khoản chưa mở shop: mọi trang Kênh Người Bán chuyển về trang đăng ký người bán, nên chưa xem tận mắt được (xem `shopee-tan-mat.md`).
> - Nguồn thứ cấp [BigSeller, 11/2025](https://www.bigseller.com/blog/articleDetails/tro-ly-chat-ai-tren-shopee-la-gi.4029.htm):
>   - **xác nhận** có "Trợ lý Chat AI" bật/tắt trong Kênh Người Bán, chạy 24/7, chỉ hỗ trợ tiếng Việt;
>   - **xác nhận** hội thoại chuyển về "Chưa phản hồi" kèm tóm tắt khi khách bấm không thích hoặc đòi gặp người bán;
>   - **trái với báo cáo**: ghi rằng câu trả lời của AI **có** tính vào tỉ lệ và thời gian phản hồi chat;
>   - **không thấy** "chat mô phỏng".
> - Hạ mọi con số và luồng dưới đây xuống mức `inferred` cho tới khi xem được tận mắt.

---

## 1. Tóm tắt luồng chính của Shopee

Shopee tách tự động hóa chat thành **3 tầng phối hợp** theo thứ tự ưu tiên rõ ràng trong mục **Chăm sóc Khách hàng**:

1. **Tầng Hỏi - Đáp (`Hỏi - Đáp` / FAQ) & Tin nhắn tự động:** Khi bật đồng thời, người mua mở khung chat thấy **thẻ Hỏi - Đáp** trước (lời chào + nút câu hỏi theo chủ đề *Thông tin chung, Sản phẩm, Đơn hàng* + nút *"Chat với nhân viên của Shop"*). Chỉ khi khách bấm gặp nhân viên, hệ thống mới gửi **Tin nhắn tự động tiêu chuẩn** (tối đa 1 lần/24h/khách) hoặc **Tin nhắn ngoài giờ** (nếu ngoài khung giờ làm việc).
2. **Tầng Trợ lý Chat AI (`Trả lời thông minh`):** Bật trong 3–4 thao tác (`Quản lý Chat > Trợ lý Chat AI > bật Trả lời thông minh > chọn lịch 24/7 hoặc tùy chỉnh > Xác nhận`). Mặc định khuyến nghị chạy **24 giờ**, tự trả lời trực tiếp dựa trên mô tả sản phẩm, tồn kho, trạng thái đơn và FAQ; có **ô chat mô phỏng** để người bán thử trước khi bật.
3. **Tầng chuyển giao & phản hồi thủ công:** Nếu AI không hiểu, khách bấm **Không thích** hoặc yêu cầu gặp người bán, hội thoại bị gắn nhãn **Chưa phản hồi** kèm lịch sử hỏi-đáp để nhân viên dùng **Phím tắt tin nhắn** xử lý trong hạn **12 giờ** nhằm giữ chỉ số CRR/CRT.

---

## 2. Bảng tổng hợp hành vi, giới hạn và gợi ý cho NexusMart

| Hạng mục | Shopee làm gì (hành vi, trạng thái, giới hạn) | Bằng chứng (URL) | Observed / Inferred | Gợi ý cho NexusMart |
| :--- | :--- | :--- | :--- | :--- |
| **Tin nhắn tự động** | 2 loại: *Tiêu chuẩn* (Web & App, gửi tối đa 1 lần/24h/khách) và *Ngoài giờ* (chỉ Web). Tối đa **600 ký tự**, cho chèn link nội bộ Shopee & emoji. Ngoài giờ ưu tiên thay thế bản tiêu chuẩn. | `https://banhang.shopee.vn/edu` | `observed` | Thêm cấu hình câu chào & tin nhắn ngoài giờ trong trang cài đặt Trợ lý AI; giữ cơ chế chống lặp 24h. |
| **Phím tắt tin nhắn (Quick Replies)** | Web: tối đa **25 nhóm × 20 mẫu** (App: tối đa **20 mẫu**). Dùng khi chat thủ công; **được tính** vào CRR. Giới hạn ký tự riêng: không thấy số chính thức trên VN (nguồn thứ cấp suy luận 600 ký tự). | `https://banhang.shopee.vn/edu` (ký tự: Nhanh.vn) | `observed` (số mẫu); `inferred` (600 ký tự) | Bổ sung kho mẫu câu nhanh cạnh nút "Gợi ý trả lời AI" trong hộp thư người bán để xử lý câu lặp lại không tốn token. |
| **Hỏi - Đáp (FAQ)** | Hiện dạng thẻ câu chào + nút gợi ý trong khung chat (3 chủ đề: *Thông tin chung, Sản phẩm, Đơn hàng*) + nút *"Chat với nhân viên"*; tối đa 1 lần/ngày/khách. Có xem trước & báo cáo CTR. Shopee MY/PH giới hạn **3 nhóm × 3 câu** (một số bản VN tới 5 câu), **80 ký tự/câu hỏi**, **500 ký tự/đáp án**. | `https://banhang.shopee.vn/edu/article/13309`, `/13175`, `/13311`, `/10777`; `https://seller.shopee.com.my/edu` | `observed` (luồng VN & giới hạn MY); `inferred` (80/500 áp cho VN) | Cho người bán tạo 3–5 nút câu hỏi gợi ý ngay trên widget Trợ lý AI (cấp nguồn cấu trúc cho RAG, giới hạn 80/500 ký tự). |
| **Trợ lý Chat AI (bật, nguồn, chủ đề)** | Công tắc *Trả lời thông minh*; lịch 24/7, *Ban đêm (20:00–08:00)*, *Cuối tuần & lễ* hoặc tùy chỉnh. Lấy dữ liệu từ mô tả/thuộc tính sản phẩm (khuyên bổ sung qua *Công cụ Tối ưu AI*: bảng size, điểm nổi bật ~20 ký tự), tồn kho, đơn hàng, thanh toán, FAQ. Tự trả lời tồn kho, tư vấn/gợi ý sản phẩm, đặt hàng, vận chuyển, hủy đơn/đổi trả cơ bản. | `https://banhang.shopee.vn/edu/article/13596`, `/13840`, `/13768`, `/13670` | `observed` | Cho người bán bật/tắt theo **lịch hoạt động** và chọn **phạm vi chủ đề** (tra sản phẩm, mã giảm giá, đơn hàng, chính sách shop) + nhập FAQ/chính sách riêng bên cạnh RAG chung của sàn. |
| **Chế độ gợi ý vs tự gửi & Chuyển giao** | Chỉ có chế độ **tự gửi** (không thấy chế độ AI soạn nháp gợi ý trong Webchat). Có **chat mô phỏng** để thử trước. Chuyển giao khi AI không hiểu, khách bấm **Không thích** hoặc đòi gặp người bán → gắn nhãn *Chưa phản hồi* + đính kèm lịch sử AI. Có nút *Pause/Resume* từng hội thoại (Shopee SG). | `https://banhang.shopee.vn/edu/article/13670`, `/13768`, `/13841`; `https://seller.shopee.sg/edu` | `observed` (VN & SG); `inferred` (Pause/Resume ở VN) | **Giữ lợi thế** có sẵn cả 2 chế độ: tự trả lời trên widget + gợi ý trả lời trong inbox. Thêm nút **Tạm dừng AI theo từng khách**, đánh giá Thích/Không thích và **ô chat thử** ngay trang cấu hình. |
| **Chỉ số Chat (CRR/CRT) & giám sát AI** | **CRR**: % chat phản hồi trong **12h** (30 ngày, tối thiểu 2 hội thoại). **Shop Yêu Thích**: CRR ≥ 80%, CRT ≤ 4h; **Yêu Thích+**: ≥ 90%, ≤ 2h; **Mall**: ≥ 90%. *Tin nhắn tự động*: **KHÔNG** tính đã phản hồi. *FAQ & AI giải quyết trọn vẹn*: **KHÔNG** tính vào CRR/CRT; chỉ tính 12h từ lúc chuyển sang người bán. Miễn trừ khi bật *Chế độ Tạm nghỉ*. Thống kê AI: *Khách truy cập, Câu hỏi được phản hồi, Đánh giá Tốt, Lịch sử AI*. | `https://banhang.shopee.vn/edu/article/13672`, `/13840`, `/13841`; `https://banhang.shopee.vn/edu` | `observed` | Tách chỉ số phản hồi AI khỏi SLA người bán; đồng hồ chờ chỉ chạy từ lúc tạo phiếu chuyển tiếp. Cho Quản trị sàn theo dõi tỉ lệ *Không thích*, *tỉ lệ chuyển tiếp* và *nhóm câu hỏi AI hay thất bại* theo từng shop. |

---

## 3. 5 điểm đáng học nhất và 3 điểm không nên học

### 5 điểm đáng học nhất
1. **Lịch hoạt động linh hoạt + Tạm dừng từng hội thoại:** Chọn 24/7, Ban đêm (20:00–08:00), Cuối tuần hoặc lịch riêng, kèm *Pause/Resume* từng khách — cực khớp thói quen chủ shop nhỏ VN (ban ngày tự chốt đơn, tối giao AI trực).
2. **Khung chat mô phỏng (Sandbox) ngay tại trang cài đặt:** Cho chủ shop gõ thử câu hỏi và bấm *Khởi động lại* trước khi bật công khai, xóa tâm lý sợ AI báo sai giá/chính sách.
3. **Luồng chuyển giao có điều kiện rõ & giữ nguyên ngữ cảnh:** Ba tín hiệu kích hoạt (AI bí / bấm Không thích / bấm gặp người bán) tự động chuyển sang phiếu hỗ trợ kèm lịch sử AI, tránh bắt khách hỏi lại từ đầu.
4. **Dữ liệu có cấu trúc thay vì bắt viết prompt:** Khai thác trực tiếp catalog, tồn kho, đơn hàng và thẻ FAQ ngắn (80/500 ký tự) giúp người bán không rành công nghệ vẫn cấu hình được trong 5 phút.
5. **Tách bạch chỉ số AI và chỉ số người bán + nhật ký hội thoại:** Không phạt tốc độ phản hồi khi AI đang xử lý; cho xem *Lịch sử Chat AI* và *Đánh giá Tốt/Không thích* để chủ shop sửa chính sách và Quản trị sàn kiểm soát chất lượng RAG.

### 3 điểm không nên học
1. **Bỏ chế độ "gợi ý trả lời" để tự gửi 100%:** Chủ shop sở hữu website riêng kiểu Shopify cần giữ chất giọng thương hiệu ở đơn giá trị cao; không nên đánh đổi chế độ gợi ý trả lời lấy tự gửi hoàn toàn.
2. **Chế tài Sao Quả Tạ & ngưỡng CRR/CRT hà khắc (12h cả lễ/Tết, ≥80–90%):** Phù hợp sàn tập trung kiểm soát SLA, nhưng quá nặng và phản tác dụng với người bán nhỏ chạy website độc lập — chỉ nên hiện chỉ số tham khảo.
3. **Chính sách chặn SĐT/link ngoài & mô hình FAQ phân nhóm đa tài khoản chính–phụ:** Website riêng của shop đương nhiên cần hotline/Zalo/trang giới thiệu riêng (không áp luật cấm "giao dịch ngoài" của sàn); còn quản trị FAQ nhiều tầng cho chuỗi shop quá phức tạp cho người bán nhỏ.

---

## 4. Người bán / quản trị chỉnh được gì?

| Thiết lập | Nơi đặt trong Kênh Người Bán (đường dẫn menu) | Giá trị mặc định | Giới hạn (ký tự / mục / nguồn) | Observed / Inferred |
| :--- | :--- | :--- | :--- | :--- |
| **Tin nhắn tự động tiêu chuẩn** | `Chăm sóc Khách hàng > Quản lý Chat (Trợ lý Chat) > Tin nhắn tự động` *(App: `Tôi > Thiết lập tài khoản / Cài đặt Chat`)* | Tắt *(chưa thấy mặc định bật trên docs)* | ≤ **600 ký tự**; tối đa **1 lần/24h/khách** | `observed` |
| **Tin nhắn tự động ngoài giờ** | `Chăm sóc Khách hàng > Quản lý Chat (Trợ lý Chat) > Tin nhắn tự động` *(chỉ Web)* | Tắt; khung giờ do shop cài | ≤ **600 ký tự**; ưu tiên thay thế bản tiêu chuẩn khi ngoài giờ | `observed` |
| **Phím tắt tin nhắn (Quick Replies)** | `Chăm sóc Khách hàng > Quản lý Chat (Trợ lý Chat) > Tin nhắn nhanh / Phím tắt tin nhắn` | Trống / nhóm mẫu cơ bản | Web: ≤ **25 nhóm × 20 mẫu**; App: ≤ **20 mẫu** *(ký tự/mẫu: không thấy số chính thức)* | `observed` (số mẫu) |
| **Hỏi - Đáp (FAQ)** | `Chăm sóc Khách hàng > Hỏi - Đáp` *(hoặc `Quản lý Chat > Hỏi - Đáp`)* | Tắt; gồm 3 nhóm chủ đề sẵn | 3 chủ đề (*Chung, Sản phẩm, Đơn hàng*); ≤ **3–5 câu/nhóm**, **80 ký tự/câu hỏi**, **500 ký tự/trả lời**; 1 lần/ngày/khách | `observed` (VN + MY); `inferred` (80/500 ở VN) |
| **Trợ lý Chat AI (`Trả lời thông minh` & lịch)** | `Chăm sóc Khách hàng > Quản lý Chat > Trợ lý Chat AI` *(hoặc `Chat > Cài đặt Chat > Cài đặt Trợ lý Chat AI`; App: `Tôi > Shop của tôi > Cài đặt > Cài đặt Chat > Cài đặt Trợ lý Chat AI`)* | Mở dần theo nhóm shop; khi bật khuyến nghị **24/7** | Chọn 24/7, *Ban đêm (20:00–08:00)*, *Cuối tuần & lễ* hoặc lịch tùy chỉnh; nguồn cố định (sản phẩm, đơn, FAQ — **không thấy** tải tệp/chỉnh prompt) | `observed` |
| **Dữ liệu bổ trợ cho AI (Bảng size, Điểm nổi bật)** | `Quản lý sản phẩm > Tất cả sản phẩm > Công cụ Tối ưu AI` | Chưa điền | Điểm nổi bật ~**20 ký tự/ý**; mô tả sản phẩm 3.000–5.000 ký tự | `observed` (công cụ); `inferred` (20 ký tự từ TukiAgency, mô tả từ Nhanh.vn) |
| **Tạm dừng AI theo hội thoại** | Khung cửa sổ chat Shopee Webchat (`Pause / Resume`) | Đang chạy theo lịch AI | Bật/tắt thủ công từng phiên chat | `observed` (Shopee SG); `inferred` (VN) |
| **Theo dõi hiệu quả & Lịch sử AI** | `Dữ Liệu > Phân tích bán hàng > Dịch vụ > Trợ lý Chat AI của cửa hàng` *(và ngay tại trang `Trợ lý Chat AI`)* | Chỉ xem (read-only) | Lọc khoảng thời gian (App: 30 ngày gần nhất); quản trị sàn giữ quyền kiểm tra/gỡ AIGC vi phạm | `observed` |

---

## 5. Nền tảng xử lý nội dung do người bán nhập thế nào?

* **Giới hạn cấu trúc:** Shopee khống chế độ dài đầu vào (600 ký tự tin nhắn tự động; 80/500 ký tự FAQ; ảnh/video chat ≤ 9 tệp, ≤ 30 MB/tệp) và **không thấy cho phép** người bán nhập system prompt hay tài liệu tự do cho AI — gián tiếp thu hẹp rủi ro lạm dụng (`observed` trên `banhang.shopee.vn/edu`, `seller.shopee.com.my`).
* **Kiểm duyệt & chế tài chat:** Hệ thống quét tự động và tiếp nhận báo cáo đối với spam hàng loạt, nội dung phản cảm/người lớn, ép hủy đơn và **Giao dịch ngoài Shopee** (SĐT, email, tên miền ngoài, MXH, từ lóng lách luật, yêu cầu chuyển khoản ngoài). Vi phạm bị cảnh báo, xóa nội dung, phạt **2 điểm Sao Quả Tạ** (cập nhật thứ Ba hằng tuần) hoặc **khóa tài khoản** (`observed` trên `banhang.shopee.vn/edu`).
* **Quy định pháp lý với AI (`Điều khoản Dịch vụ Shopee AI`, bản 28/08/2025 trên `help.shopee.vn`):** Cấm nhập dữ liệu nhạy cảm (mật khẩu, mã PIN, thông tin tài chính) vào Công cụ AI; **Điều 3.2.10** cấm *“can thiệp hoặc phá vỡ các tính năng, kiểm soát và cơ chế bảo mật, an toàn và riêng tư của Công Cụ AI”*; Shopee giữ quyền kiểm tra và gỡ bỏ Công cụ AI/nội dung AIGC bị báo cáo (`observed`).
* **Cơ chế kỹ thuật chống chèn lệnh (prompt injection) và quy trình tiền kiểm đầu vào AI:** **không thấy được** tài liệu công khai nào từ Shopee mô tả chi tiết cơ chế lọc prompt injection hoặc duyệt trước nội dung FAQ/mô tả sản phẩm trước khi đưa vào AI.
