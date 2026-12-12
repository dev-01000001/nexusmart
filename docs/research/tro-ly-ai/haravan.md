<!-- agy ux-researcher (gemini-4-neon-xhigh), conversation 94b2cf99-a2af-4601-b989-172eb26b9599, 1 lượt, 379 s, 12/12/2026. Chưa kiểm chéo trừ khi ghi rõ ở de-xuat.md. -->

# Nghiên cứu UX: Haravan — Chatbot AI & Trả lời tự động (`tro-ly-ai`)

*Phạm vi tài liệu: nguồn công khai Haravan (`haravan.com`, `support.haravan.com`, changelog AnnounceKit). Mốc phiên bản ghi nhận: **Haravan AI Chat** ra mắt 17/09/2025 & 29/09/2025 (AnnounceKit); nâng cấp **Tạm ngừng chatbot** ngày 04/05/2024; bài hướng dẫn `support.haravan.com` không hiển thị ngày chỉnh sửa (không thấy được).*

## 1. Tóm tắt luồng chính của Haravan

Haravan tách khu này thành 2 lớp trong ứng dụng chat đa kênh **HaraSocial** (gắn Website Livechat, Facebook, Instagram, Zalo OA, TikTok; thay thế dần HaraFunnel cũ):
1. **Chatbot kịch bản (`Trợ lý chat`)**: Tin nhắn mở đầu, Tin nhắn mặc định, Từ khóa, Menu Messenger, Bot mẫu.
2. **Trợ lý AI tạo sinh (`Haravan AI Chat` / `Trợ lý AI` trong HaraSocial; tài liệu hướng dẫn gắn nhãn Beta; ngoài ra có kết nối riêng *Meta Business AI* cho Messenger)**.

**Luồng thiết lập Trợ lý AI gồm 4 giai đoạn (~10–12 thao tác, rải qua 4 màn hình):**
1. *Kết nối kênh & chia việc*: vào `HaraSocial > Kênh bán hàng` gắn Website Livechat/MXH; vào `Cài đặt cửa hàng > Phân chia hội thoại` bật tự động chia xoay vòng cho nhân viên trực tuyến (điều kiện để AI bàn giao).
2. *Khởi tạo Trợ lý*: vào `Cài đặt cửa hàng > Trợ lý AI > Tạo mới`, đặt tên, chọn kênh, xưng hô/vùng miền, lịch hoạt động (khuyến nghị chạy thử ngoài giờ/cuối tuần trước khi mở 24/7) và nhãn chuyển giao.
3. *Nạp kiến thức*: đồng bộ tự động sản phẩm/giá/SKU/tồn kho/đơn hàng Haravan; dán URL website/blog/sitemap hoặc tải file PDF, DOCX.
4. *Bật & kiểm tra*: gạt `AI Chat -> ON`, lưu, kiểm tra số dư **Haravan Xu** (`Cấu hình > Billing`), nhắn thử bằng tài khoản khác hoặc trong khung hội thoại rồi theo dõi hằng tuần.

**Mặc định quan trọng:** giờ làm việc **08:00–23:00 (T2–CN)**; tự động tạm ngừng chatbot **30 phút** khi nhân viên nhắn tin (đặt lại đồng hồ mỗi lần nhân viên gửi tiếp); 1 tài khoản HaraSocial gắn sẵn 1 website Haravan qua Livechat.

---

## 2. Phân tích chi tiết và gợi ý cho NexusMart

