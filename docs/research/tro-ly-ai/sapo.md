<!-- agy ux-researcher (gemini-4-neon-xhigh), conversation 490c8814-c6f5-4e2d-8e5d-418315bdf19b, 1 lượt, 296 s, 12/12/2026. Chưa kiểm chéo trừ khi ghi rõ ở de-xuat.md. -->

# Nghiên cứu UX: Chatbot AI & Trả lời tự động trên Sapo

*Phiên bản & mốc thời gian:* **Sapo OmniAI** (ra mắt 15/10/2024 tại Sapo Innovation 2024 — *inferred*, `baophapluat.vn`, `vnexpress.net`; nâng cấp **Sapo Social** thành **Chat OmniAI**). Các bài hướng dẫn trên `support.sapo.vn`/`help.sapo.vn` và `sapo.vn` truy xuất tháng 12/2026 **không hiển thị ngày đăng/cập nhật** trong bản công khai.

## 1. Tóm tắt luồng chính

Sapo tách 2 trợ lý: **Chatbot AI** trong **Chat OmniAI** (trả lời khách trên Facebook, Instagram, Zalo/Zalo OA, Shopee, TikTok) và **Trợ lý Sapo AI** (hỗ trợ chủ shop trong trang quản trị). Với **website bán hàng (Sapo Web)**, **không thấy được** widget Chatbot AI bản địa của Chat OmniAI; cửa hàng phải cài app chat bên thứ ba (`apps.sapo.vn`) hoặc dán mã nhúng (*observed*, `help.sapo.vn`).

Luồng tạo Chatbot AI gồm 5 bước chính (*observed*, `support.sapo.vn/them-moi-kich-ban-chatbot-ai`):
1. Cấp quyền `Công cụ > Chatbot AI` tại `Chat OmniAI > Cấu hình > Phân quyền` và kết nối kênh.
2. Vào `Chat OmniAI > Công cụ > Chatbot AI` → `Thêm mới` → đặt tên, chọn kênh và trang/gian hàng.
3. Cấu hình **Cá nhân hóa Prompt** (chọn mẫu ngành hàng hoặc tự nhập), chế độ phản hồi, khung giờ, công tắc hành vi.
4. Nạp kiến thức: đồng bộ **Sản phẩm/Đơn hàng**, chỉnh **6 Tình huống mặc định**, thêm **FAQ**, tải **Tài liệu**.
5. Chạy thử tại khung **Xem trước AI phản hồi**, rồi bấm `Lưu` và kích hoạt.

**Mặc định quan trọng:** tối đa **01 kịch bản Chatbot AI đang kích hoạt/trang**; AI chỉ tư vấn sản phẩm có **Tồn kho > 0** (trừ khi bật tùy chọn tư vấn hàng hết); 6 tình huống mặc định không thể xóa, chỉ bật/tắt hoặc chuyển người xử lý.

## 2. Chi tiết theo hạng mục & Gợi ý cho NexusMart

