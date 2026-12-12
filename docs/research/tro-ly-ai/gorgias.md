<!-- agy ux-researcher (gemini-4-neon-xhigh), conversation 1b4b85d3-3342-49ab-9547-912abcdff581, 1 lượt, 287 s, 12/12/2026. Chưa kiểm chéo trừ khi ghi rõ ở de-xuat.md. -->

# Nghiên cứu UX: Cấu hình Gorgias AI Agent (Shopify) cho khu vực Trợ lý AI

*Phiên bản/mốc tài liệu: Gorgias AI Agent (tách vai trò Support Agent & Shopping Assistant), tài liệu `docs.gorgias.com/en-US` cập nhật tháng 08–12/2026, `gorgias.com/ai-agent` và `apps.shopify.com/helpdesk` (tra cứu 12/2026). Không thấy được ảnh chụp trực tiếp màn hình admin ngoài mô tả văn bản trong tài liệu.*

---

## 1. Tóm tắt luồng chính

Người dùng có quyền **Account Owner / Admin / Lead** cấu hình AI Agent theo 7 bước trong menu góc trên-trái `AI Agent` (chọn từng cửa hàng Shopify nếu quản lý nhiều shop) (`observed`, `https://docs.gorgias.com/en-US/set-up-and-go-live-with-ai-agent-500219`, 05/12/2026):

1. **Kết nối & cấp quyền Shopify**: đảm bảo app Shopify đã cài đủ quyền đọc khách/đơn (`Settings > My Apps > Shopify`).
2. **Nạp kiến thức (`Knowledge`)**: tự kéo Help Center đã xuất bản + danh mục sản phẩm `active`, tự crawl website sinh Q&A snippets, thêm URL lẻ/tài liệu, viết `Guidance` nội bộ.
3. **Tạo `Skills`** (từ mẫu hoặc tự viết) cho từng nhóm ý định (tra đơn, đổi trả…).
4. **Bật `Actions`**: chọn hành động dựng sẵn trên Shopify (huỷ đơn, sửa địa chỉ…) hoặc tạo action tuỳ chỉnh.
5. **Chỉnh hành vi (`Train` & `Settings`)**: chọn giọng điệu (`Tone of voice`), ngôn ngữ, chủ đề chuyển người (`Handover topics`) và lời nhắn chuyển theo giờ làm việc.
6. **Chạy thử (`Playground`)**: hội thoại thử với khách/đơn mẫu, kiểm tra `Reasoning` từng bước (miễn phí, không ghi vào báo cáo).
7. **Triển khai (`Deploy`)**: gạt bật từng kênh (Chat, Email, SMS, Social, WhatsApp).

**Mặc định quan trọng**: tên bot `"AI Agent Bot"`, giọng `Friendly` (khuyến nghị), tự trả lời đúng ngôn ngữ khách, hoạt động 24/7 (thay thế Offline Capture trên Chat), chat tự hiển thị dòng công khai AI, tự chuyển người khi khách tức giận/đòi gặp người/chủ đề nhạy cảm hoặc độ tin cậy thấp (`observed`).

---

## 2. So sánh chi tiết theo 6 hạng mục