| Hạng mục | Haravan làm gì (hành vi, trạng thái, giới hạn) | Bằng chứng (URL) | Observed / Inferred | Gợi ý cho NexusMart |
| :--- | :--- | :--- | :--- | :--- |
| **Tên gọi & phạm vi** | Thương mại: **Haravan AI Chat** (09/2025); admin: **Trợ lý AI** (Beta) song song **Trợ lý chat** (kịch bản) và **Meta Business AI** (Messenger). | [AnnounceKit 09/2025](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEag2oa4dSd4jQdaMh_RidIFZlJN0V7HsaarskEdIJRzDDYCJfWTpAN9V07ejNSWC3elbzMNy2X8go80loE_77EUCY-8t6Vug02EZJMgju1yvJ0fgZBi-XtP6QVMJAy4MyN6g4_VVbEd6TNdIKoLbXMCLSjcXCwsQZ8_a3LkIJ7MThgGIS2s02VjKEUAjbn6X3pAjeF-6Lweb4SepwggbkmnBcQ50d9ITUPY-biyUgcKIN5ML2tWjg46bt0OVc=), [Haravan](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQFyIG3HApBWb1wNKOYCe_Jq8peqjIVsRcshZHgX9bmmroNacABEVve_CYrgJQ4koREpG0YV5U8BypPLWgBkwcnRDkHTHbjvbQ7QYMhSVcd-Y8O5M52kk8yC5URlaTQ2-ACrHgnRkYLUZLKIfiSkaRh-3JyLl7dSXSWTshE5zWYGtvb62fy5UxWJ7qfAj1rNozNTmMFiRMJMmyMsQSL6B9YoNQs=) | observed | Giữ 1 tên thống nhất **"Trợ lý AI"** trên cả website và Kênh Người Bán; không tách 2 hệ bot song song. |
| **Widget Livechat website** | Gắn 1 website Haravan/tài khoản, đổi tên widget; ghi nhận URL trang khách đang xem (`Last page source`) và UTM. Màn hình chỉnh màu/vị trí gốc: không thấy được. | [Haravan Help](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQE6llgSJ5NZBXVXDVnxme4pvqVZmXoMZAdMsDiESHR_3dAvKlxpFu65HD_Z2w7M-fg69mhyft6-9o2CU4fvvenEBwZQA7mJGcom197WLj2lHdIR655m3R8K8hO2elEes3tiU5_-9CGcvwFoP5ma1dyqlwZcmVt7YyZnePgha7P75DmKnVFgkWKhHrAyiBlhNW-jeeriQmQjKT8Z_r6v), [Haravan](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQFIEk7Yq9PexT6wTZEMZBqu0tLX2KVWZ188TeTq04gJj_JQA0vA3DV8zndiJ7T87LEcuTZm18yY-fyMYxpqpJ_vK3N3QdWy5pkmhhOhjgopUmDZ8Yq8koNxrY6-4y4agYm60IA-twZU9i2QAxikWwX61H_sTFPtoLMwckG60-Trr2y9V60fQbMP) | observed | Gửi kèm sản phẩm/trang hiện tại (`page_context`) vào phiên Trợ lý AI và phiếu hỗ trợ khi chuyển người bán. |
| **Giọng điệu & kịch bản AI** | Chọn tên trợ lý, vùng miền (**Bắc/Trung/Nam**), xưng hô (*Shop–Bạn*, *Thương hiệu–Anh/Chị*), bật *Chủ động duy trì tương tác*. Tư vấn theo chữ/ảnh, thêm giỏ, tra đơn, tóm tắt + gợi ý trả lời 1-click cho nhân viên. | [Haravan](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQE-ep-2oznKjmIU36soU7TD-MlDimESJ_YWtmBz8j37Qy3ARVdDTsawYK6tn4yB2clAs9LT6VUPbc1FZefDGMFhDMS_r9PANWKlvslSBazMoAskXOM1yIbsN2HhZ8OIYS_U2zA_MjB762NU6sDEcFFtdR5xTn-Uhv_DkUSWmHG5CEqTFWWBGgPDew==), [Haravan](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQFSzufop1XRpnt4G5EGDHnNw5EVGqCBsVU_qkvs8Mq1JJ6mh0Ke6XCi6p72XBTobJtRVktCs7eQ6DWwzTHB282HAZN4JAwebT2F0Z1O56Adlgs2rv3QnL3XIbikrM0sFZDHkJw=) | observed | Thêm mục chọn sẵn xưng hô + giọng điệu + câu chào mở đầu và gợi ý câu hỏi nhanh trên widget. |
| **Kiến thức (FAQ, chính sách, SP)** | Đồng bộ thời gian thực SP/giá/biến thể/SKU/tồn kho/đơn/khuyến mãi; dán URL website/blog/sitemap; tải **PDF, DOCX**. | [Haravan](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEVVn6rDfJUX3_l9GRA8q237ymGdJKs0BRctlPRWnYMIXaWmYp1LyqXwcvmwJ77LpEjaB5kwimgGRVj1Tz0GiVOcVJyzaFJDeP1RKKs1bka_hMUYvyd-Tvee3_zwNyohsooxCDciIhKnZLSb1_Tt4tdMDsLFoOhhDTSZRwaMuIrM3LtyZbTwPRM) | observed | Cho shop nhập FAQ dạng cặp Hỏi–Đáp và chính sách riêng (bảo hành, đổi trả, giao hàng) bổ sung lên trên RAG chung của sàn. |
| **Từ khóa trả lời tự động** | 3 điều kiện (*có chứa*, *chứa tất cả*, *bắt đầu với*); câu có >=2 từ khóa lấy từ đầu tiên. Tối đa **25 ký tự/từ khóa**; Auto Comment tối đa **10 nhóm × 4 từ khóa**, không trùng. | [Haravan Help](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQGsvhoHpevzXYFVHWl-0lIaRWcgzH-qS9ufbRaVaPqBwW8HD24fv9VnQuDYixR4Fw2G_174oZ0hidjmGLddKBYH0sSh2wWNJnBKT1vg7QUwVn4PCV7pIPiClXgr_QVsVlndkZWnw8F1_F2h2wPB62P32T72m-uVmw2lFivNwCUE_BKp9RFs43y74GT2wYdixwUDi1vfxUbnxIYy), [Haravan Help](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEB_EUMJBJ_7HTtxRrD5Kcw4WxMfnPZ5MYTztXPmGgyixhpPTaqLkoEocfWmJW8M87BVrleb305KI91XVIkBRcAGexOFqOVpysfoQ3j-YxbupEZOD_G5hdBYhv1PebWuCgsMaOKfCWRSsWNlXMYKFpWwUekQCuxEHs3lb7KwSWW_hOWtdC8LUtVuTo5Nw2DYOHq9iAYEa6XQQWAYMPBpd96wE5I0H7NC9U-Zo6_8ri3) | observed | Chỉ cần từ khóa kích hoạt **chuyển người bán** (VD: khiếu nại, hoàn tiền, gặp chủ shop) thay vì dựng cả hệ bot từ khóa. |
| **Chuyển nhân viên & ngoài giờ** | Giờ làm mặc định **08:00–23:00** + ngày nghỉ; tin ngoài giờ tối đa **640 ký tự** (Messenger). Nhân viên nhắn -> tạm ngừng bot **30 phút** (reset khi nhắn tiếp). AI dừng, báo khách, gắn nhãn `[KH] Yêu cầu nhân viên`/`[KH] Khiếu nại` và tóm tắt. | [Haravan Help](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHS1dMfDw0YS9vIZKd_1LZbcUqvadjpNTW_C3JNag_ZbTtAaZs6HrsK93X1gRueh-qnM2UT-UxEGIc0cNmASw4q3LwqDP4OSvt98vb0YTg5hrfL2d62fB5ZEI_0UHzpaBG8o2JOrKEmJWhhOyz9xnyfaDwsc4tyOy1sb2S6vqFfAX_SNUJojg==), [AnnounceKit 05/2024](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQGsgnknWyZ66uN9nG2M0AIuo7qU9SsqNBCjKR5TgYiaAdXltv0N2YqwryTNBwq7Phcg3xpAkajWHtoyDKgK7jkhIwyFOYuNdn-m3Bi5LRN7_Rj7sVRcIrF7BzVz6VmzLyizU3sLj6uIOKJ13_ZSxYdPaAVXJsV1MyGhMN8A0a2XAq3fGYyF8A71avNJMJ5YujJU1XmdDf2EY0rUthWjhNVVVEKH0JXkHzvRK4MZoh8ohqvhepueG9T4ReC3gaFxBKtn5ST1rz6mPHzylKxM2JKd2dddx_-w9x0WuG8G8w==) | observed | Bắt buộc có: giờ làm việc + tin ngoài giờ (vẫn tạo phiếu hỗ trợ), từ khóa chuyển thẳng, đếm ngược tạm ngừng AI khi shop trả lời, tóm tắt tự động vào phiếu. |
| **Chạy thử, xem hội thoại, báo cáo** | Chạy thử: bật ngoài giờ trước hoặc nhắn thử; nút *Chat thử với bot* (không gửi khách thật) nêu ở nguồn thứ cấp (`haru.com.vn`), màn hình sandbox riêng trên docs chính thức không thấy được. Xem hội thoại theo trạng thái (*Đang mở/Đã xong/Spam*) & nhãn `[AI] Cần xem lại`. Báo cáo HaraSocial có số hội thoại, % phản hồi, tỷ lệ chốt đơn, nhãn; dashboard chỉ số riêng AI: không thấy được. | [Haravan](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQGaRF3icx7LNdl-aVBywsfgc-K-xYf5DJMwAywnLubCG6XMeyUmRbhG2Cw4PmtXX6bHmQWMrulvg06SdOjmIYgUGMQLcafs-8LMIK3ajzzhituCPjhg3srSzcbCX_t7LmZMHWRUXd9iCchg7POW08l6Va_VopsH4EzFXXgjGXuOaxsOenCWw7KPyw==), [Haravan Help](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHBbVH-Kz72-le_WcbacsgUYI6_9DW3ot5UN8hD7-07q0gqchjBKZz6VDF8L2RN7WcTmYabme3DLYM8T5U6UEuM5UmWlogTRtIjG8SMYLFPin9GtEMfo4OfnZTeK_yKaYpJYHC24kf5qCYqrQhV4Hw1xmkomzUeqGLUhc8YMquih4zIOEDIUtFY2N4kZuWXXuaI3A==); [haru.com.vn](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEsqE3Z31r80tBzFqKLH3_xgLxZ4S08yV8VEQTsqhNvE-PbKhXCjeGp9nyrXHrucjUdVE71O5YehNBj9pRBgcikMdoE2jCIvoGerzi_neO349T-AJb2Ju4cHZXYIBA_PNJi5ZdmA6lSdf8=) | observed (hội thoại, báo cáo chung); inferred (chat thử) | Làm khung **Chạy thử ngay cạnh cấu hình** (không tạo đơn/phiếu thật); thêm hàng đợi *Cần xem lại* và chỉ số: tỷ lệ tự giải quyết, tỷ lệ chuyển người, lỗi không tìm thấy kiến thức. |
| **Gói & chi phí AI** | **AI Advance**: 3.000.000 đ/tháng (15.000 tin/tháng, 5 Agent, mua >=3 tháng). **AI Expert**: 8.000.000 đ/tháng (30.000 tin, 5 Agent + chuyên gia). Phí setup: 5.000.000 đ (có đợt miễn); mua thêm: 500.000 đ / 2.500 tin. Có cơ chế **Haravan Xu** tại Billing. Gói nền HaraSocial: ~200k–3tr/tháng gồm bot kịch bản. | [Haravan](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQFh5hIeh8wyA7oXCGj8qK_kpX0XP663IS1AkqcKOkeWrl3eqSL9rkzVgnjOsHz3w7DLL0tHsG9LWK5jKysQ34qzb9p0qonuADFh_Qdwra-l6gMEK4rA5hQEnMml1ilmOMnIfIA=), [Haravan](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQH6P9K-N5W7E4rPZphSXcd7FQ-CWW3bNqKLmEc4ipl3XBUVeRyORVpQYeWjdAXkfOZ1sAu_9LVIAaF5fJTMK6vguorkaXmsiz6AYn8c5d6T7C3aUYZEnoJ7SMeky2mY4D-duSZ2i0PmjlWCGpdVtdg-ph-dTB3DgSr-7WawzCTKiOaGh8f_0e1m0ArjMRLIrUvaQc9FO-0c2ucvahDWPPPMpsjCxliCkgz6sw==) | observed | Chỉ ghi nhận tham khảo; hiển thị hạn mức lượt AI đã dùng/còn lại minh bạch cho người bán và quản trị sàn. |