| Hạng mục | Sapo làm gì (hành vi, trạng thái, giới hạn) | Bằng chứng (URL) | Loại | Gợi ý cho NexusMart |
| :--- | :--- | :--- | :--- | :--- |
| **Tên gọi & Kênh hỗ trợ** | **Chat OmniAI** gom Facebook, Instagram, Zalo/Zalo OA, Shopee, TikTok. Website Sapo Web chỉ đồng bộ đơn/khách, không thấy widget Chatbot AI bản địa (dùng app ngoài như Subiz/Zotabox hoặc mã nhúng). | `https://www.sapo.vn/omniai.html`, `https://apps.sapo.vn/`, `https://help.sapo.vn` | observed | Giữ lợi thế widget **Trợ lý AI** bản địa ngay trên website từng shop; không cần ôm kênh MXH lúc này. |
| **Danh tính & Giọng điệu** | Đặt tên kịch bản; **Cá nhân hóa Prompt** (lĩnh vực, xưng hô, phong cách, từ viết tắt) có mẫu gợi ý theo ngành (thời trang, mỹ phẩm, mẹ & bé); công tắc `Giới thiệu là AI trước khi trả lời`. | `https://support.sapo.vn/cac-meo-toi-uu-khi-thiet-lap-chatbot-ai`, `https://support.sapo.vn/van-hanh-chatbot-ai-hieu-qua-hon-voi-cac-nang-cap-tai-man-onboarding` | observed | Cho shop chọn ngành hàng + xưng hô + lời chào dạng mẫu có sẵn thay vì bắt tự viết prompt từ đầu. |
| **Kiến thức & Tình huống** | Đọc trực tiếp **Sản phẩm** (`Tồn kho > 0`) & **Đơn hàng**; **6 Tình huống mặc định** (Tư vấn SP, Tồn kho, Chốt đơn, Tra cứu đơn, Đổi thông tin đơn, Yêu cầu hủy đơn); **FAQ** (600 ký tự/câu hỏi, hỗ trợ chuẩn bị file Excel 2 cột); **Tài liệu** tối đa 10 file (`.xlsx/.xls/.docx/.pdf`). | `https://support.sapo.vn/them-moi-kich-ban-chatbot-ai`, `https://support.sapo.vn/cac-meo-toi-uu-khi-thiet-lap-chatbot-ai`, `https://help.sapo.vn` | observed | Tạo bộ tình huống mặc định gắn đúng tool NexusMart (tra SP, mã giảm giá, tra đơn, thêm giỏ, hủy/khiếu nại) cho phép bật/tắt & chọn AI/Người xử lý. |
| **Từ khóa & Kịch bản cứng** | Tách riêng **Chatbot kịch bản**, **Chatbot trả lời theo từ khóa** (`Tin nhắn là` / `Tin nhắn bao gồm`), **Menu mặc định** (nút bấm nhanh), phản hồi/ẩn bình luận. | `https://help.sapo.vn` (*Chatbot trả lời theo từ khóa*, *Menu mặc định*) | observed | Không cần dựng trình kéo-thả kịch bản phức tạp; chỉ nên bổ sung 3–5 nút **Câu hỏi gợi ý nhanh** mở đầu widget. |
| **Chuyển sang nhân viên** | 4 lối: công tắc `Chuyển cho nhân viên khi AI không hiểu` (theo quy tắc phân chia hội thoại); chọn `Người xử lý = Nhân viên` ở Tình huống mặc định/FAQ; nhân viên gõ tin sẽ bật hộp xác nhận tạm dừng AI; nút bật/tắt AI từng hội thoại. Từ khóa khách tự gọi nhân viên hoặc hẹn giờ tự bật lại AI: **không thấy được**. | `https://support.sapo.vn/van-hanh-chatbot-ai-hieu-qua-hon-voi-cac-nang-cap-tai-man-onboarding`, `https://help.sapo.vn` | observed | Hỗ trợ chuyển sang chat/tạo phiếu hỗ trợ khi AI không chắc, khi khách chọn nút "Gặp chủ shop", hoặc khi câu hỏi khớp tình huống nhạy cảm (hủy/đổi trả). |
| **Giờ làm việc & Ngoài giờ** | Cấu hình chung khung `Làm việc` và `Vắng mặt`; gán Chatbot AI chạy `Cả ngày` / `Làm việc` / `Vắng mặt` / khung giờ tùy chỉnh (hỗ trợ qua đêm, vd `20:00–06:00`). Có `Tự động phản hồi tin nhắn` cho `Tin nhắn đầu tiên` lúc vắng mặt. | `https://help.sapo.vn` (*Sử dụng công cụ tự động phản hồi tin nhắn kênh Chat OmniAI*) | observed | Cho shop cài giờ trực để widget đổi thông báo hẹn phản hồi khi tạo phiếu hỗ trợ ngoài giờ. |
| **Chế độ hoạt động & Bám đuổi** | Chọn `AI phản hồi tự động` hoặc `AI gợi ý câu trả lời`. Có **AI bám đuổi** khi khách ngừng nhắn (tối đa 3 lượt, điều kiện AND/OR, khung giờ riêng, cần Sapo GO Extension). | `https://help.sapo.vn` (*Cấu hình tính năng AI bám đuổi...*) | observed | Giữ 2 chế độ độc lập (widget tự động vs gợi ý trả lời Seller Center) nhưng **bỏ** AI bám đuổi. |
| **Chạy thử (Preview)** | Có khung **Xem trước AI phản hồi** trong màn cài đặt: gõ tin nhắn giả lập và bấm `Gửi` để kiểm tra câu trả lời trước khi bật. | `https://support.sapo.vn/van-hanh-chatbot-ai-hieu-qua-hon-voi-cac-nang-cap-tai-man-onboarding`, `https://help.sapo.vn` | observed | Bắt buộc có hộp **Chạy thử trợ lý** ngay cạnh cấu hình Seller Center (không tính vào thống kê/quota). |
| **Xem lại hội thoại & Báo cáo** | Lọc hội thoại theo thời gian, chưa đọc, nhân viên, nhãn, SĐT, đơn hàng. Có `Báo cáo > Tổng quan` (tiếp cận, chăm sóc, đơn, doanh thu) & `Báo cáo nhãn`. **Trợ lý Sapo AI** (admin) có nút `Hữu ích`/`Không hữu ích`; màn báo cáo riêng tỷ lệ AI tự giải quyết & đánh giá câu trả lời khách hàng: **không thấy được**. | `https://help.sapo.vn` (*Báo cáo tổng quan Chat OmniAI*, *Báo cáo nhãn hội thoại*) | observed | Cho shop xem lại đoạn chat widget (lọc theo có chuyển phiếu/không hiểu) và thêm nút Hữu ích/Chưa tốt để cấp dữ liệu cho báo cáo AI sàn. |
| **Gói & Chi phí AI** | Tích hợp từ gói **Pro** (~249k–399k/tháng) đến **Omni/Advanced/Growth** (~449k–999k/tháng; phí khởi tạo 1–3tr tùy kỳ hạn). Dùng **Quỹ điểm AI**: **1 điểm / tin nhắn Chatbot AI**, 1 điểm/lần viết mô tả/trả lời đánh giá/kiểm tra chính sách sàn. Hạn mức mẫu 100 điểm/tháng (3 tháng — *inferred*, `studocu.vn`). Bảng giá nạp thêm điểm: **không thấy được**. | `https://www.sapo.vn/bang-gia.html`, `https://support.sapo.vn/su-dung-diem-ai-tren-sapo-omniai`; `phuctdigital.com`, `studocu.vn` | observed / inferred | Không trừ điểm từng tin nhắn; cấp hạn mức hội thoại theo tháng rõ ràng theo gói + cảnh báo trước khi chạm ngưỡng. |