| Hạng mục | Gorgias làm gì (hành vi, trạng thái, giới hạn) | Bằng chứng (URL & ngày) | Mức tin cậy | Gợi ý cho NexusMart |
| :--- | :--- | :--- | :--- | :--- |
| **1. Nguồn kiến thức & đồng bộ Shopify** | 5 nguồn: **Help Center** (chỉ bài đã publish, bỏ qua `Draft`), **Store website** (tự sinh Q&A *snippets*, không sửa tay từng snippet, chỉ tắt/resync mỗi 24h hoặc 30 ngày do giới hạn Shopify), **Single-page URLs** (từng trang public, không đọc ảnh/PDF nhúng, resync 24h), **File tải lên** (tối đa 10 file `.pdf/.docx/.pptx/.xlsx` ≤ 500 MB, không OCR ảnh), **Guidance** (nội bộ, ưu tiên cao nhất). Tự đồng bộ **sản phẩm Shopify `active`** (tên, mô tả, giá, tồn kho, biến thể; thêm được *Custom product info*) và **10 đơn gần nhất/2 năm** (không đọc phương thức thanh toán, SKU thô, kho, phí ship chi tiết). | `docs.gorgias.com/en-US/add-your-brand-s-content-for-ai-agent-675283` (04/12/2026); `.../sync-and-manage-content-from-your-store-website-and-urls-675306` (27/08/2026); `.../how-ai-agent-uses-your-shopify-data-691771` (27/11/2026) | `observed` | Không cần crawl web: lấy thẳng dữ liệu sản phẩm/mã giảm giá nội bộ từ service của NexusMart theo thời gian thực. Cho shop thêm **FAQ/Chính sách riêng** (kế thừa chính sách sàn làm nền) và **ghi chú sản phẩm bổ sung**. |
| **2. Tone, chữ ký, ngôn ngữ, Guidance** | 4 giọng: `Friendly`, `Professional`, `Sophisticated`, `Custom` (≤ 3.000 ký tự). Ô `Greeting`, `Sign-off`, thuật ngữ thương hiệu ≤ 600 ký tự/ô; hướng dẫn từng kênh ≤ 1.500 ký tự; cấm từ/emoji. Tên mặc định `"AI Agent Bot"`; chữ ký Email/SMS tách theo kênh; Chat tự gắn dòng `"This chat is AI-powered..."`. Ngôn ngữ mặc định khớp ngôn ngữ khách hoặc khoá 1 ngôn ngữ. **Guidance** ưu tiên cao nhất khi xung đột nguồn (viết kiểu *When–If–Then*, khuyến nghị tiếng Anh). | `docs.gorgias.com/en-US/customize-ai-agent-s-tone-of-voice` (10/2026); `.../change-ai-agents-name` (25/09/2026); `.../set-the-language-ai-agent-replies-in` (26/09/2026); `.../create-guidance-to-give-ai-agent-knowledge-about-your-business` (11/2026) | `observed` | Cung cấp 3 giọng sẵn hợp VN (Thân thiện – xưng *shop/mình*, Lịch sự – *chúng tôi/quý khách*, Ngắn gọn), ô lời chào + tên trợ lý, mặc định tiếng Việt; giữ mục "Quy tắc bán hàng" nhỏ gọn có sẵn mẫu (đổi trả, phí ship, bảo hành). |
| **3. Chủ đề loại trừ & chuyển người** | **Tín hiệu cứng không tắt được**: tức giận, đòi gặp người, nhạy cảm (tự hại, bạo lực, pháp lý, tài chính), độ tin cậy câu trả lời thấp. **Handover topics**: tối đa 10 chủ đề × 100 ký tự. **Chặn AI hoàn toàn**: tạo Helpdesk Rule (chạy *trước* AI) gắn tag `ai_ignore`. **Ngoài giờ**: AI trực 24/7; tách `Handover instructions` khi Online/Offline/Lỗi, có công tắc báo giờ làm việc khi offline; Chat mặc định hỏi khách xác nhận trước khi chuyển. | `docs.gorgias.com/en-US/customize-how-ai-agent-hands-over-to-your-team` (11/2026); `.../set-up-and-use-ai-agent-on-chat` (11/10/2026) | `observed` | Giữ cứng quy tắc chuyển người khi khách bực bội/đòi gặp shop/thiếu thông tin. Cho shop chọn **chủ đề luôn chuyển người** (khiếu nại, sỉ, xuất hoá đơn) + cài **giờ làm việc** để khi tạo phiếu hỗ trợ ngoài giờ AI tự báo thời gian shop phản hồi. |
| **4. Actions & phân quyền** | Thiết lập cần quyền `Owner/Admin/Lead`. Thực thi chạy bằng **kết nối Shopify App của cửa hàng (OAuth shop-level)**, buộc **xác thực người mua** trước khi lộ/sửa đơn (đăng nhập Chat, khớp email+mã đơn/zip hoặc **OTP 6 số** qua email/SMS). Hành động Shopify dựng sẵn: huỷ đơn, sửa địa chỉ, bỏ/đổi 1 món, gửi lại đơn, thêm ghi chú — chỉ áp dụng đơn **`unfulfilled`** và buộc khách xác nhận. **Lưu ý**: hạn mức hoàn tiền thủ công cho nhân viên *không* áp dụng lên AI Actions. | `docs.gorgias.com/en-US/ai-agent-actions-make-changes-to-shopify-orders` (26/11/2026); `.../create-an-action-for-ai-agent` (08/12/2026); `.../set-up-and-use-ai-agent-on-chat` (11/10/2026) | `observed` | Giữ nguyên kiến trúc an toàn của NexusMart: mọi tool chạy bằng **JWT của người mua** (không dùng quyền chủ shop). Cho shop chỉ cần công tắc bật/tắt từng nhóm công cụ an toàn (tra sản phẩm, gợi ý mã giảm giá, thêm vào giỏ có xác nhận, tra đơn). |
| **5. Khu chạy thử, draft & xem lại** | **Playground**: thử miễn phí với khách/đơn giả lập theo kênh, bấm xem `Reasoning` từng bước. **Chế độ Draft/gợi ý trước khi gửi**: bản gốc **không có** (gửi tự động sau bước tự kiểm độ tin cậy nội bộ; muốn AI nháp vào `Internal Note` cho người duyệt phải cài app thứ 3 như My AskAI/eesel AI/Aide). **Xem lại**: `Inbox > AI Agent > To review` và `Handover View`, bật `Show reasoning`, chấm `AI Feedback` (`Good/Okay/Bad` + lý do). | `docs.gorgias.com/en-US/preview-ai-agent-responses-with-test-conversations` (09/10/2026); `.../coach-ai-agent-and-give-feedback-to-improve-its-responses` (11/2026); eesel.ai, myaskai.com, aide.app | `observed` (Playground/Review); `inferred` (Draft qua app thứ 3) | Làm **khung chạy thử ngay cạnh trang cấu hình** (dùng sản phẩm thật của shop, hiện nguồn RAG đã trích). Biến tính năng gợi ý tin nhắn sẵn có thành lựa chọn chế độ: **Chỉ gợi ý trong chat** vs **Trợ lý tự trả lời trên widget**. Thêm nút chấm Đạt/Chưa đạt cho cả shop và quản trị sàn. |
| **6. Chỉ số hiệu quả** | `Analytics > AI & automation` (`Overview` & `AI Agent`, tách Support Agent/Shopping Assistant): **Automated Interactions** (hội thoại AI đóng trọn vẹn, cũng là đơn vị tính phí ~$0,90–$1,50/lượt), **AI Agent Automation Rate** (tự động ÷ tổng tải việc), **Resolution Rate** (tự động ÷ tổng ticket AI nhận), **Handover Rate** theo chủ đề/skill, **Average CSAT** (trung bình khảo sát 1–5 trên ticket có ≥ 1 tin AI, lấy điểm gần nhất). Tỷ lệ tự động thực tế phổ biến 26%–60%. | `docs.gorgias.com/en-US/review-your-ai-agent-performance` (10/2026); `apps.shopify.com/helpdesk`; myaskai.com, hellorep.ai | `observed` (định nghĩa & báo cáo); `inferred` (mức 26%–60%, giá chi tiết) | Cho người bán xem 4 thẻ đơn giản: **Tỷ lệ AI tự giải quyết**, **Tỷ lệ chuyển sang người bán (theo lý do)**, **Đơn/giỏ tạo từ trợ lý**, **Điểm hài lòng (CSAT)**. Quản trị sàn xem thêm tỷ lệ không tìm thấy tài liệu RAG và tỷ lệ gắn cờ sai. |