---

## 3. 5 điểm đáng học nhất & 3 điểm không nên học

**5 điểm đáng học nhất:**
1. **Chọn sẵn xưng hô & sắc thái vùng miền (Bắc/Trung/Nam)** thay vì bắt người bán nhỏ tự viết prompt.
2. **Tự động tạm ngừng bot 30 phút (reset liên tục) khi nhân viên nhắn tin**, tránh AI chen ngang khi shop đã tiếp nhận khách.
3. **Bàn giao có ngữ cảnh chuẩn hóa**: AI báo minh bạch cho khách, tóm tắt đoạn chat và gắn nhãn `[KH] Yêu cầu nhân viên`, `[KH] Khiếu nại`, `[AI] Cần xem lại` — nối trực tiếp vào cơ chế tạo phiếu hỗ trợ và giám sát chất lượng của NexusMart.
4. **Nguồn kiến thức nhiều tầng + lộ trình bật thử ngoài giờ**: đồng bộ tự động dữ liệu cửa hàng kết hợp FAQ/chính sách riêng, cho phép shop mới chỉ bật AI ngoài giờ làm việc trước khi chạy 24/7.
5. **Truyền ngữ cảnh trang đang xem (`Last page source`)**: giúp cả Trợ lý AI lẫn người bán biết ngay khách đang hỏi sản phẩm nào trên website.