## 3. 5 điểm đáng học nhất & 3 điểm không nên học

**5 điểm đáng học nhất:**
1. **6 Tình huống mặc định không cho xóa, chọn được `Chatbot AI` hay `Nhân viên`:** Người bán nhỏ VN không biết viết luật phức tạp; chỉ cần gạt công tắc để AI tra sản phẩm/đơn còn các ca nhạy cảm (hủy đơn, khiếu nại) tự chuyển sang phiếu hỗ trợ.
2. **Mẫu Prompt theo ngành hàng + gắn tồn kho thực tế (`Tồn kho > 0` mặc định):** Rút ngắn thời gian thiết lập từ hàng giờ xuống vài phút và tránh AI chào bán SKU hết hàng.
3. **Khung `Xem trước AI phản hồi` (Preview) tích hợp sẵn:** Chủ shop tự kiểm chứng lời chào, giọng điệu và FAQ trước khi mở widget cho khách thật.
4. **Cơ chế `AI gợi ý` tách bạch `AI tự động` + tự dừng khi nhân viên nhắn tin:** Khớp kiến trúc NexusMart và ngăn cảnh bot tranh lời chủ shop.
5. **Gán nhãn hội thoại tự động theo FAQ + công tắc minh bạch `Giới thiệu là AI`:** Giúp phân loại nhanh vấn đề hay hỏi để chủ shop bổ sung kiến thức, đồng thời giữ kỳ vọng đúng với người mua.

**3 điểm không nên học:**
1. **Bỏ trống widget AI bản địa trên website bán hàng:** Sapo dồn AI vào kênh MXH/sàn nên website phải gắn app ngoài; đi ngược mô hình website độc lập tích hợp sâu giỏ hàng/đơn hàng của NexusMart.
2. **AI bám đuổi 3 lượt kèm extension trình duyệt:** Thiết kế cho chốt đơn inbox Facebook, quá nặng kỹ thuật, ngoài phạm vi website và dễ gây phản cảm spam.
3. **Tính `1 điểm / tin nhắn` chung quỹ điểm không công khai giá mua thêm:** Shop nhỏ VN rất ngại chi phí biến đổi khó đoán theo từng câu hỏi của khách vãng lai, dễ tắt hẳn trợ lý.

## 4. Người bán / quản trị chỉnh được gì