---

## 3. 5 điểm đáng học & 3 điểm không nên học

**5 điểm đáng học nhất:**
1. **Hàng rào chuyển người cứng + tách lời nhắn trong/ngoài giờ**: không cho tắt quy tắc chuyển khi khách bức xúc hoặc AI thiếu tự tin; tự báo giờ mở cửa khi tạo phiếu hỗ trợ ngoài giờ.
2. **Phân tầng kiến thức rõ (Công khai vs Quy tắc nội bộ `Guidance`)**: quy tắc riêng của shop luôn ưu tiên đè lên mô tả chung khi xung đột, giúp tránh câu trả lời mâu thuẫn mà không cần sửa toàn bộ bài cũ.
3. **Playground kèm `Show reasoning` + vòng lặp `To review / AI Feedback`**: người bán kiểm chứng ngay AI đọc nguồn nào và vì sao trả lời như vậy trước khi bật cho khách thật; quản trị sàn dựa vào nhãn `Đạt/Kém` để cải thiện RAG.
4. **Preset giọng điệu + giới hạn ký tự rõ ràng + công khai danh tính AI**: người bán nhỏ cấu hình xong trong 2 phút, hạn chế viết chỉ dẫn dài gây nhiễu prompt và minh bạch với người mua.
5. **Đo `Handover Rate` theo chủ đề song song `Resolution` và `CSAT`**: chỉ thẳng lỗ hổng kiến thức thay vì chỉ khoe số lượng tin nhắn AI đã gửi.