**3 điểm không nên học:**
1. **Mô hình giá & nạp Xu kiểu doanh nghiệp lớn** (3–8 triệu đ/tháng, tối thiểu 3 tháng, phí setup 5 triệu, nạp Haravan Xu riêng): quá sức người bán nhỏ Việt Nam và gây rào cản kích hoạt.
2. **Cấu hình xé lẻ qua 5–6 menu khác nhau** (bật chuyển nhân viên ở Trợ lý AI lại phải sang `Phân chia hội thoại`, giờ làm ở `Thời gian làm việc`, tạm ngừng ở `Cài đặt chung`): dễ cấu hình thiếu; NexusMart nên gom về 1 trang *Trợ lý AI*.
3. **Dựng thêm trình soạn kịch bản bot kéo-thả & đa kênh MXH** (35–50 bot mẫu, Menu Messenger, Auto-comment, Ref URL): quá nặng và ngoài phạm vi website cửa hàng độc lập của NexusMart.

---

## 4. Bảng: Người bán/quản trị chỉnh được gì

| Thiết lập | Nơi đặt trong admin (đường dẫn menu) | Giá trị mặc định | Giới hạn (ký tự, số mục, số nguồn) | Observed / Inferred |
| :--- | :--- | :--- | :--- | :--- |
| Tạo/bật Trợ lý AI, tên, kênh, lịch, xưng hô, vùng miền, duy trì tương tác | `HaraSocial > Cài đặt cửa hàng > Trợ lý AI` | Tắt (`OFF`) trước khi bật; chi tiết mặc định từng trường: không thấy được | Tối đa **5 AI Chat Agent** (gói Advance/Expert); giới hạn ký tự tên/mô tả: không thấy được | observed |
| Nguồn kiến thức AI (URL website/blog/sitemap, file PDF/DOCX) | `HaraSocial > Cài đặt cửa hàng > Trợ lý AI > Nguồn kiến thức` | Không có nguồn bổ sung sẵn | Định dạng PDF, DOCX; số file, MB/file, số URL tối đa: **không thấy được** | observed |
| Giờ làm việc, ngày nghỉ & tin nhắn ngoài giờ | `Cài đặt > Cài đặt cửa hàng > Thời gian làm việc` | **08:00–23:00 (Thứ 2–Chủ Nhật)** | Tin ngoài giờ tối đa **640 ký tự** (chỉ khả dụng Messenger) | observed |
| Tạm ngừng chatbot khi nhân viên nhắn / tạm ngừng hoàn toàn | `Cài đặt cửa hàng > Cài đặt chung` (mục `Hội thoại`) | Tắt; khi bật đếm ngược **30 phút** | Từ 30 phút trở lên (tự đặt lại khi nhân viên gửi tin mới) | observed |
| Tự động phân chia hội thoại cho nhân viên | `Cài đặt cửa hàng > Phân chia hội thoại` | Không thấy được | Không thấy được (hỗ trợ chia xoay vòng) | observed |
| Tin nhắn mở đầu & Tin nhắn mặc định | `HaraSocial > Trợ lý chat > Tin nhắn mở đầu` / `Tin nhắn mặc định` | Cần bấm *Xuất bản* & *Kích hoạt* | Mở đầu: gửi 1 lần/khách; Mặc định: chu kỳ **3/6/12/24 giờ**; độ dài theo kênh (Messenger/Zalo 2.000, IG 900 ký tự) | observed |
| Trả lời theo từ khóa & Menu chính Messenger | `Trợ lý chat > Từ khóa` / `Cài đặt Messenger > Menu chính` | Không có sẵn | **25 ký tự/từ khóa**; Auto Comment tối đa **10 nhóm × 4 từ khóa**; Menu tối đa **5 mục** (ngoài dòng Haravan) | observed |
| Phân quyền xem/trực hội thoại & nạp Haravan Xu | `MyHaravan > Cấu hình > Nhân viên` / `Cấu hình > Billing` | Phân theo vai trò Quản trị / Tư vấn | Giới hạn quyền xem theo nhân viên/trang; quota AI: **15.000–30.000 tin/tháng** | observed |