| Thiết lập | Nơi đặt trong admin (đường dẫn menu) | Giá trị mặc định | Giới hạn (số ký tự, số mục, số nguồn) | Loại |
| :--- | :--- | :--- | :--- | :--- |
| **Phân quyền dùng Chatbot AI** | `Chat OmniAI > Cấu hình > Phân quyền` (`Công cụ > Chatbot AI`) | Chủ cửa hàng có quyền; nhân viên cần cấp | Không thấy được | observed |
| **Tên kịch bản, Kênh & Trang áp dụng** | `Chat OmniAI > Công cụ > Chatbot AI > Thêm mới` | Chưa kích hoạt (tạo xong phải bật) | **Tối đa 01 kịch bản đang hoạt động/trang**; số ký tự tên & tổng số nháp: không thấy được | observed |
| **Cá nhân hóa Prompt (ngành, xưng hô, văn phong, từ viết tắt)** | `Chat OmniAI > Công cụ > Chatbot AI > [Kịch bản]` | Chọn mẫu theo ngành hoặc để trống tùy chỉnh | Số ký tự tối đa: không thấy được | observed |
| **Hình thức phản hồi (`Tự động` / `Gợi ý`)** | `Chat OmniAI > Công cụ > Chatbot AI > Thiết lập chung` | Không thấy được | 2 chế độ | observed |
| **Thời gian phản hồi AI** | `Chat OmniAI > Công cụ > Chatbot AI > Thiết lập chung` | Không thấy được | 4 kiểu (`Cả ngày`, `Làm việc`, `Vắng mặt`, `Khung giờ nhất định`) | observed |
| **Công tắc `Giới thiệu là AI`, `Chuyển nhân viên khi không hiểu`, `Tư vấn khi hết hàng`** | `Chat OmniAI > Công cụ > Chatbot AI > Thiết lập chung` | Tư vấn SP mặc định chỉ `Tồn kho > 0`; 2 công tắc kia: không thấy được | Bật/tắt (nhị phân) | observed |
| **6 Tình huống mặc định** | `Chat OmniAI > Công cụ > Chatbot AI > Nguồn dữ liệu` | Có sẵn 6 mục, không thể xóa | 6 mục cố định; hướng dẫn chi tiết: đến 600 ký tự (một số mục — không rõ áp dụng tất cả) | observed |
| **Câu hỏi thường gặp (FAQ) + Người xử lý + Nhãn** | `Chat OmniAI > Công cụ > Chatbot AI > Nguồn dữ liệu > Câu hỏi thường gặp` | Trống | **600 ký tự** cho câu hỏi/hướng dẫn; tổng số mục FAQ tối đa: không thấy được | observed |
| **Tài liệu tải lên** | `Chat OmniAI > Công cụ > Chatbot AI > Nguồn dữ liệu > Tài liệu` | Trống | **Tối đa 10 file** (`.xlsx`, `.xls`, `.docx`, `.pdf`); dung lượng tối đa riêng cho AI: không thấy được (tải tệp chung hệ thống thường ≤ 5MB) | observed |
| **Khung giờ làm việc / Vắng mặt & Tin nhắn tự động** | `Chat OmniAI > Cấu hình` & `Công cụ tự động > Tự động phản hồi tin nhắn` | Không thấy được | Số kịch bản/ký tự: không thấy được | observed |
| **Chatbot từ khóa & Menu mặc định** | `Chat OmniAI > Công cụ > Chatbot` | Không thấy được | 2 kiểu khớp (`Tin nhắn là` / `bao gồm`); giới hạn số từ khóa/nút: không thấy được | observed |
| **AI bám đuổi khi khách ngừng nhắn** | `Chat OmniAI > Công cụ > Chatbot AI` | Tắt (cần bật AI tự động + Sapo GO Extension) | **Tối đa 3 lượt** bám đuổi | observed |
| **Bật/tắt AI từng hội thoại & Chặn/Báo xấu khách** | `Chat OmniAI > Hội thoại > Chi tiết hội thoại` (biểu tượng `...`) | Theo kịch bản trang | Tác động cấp hội thoại/khách | observed |

## 5. Cách Sapo xử lý nội dung do người bán nhập

- **Giới hạn đầu vào quan sát được (*observed*, `help.sapo.vn`):** giới hạn **600 ký tự** ở mục mô tả câu hỏi/hướng dẫn FAQ; tối đa **10 file** tài liệu định dạng `.xlsx/.xls/.docx/.pdf`; kiểm soát truy cập người sửa bằng phân quyền `Công cụ > Chatbot AI`.
- **Kiểm soát tuân thủ nội dung bán hàng (*observed*, `support.sapo.vn/them-moi-kich-ban-chatbot-ai`, `su-dung-diem-ai-tren-sapo-omniai`):** có tác vụ AI `Kiểm tra mô tả sản phẩm theo chính sách sàn` (1 điểm/lần), nhưng với Chatbot AI trên sàn (vd Shopee), tài liệu hướng dẫn người bán **tự viết quy tắc vào Prompt** (*"không xin SĐT, không giao dịch ngoài sàn"*).
- **Kiểm duyệt tự động nội dung người bán nhập (Prompt/FAQ/Tài liệu) và cơ chế chống chèn lệnh (prompt injection / lọc PII):** **không thấy được** công bố trên tài liệu công khai của Sapo.