**3 điểm không nên học:**
1. **Chạy Action huỷ/hoàn tiền bằng OAuth cấp cửa hàng và bỏ qua trần hoàn tiền**: rủi ro tài chính quá lớn cho shop nhỏ VN; NexusMart đã đúng khi buộc tool chạy bằng JWT của người mua và không tự hoàn tiền.
2. **Bỏ chế độ nháp (ép tự gửi ngay) và chồng 4 tầng cấu hình (`Guidance` 100 mục × 30k ký tự + `Skills` + `Actions` + `Helpdesk Rules`)**: quá nặng, dễ tự xung đột với người bán ít kinh nghiệm vận hành; NexusMart nên giữ lộ trình gọn một màn hình và duy trì chế độ gợi ý trả lời song song.
3. **Crawl website định kỳ 24h–30 ngày + thu phí kép theo từng lượt AI (~$0,90–$1,50) + mở rộng đa kênh SMS/WhatsApp/3PL**: ngoài phạm vi NexusMart (đã có dữ liệu cửa hàng đồng bộ trực tiếp trong nền tảng và widget chat ngay trên website shop); thu phí mỗi hội thoại sẽ làm người bán nhỏ VN tắt tính năng.

---

## 4. Bảng "Người bán/quản trị chỉnh được gì"