---

## 5. Xử lý nội dung do người bán nhập (giới hạn, kiểm duyệt, chống chèn lệnh)

- **Chủ đề nhạy cảm & ngoài phạm vi** (`observed`, [Haravan](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEaCXkMhDlkNt7qZkwpW_e7TAr-9n_VL-b8C49njkS5LK3S_FriAum4aFTIy4pS_6ScZgDkVLeD9VL83BMAloGPrYgRa8y-kQq7o55rnhgwncNkCcb82gj3hBKprLWDiFW0JYw=)): tài liệu công bố AI tự nhận diện chủ đề nhạy cảm/phức tạp, dừng trả lời, thông báo minh bạch và chuyển cho nhân viên; dữ liệu hội thoại/tài liệu chịu ràng buộc bởi Điều khoản Dịch vụ & Chính sách bảo vệ dữ liệu cá nhân Haravan.
- **Giới hạn kỹ thuật đầu vào kiến thức** (dung lượng MB/file, số trang PDF/DOCX, số URL, số ký tự hướng dẫn/system prompt): **không thấy được**.
- **Quy trình kiểm duyệt nội dung người bán nạp** (lọc nội dung cấm, phát hiện mâu thuẫn chính sách giữa shop và nền tảng): **không thấy được**.
- **Cơ chế chống chèn lệnh (prompt injection)** trong tài liệu tải lên hoặc tin nhắn khách: **không thấy được**.