| Thiết lập | Nơi đặt trong admin (đường dẫn menu) | Giá trị mặc định | Giới hạn (ký tự, số mục, số nguồn) | Mức tin cậy |
| :--- | :--- | :--- | :--- | :--- |
| Bật/tắt kênh (Chat, Email, SMS, Social, WhatsApp) | `AI Agent > Deploy` | Tắt cho tới khi bật từng kênh | Không thấy được giới hạn số kênh | `observed` |
| Đồng bộ Website & Single-page URLs | `AI Agent > Knowledge` | Tự crawl `myshopify.com` khi khởi tạo | Resync URL 1 lần/24h (web 24h–30 ngày); không thấy được trần số URL | `observed` |
| Tải tài liệu ngoài | `AI Agent > Knowledge` | Trống | Tối đa 10 file; ≤ 500 MB/file; chỉ `.pdf/.docx/.pptx/.xlsx` | `observed` |
| Hướng dẫn nội bộ (`Guidance`) | `AI Agent > Knowledge` | Trống (có mẫu gợi ý) | Tối đa 100 mục bật cùng lúc; ≤ 30.000 ký tự/mục | `observed` |
| Thông tin sản phẩm bổ sung | `AI Agent > Products` | Tự đọc sản phẩm Shopify `active` | Không thấy được giới hạn ký tự | `observed` |
| Kỹ năng theo ý định (`Skills`) | `AI Agent > Skills` | Trống (có mẫu) | ≤ 30.000 ký tự/skill; không thấy được trần số skill | `observed` |
| Hành động Shopify (`Actions`) | `AI Agent > Actions` | Chưa kích hoạt | Chỉ đơn `unfulfilled`; đổi 1–1; không trần hoàn tiền | `observed` |
| Giọng điệu (`Tone of voice`) | `AI Agent > Train > Tone of voice` | `Friendly` (khuyến nghị) | Custom ≤ 3.000; Greeting/Sign-off/Thuật ngữ ≤ 600; theo kênh ≤ 1.500 ký tự | `observed` |
| Tên hiển thị & Chữ ký/Footer | `Settings > Users`; `AI Agent > Email` / `SMS` | `"AI Agent Bot"`; Chat tự gắn dòng AI | Không thấy được giới hạn ký tự chữ ký | `observed` |
| Ngôn ngữ trả lời | `AI Agent > Settings > General > Language` | Tự khớp ngôn ngữ khách | Tự động hoặc chọn 1 ngôn ngữ cố định | `observed` |
| Chủ đề chuyển người (`Handover topics`) | `AI Agent > Settings > Handover and exclusion` | Trống (tín hiệu cứng luôn bật) | Tối đa 10 chủ đề; ≤ 100 ký tự/chủ đề | `observed` |
| Lời nhắn chuyển & giờ làm việc | `AI Agent > Deploy > Chat > Handover instructions`; `Settings > Workspace > Business and holiday hours` | Chat hỏi xác nhận trước khi chuyển; báo giờ khi offline tuỳ chọn | Không thấy được giới hạn ký tự lời nhắn | `observed` |
| Phong cách bán & mã giảm giá (Shopping Assistant) | `AI Agent` (mục Shopping Assistant) | Không thấy được mặc định `Selling Style` | 3 mức (`Educational/Moderate/Promotional`); mã thủ công tối đa 10 mã (Beta) | `observed` |
| Chấm chất lượng hội thoại | `Inbox > AI Agent > To review` | Chưa chấm | 3 mức `Good / Okay / Bad` + lý do | `observed` |

---

## 5. Xử lý nội dung do người bán nhập

- **Giới hạn đầu vào (`observed`)**: chặn theo trần ký tự cố định ở từng ô cấu hình (mục 4), giới hạn 10 file ≤ 500 MB đúng định dạng Office/PDF mới, tự bỏ qua bài Help Center ở trạng thái `Draft`, không trích xuất nội dung nằm trong ảnh/video/PDF nhúng trên trang web (`add-your-brand-s-content-for-ai-agent-675283`, `customize-ai-agent-s-tone-of-voice`).
- **Phân giải xung đột nguồn (`observed`)**: áp dụng thứ bậc cứng — `Guidance` luôn ưu tiên cao hơn Help Center, snippets và tài liệu tải lên; Helpdesk Rules luôn chạy trước AI Agent để tránh gửi trùng tin (`create-guidance-...`).
- **Cô lập & bảo mật dữ liệu (`observed`)**: dữ liệu cửa hàng được cô lập, không dùng huấn luyện LLM bên thứ 3 (OpenAI/Anthropic), áp dụng *zero data retention*, tuân thủ SOC 2 Type II, GDPR và CPRA (`security-and-privacy-faq-for-gorgias-ai-agent-1997987`, 02/12/2026).
- **Kiểm duyệt nội dung nhập, tự phát hiện mâu thuẫn & chống chèn lệnh (prompt injection)**: **không thấy được** mô tả cơ chế lọc/kiểm duyệt nội dung người bán nhập hay lớp chống chèn lệnh nội bộ trên `docs.gorgias.com`; nguồn thứ cấp ghi nhận phòng thủ *indirect prompt injection* thường cần tích hợp thêm công cụ bảo vệ bên thứ 3 (`inferred`, geodesia.ai).
