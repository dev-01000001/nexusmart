<!-- agy ux-researcher (gemini-4-neon-xhigh), conversation 0b13ae88-165e-4fe9-85ef-ec9be87b8667, 1 lượt, 269 s, 12/12/2026. Chưa kiểm chéo trừ khi ghi rõ ở de-xuat.md. -->

> **Kiểm chéo của manager (12/12/2026, đọc trực tiếp help.shopify.com bằng Chromium):**
>
> - **URL**: các URL dạng `help.shopify.com/.../manual/shopify-inbox/...` trong báo cáo đều chuyển hướng về trang chủ Help Center. Trang đúng nằm dưới `https://help.shopify.com/en/manual/inbox/`.
> - **Đã xác nhận (observed)**:
>   - [agent-persona](https://help.shopify.com/en/manual/inbox/agent-persona):
>     - persona chỉ quy định giọng điệu và cách phục vụ; dữ kiện cửa hàng (đổi trả, phí ship, giờ làm việc, bảng size) phải nằm ở nội dung cửa hàng hoặc Knowledge Base;
>     - persona không ghi đè được cài đặt Inbox hay cơ chế an toàn;
>     - giới hạn 100 tin/hội thoại (khách chưa đăng nhập), 1.000 tin (đã đăng nhập), 50 hội thoại/ngày/khách;
>     - có sẵn rate limiting, lọc bot/spam, chặn người gửi;
>     - tra đơn luôn bắt đăng nhập;
>     - lời chào đặt ở theme editor, không nằm trong persona.
>   - [assigning-your-ai-staff-member](https://help.shopify.com/en/manual/inbox/assigning-your-ai-staff-member):
>     - 3 chế độ: *All conversations*, *Only when your staff is unavailable*, *Never*;
>     - khi chuyển sang nhân viên thì ngữ cảnh AI đi theo; nếu không có nhân viên thì đưa email của cửa hàng;
>     - người mua luôn thấy thông báo đang chat với AI, người bán không gỡ được;
>     - lịch sử hội thoại xem trong Inbox.
>   - [availability-and-first-reply](https://help.shopify.com/en/manual/inbox/chat-settings-and-appearance/availability-and-first-reply): giờ trực đặt theo từng ngày; 2 tin trả lời đầu tiên (trong giờ / ngoài giờ), mỗi tin tối đa 2.048 ký tự, chỉ gửi cho hội thoại do nhân viên xử lý.
>   - [training-your-agent](https://help.shopify.com/en/manual/inbox/training-your-agent): luyện bằng *practice scenarios* (chọn 1 trong 2 câu hoặc tự viết) hoặc chấm câu trả lời thật; hệ thống đề xuất persona mới, **không bao giờ tự áp dụng**.
> - **Chưa kiểm chéo**: giới hạn 100 *instant answers*, nút gợi ý 50 ký tự, Knowledge Base 1.000 facts, đường dẫn `Sales channels > Agentic`.
> - **Chưa xem tận mắt**: admin của store dùng thử. Chrome chuyển hướng sang `accounts.shopify.com` và extension chưa được cấp quyền trên domain này.

# Nghiên cứu UX: Cấu hình trợ lý AI và chat trên Shopify (khu `tro-ly-ai`)

*Mốc tham chiếu: Shopify Help Center (bản `/vi` và `/en`), cập nhật cuối 2026; theme Horizon; lộ trình Shopify Editions 2025–2026 (Winter '26 *Renaissance*, Spring '26 *Everywhere*, Fall '26 *Exponential*); ứng dụng Shopify Knowledge Base rời ngừng hoạt động 15/01/2027.*

---

## 1. Tóm tắt luồng chính của Shopify

Shopify tách cấu hình chat và AI thành 3 lớp rõ ràng:
1. **Hiển thị trên website** (`Online Store > Themes > Customize > App embeds > Online store chat`, ~4 thao tác): bật tiện ích chat, chọn kiểu nút nổi (`Button`, mặc định) hoặc thanh chat (`Message bar`, chỉ hiện khi bật Inbox agent), màu sắc, vị trí và lời chào.
2. **Vận hành & tự động hóa chat** (`Sales channels > Inbox > Chat settings`, ~3–5 thao tác/mục): đặt giờ hỗ trợ (mặc định luôn sẵn sàng), bật tin nhắn phản hồi đầu tiên trong/ngoài giờ, tạo câu trả lời tức thì (`Instant answers`), bật **Inbox agent** (mặc định tắt với shop đã dùng Inbox; chọn chế độ xử lý *mọi hội thoại* hoặc *chỉ khi nhân viên vắng mặt*), luyện giọng điệu qua tình huống mẫu (`practice scenarios`) trước khi bật.
3. **Nguồn tri thức cho AI** (`Sales channels > Agentic > Knowledge base` và `Settings > Policies`): quản lý dữ kiện phi sản phẩm (chính sách, vận chuyển, đổi trả, thương hiệu) dùng chung cho Inbox agent lẫn kênh AI ngoài (ChatGPT, Gemini, Copilot, Meta). Tri thức quét từ website mặc định **chưa xuất bản** cho đến khi người bán duyệt.

Mặc định đáng chú ý: gợi ý trả lời AI cho nhân viên bật sẵn (shop tiếng Anh ≤200.000 sản phẩm); nút *Track my order* luôn sẵn có kể cả khi tắt AI; Inbox agent yêu cầu tài khoản khách hàng mới (không chạy với legacy accounts).

---

## 2. Bảng đối chiếu hành vi, trạng thái, giới hạn và gợi ý cho NexusMart

| Hạng mục | Shopify làm gì (hành vi, trạng thái, giới hạn) | Bằng chứng (URL) | Loại | Gợi ý cho NexusMart |
|---|---|---|---|---|
| **Widget chat & lời chào** | Bật ở App embeds; kiểu `Button` (icon, nhãn, vị trí ngang/dọc) hoặc `Message bar` (giữa đáy màn hình, ẩn icon/nhãn/vị trí, cần Inbox agent). Lời chào bỏ trống sẽ tự sinh theo tên shop & trạng thái đăng nhập. Nút gợi ý trang chủ kiêm câu hỏi gửi AI tối đa 50 ký tự. | https://help.shopify.com/manual/shopify-inbox/chat-settings-and-appearance | observed | Gom toàn bộ tùy chỉnh giao diện (màu, vị trí, lời chào, 3–5 câu hỏi gợi ý ≤50 ký tự) về một tab trong Kênh Người Bán thay vì tách sang trình sửa theme. |
| **Instant answers & Quick replies** | *Instant answers*: tạo không giới hạn, hiển thị tối đa 100 mục, bật/tắt & kéo thả (`⋮⋮`); nút *Track my order* có sẵn (khách phải đăng nhập). *Quick replies*: phím tắt **1 từ** (bấm tia sét) cho nhân viên khi chat. | https://help.shopify.com/manual/shopify-inbox/instant-answers · https://help.shopify.com/manual/shopify-inbox/quick-replies | observed | Hỗ trợ 3–5 nút câu hỏi gợi ý mở màn (gọi thẳng tool tra đơn/mã giảm giá) và mẫu trả lời nhanh `/phimtat` cho nhân viên chat. |
| **Giờ hoạt động & tin nhắn vắng mặt** | Đặt khung giờ nhân viên trực; bật *Automated first reply* riêng cho trong/ngoài giờ (tối đa 2.048 ký tự). Nếu Inbox agent đặt chế độ *chỉ khi nhân viên vắng mặt*, AI trực thay tin nhắn vắng mặt. | https://help.shopify.com/vi/manual/shopify-inbox · https://help.shopify.com/en/manual/shopify-inbox | observed | Cho chọn 2 chế độ: *AI trực 24/7* hoặc *AI trực ngoài giờ*, kèm tin nhắn vắng mặt khi cả AI lẫn người bán tạm ngưng. |
| **AI gợi ý trả lời (Shopify Magic)** | Tự soạn bản nháp ở khung chat trước khi nhân viên trả lời; không tự gửi. Mặc định bật; yêu cầu admin & shop tiếng Anh, ≥1 hội thoại, ≤200.000 sản phẩm. | https://help.shopify.com/en/manual/shopify-inbox | observed | Giữ nguyên tắc "gợi ý, không tự gửi" trong mục Tin nhắn của NexusMart và thêm tùy chọn giọng điệu chung với trợ lý. |
| **Nguồn AI Inbox & bàn giao người thật** | Inbox agent đọc: danh mục sản phẩm, `Settings > Policies`, trang/blog/hướng dẫn công khai, Knowledge Base, và tìm web có trích dẫn (đánh giá sản phẩm); tra đơn, thêm giỏ. Trần: 100 tin (chưa đăng nhập), 1.000 tin (đã đăng nhập), 50 hội thoại/ngày. Chuyển sang thư mục `Unassigned` kèm ngữ cảnh AI khi khách yêu cầu, AI không xử lý được, hoặc chạm trần; ngoài giờ thì đưa email shop. | https://help.shopify.com/vi/manual/shopify-inbox · https://help.shopify.com/en/manual/shopify-inbox | observed | Chuẩn hóa nguồn tri thức theo shop (sản phẩm, khuyến mãi, chính sách shop + FAQ riêng) tách khỏi tài liệu chung của sàn; chuyển phiếu hỗ trợ kèm tóm tắt ngữ cảnh AI và đặt trần tin nhắn/phiên chống spam. |
| **Knowledge Base & Shopify Catalog** | Tích hợp vào `Sales channels > Agentic > Knowledge base` (thay app rời ngừng 15/01/2027). Tự quét trang công khai (chờ duyệt) + đồng bộ admin/Policies; người bán sửa/ghi đè/thêm theo danh mục, tối đa **1.000 facts**. Xem nguồn tham chiếu và nhập câu hỏi thử (gắn nhãn test). Sản phẩm đi qua *Shopify Catalog* (mặc định `Manage for me`, loại B2B). | https://help.shopify.com/en/manual/online-sales-channels/agentic | observed | Làm bản gọn cho shop Việt: 1 trang "Tri thức trợ lý" gồm chính sách cửa hàng + mục FAQ tự nhập (vd. tối đa 50–100 mục) có công tắc bật/tắt từng mục và hộp hỏi thử ngay. |
| **Chạy thử & xem lại hội thoại** | Luyện persona qua *practice scenarios* (chọn/viết mẫu), duyệt thủ công gợi ý cập nhật; đánh giá từng câu AI ngay trong hội thoại thật. Xem lại hội thoại tại trang Inbox với nhãn chủ đề tự động (*Sales*, *Support*, *Store Policies*). | https://help.shopify.com/en/manual/shopify-inbox | observed | Bắt buộc có hộp "Hỏi thử trợ lý" (không tính vào thống kê thật) trước khi bật widget và màn xem lịch sử hội thoại + gắn nhãn chủ đề + nút báo câu sai cho người bán. |
| **Chỉ số (Inbox Analytics)** | Trang `Overview`: *Assisted sessions*, *Assisted orders*, *Response time*, *Satisfaction rate*, lọc theo ngày; hỏi nhanh xu hướng qua Sidekick. | https://help.shopify.com/en/manual/shopify-inbox | observed | Bổ sung vào báo cáo AI của người bán: số phiên trợ lý hỗ trợ, số đơn có tương tác AI, tỷ lệ chuyển sang người bán, tỷ lệ hài lòng; quản trị sàn gom chỉ số toàn sàn + top câu AI trả lời kém. |
| **Shopify Magic & Sidekick (phạm vi)** | *Shopify Magic*: viết mô tả sản phẩm ngay ô soạn với giọng (*Expert, Playful, Supportive, Sophisticated, Persuasive, Custom*) và chỉ dẫn độ dài/định dạng. *Sidekick*: trợ lý riêng cho người bán trong admin (báo cáo/ShopifyQL, tạo Flow, khối theme, app nhỏ, tác vụ nhiều bước chờ 1 lần duyệt; hỗ trợ thoại/chia sẻ màn hình). | https://help.shopify.com/en/manual/shopify-magic · https://help.shopify.com/en/manual/your-account/shopify-sidekick · Editions 2026 (FoxEcom, NoProb: inferred) | observed / inferred | Giữ phạm vi viết mô tả sản phẩm bằng preset giọng + độ dài (ngắn/vừa/chi tiết) tiếng Việt; chưa cần xây Sidekick thao tác đa bước cho admin lúc này. |

---

## 3. 5 điểm đáng học nhất & 3 điểm không nên học

**5 điểm đáng học nhất:**
1. **Tách rõ "giọng điệu (persona)" khỏi "nguồn sự thật (tri thức)"**: tránh người bán nhồi chính sách đổi trả vào ô hướng dẫn khiến AI trả lời thiếu nhất quán; sai dữ kiện thì sửa đúng nguồn.
2. **Hộp chạy thử & duyệt thủ công trước khi chạy thật**: *practice scenarios* và câu hỏi test gắn nhãn riêng giúp người bán nhỏ yên tâm bật AI mà không sợ nói bậy với khách thật.
3. **Bàn giao liền mạch kèm ngữ cảnh và phương án ngoài giờ**: chuyển sang người bán (tạo phiếu hỗ trợ) giữ nguyên đoạn chat AI và có fallback rõ khi ngoài giờ làm việc.
4. **Chỉ số gắn trực tiếp với doanh thu**: *Assisted orders* và *Assisted sessions* thuyết phục người bán nhỏ hơn nhiều so với chỉ số kỹ thuật kiểu độ trễ hay token.
5. **Giới hạn an toàn theo phiên (100/1.000 tin, 50 hội thoại/ngày)**: bảo vệ chi phí LLM cho sàn nhiều shop khỏi bot/spam nhưng không cản khách mua thật.

**3 điểm không nên học:**
1. **Tách cài đặt chat sang 3–4 menu rời** (*App embeds* ở Theme, *Chat settings*, *Inbox app*, *Agentic > Knowledge base*): quá rối với chủ shop nhỏ Việt Nam; NexusMart nên gom vào một mục **Trợ lý AI** duy nhất trong Kênh Người Bán.
2. **Đầu tư hệ thống Agentic Storefronts / Shopify Catalog / Knowledge Base 1.000 facts cho ChatGPT/Copilot/Gemini**: quá nặng và ngoài phạm vi bán hàng trên website gian hàng của NexusMart hiện tại.
3. **Tự tìm kiếm web mở rộng để trích đánh giá sản phẩm & xây Sidekick tạo app/Flow đa bước**: tìm web ngoài dễ kéo thông tin sai lệch hoặc đối thủ với shop nhỏ Việt Nam không có thương hiệu lớn; còn Sidekick đa tác vụ quá nặng so với nhu cầu hiện tại.

---

## 4. Bảng "Người bán / quản trị chỉnh được gì"

| Thiết lập | Nơi đặt trong admin (đường dẫn menu) | Giá trị mặc định | Giới hạn (ký tự / số mục / số nguồn) | Loại |
|---|---|---|---|---|
| Bật/tắt tiện ích chat & kiểu hiển thị (`Button` / `Message bar`), màu, vị trí, icon | `Online Store > Themes > Customize > App embeds > Online store chat` | Tắt cho tới khi bật; kiểu `Button` (thường góc dưới phải) | `Message bar` chỉ khả dụng khi bật Inbox agent; không thấy công bố giới hạn khác | observed |
| Lời chào (Greeting) | `App embeds > Online store chat` (hoặc `Inbox > Chat settings`) | Trống → tự tạo theo tên shop & trạng thái đăng nhập | Không thấy công bố giới hạn ký tự | observed |
| Nút gợi ý câu hỏi trên trang chủ (vd. theme Horizon) | `Online Store > Themes > Customize` (khối nút chat trang chủ) | Không có sẵn | Tối đa **50 ký tự**/nút (trống hoặc >50 sẽ ẩn) | observed |
| Câu trả lời tức thì (`Instant answers` / FAQ) & thứ tự | `Sales channels > Inbox > Chat settings > Instant answers` | Tạo mới mặc định Bật; *Track my order* luôn sẵn có | Tạo không giới hạn; hiển thị tối đa **100 mục**; không thấy giới hạn ký tự nội dung | observed |
| Câu trả lời nhanh (`Quick replies`) | Ứng dụng/web `Inbox > Settings > Quick replies` | Trống | Phím tắt đúng **1 từ**; không thấy giới hạn số mục/ký tự nội dung | observed |
| Giờ hoạt động & Tin nhắn phản hồi đầu tiên (trong/ngoài giờ) | `Sales channels > Inbox > Chat settings > Availability` | Luôn sẵn sàng (*Always available*); phản hồi tự động tắt | Tối đa **2.048 ký tự**/tin nhắn | observed |
| Yêu cầu đăng nhập / Pre-chat form & dòng tiếp thị | `Sales channels > Inbox > Chat settings` | Tùy loại tài khoản khách hàng | Nhãn tiếp thị tối đa **100 ký tự** | observed |
| Bật/tắt Inbox agent, chế độ trực & Persona | `Sales channels > Inbox` (trang Inbox agent) | Tắt (với shop cũ); persona sinh nháp từ dữ liệu shop | **100 tin**/hội thoại (khách vãng lai), **1.000 tin** (đã đăng nhập), **50 hội thoại/ngày/khách**; không thấy giới hạn ký tự persona | observed |
| Gợi ý trả lời AI cho nhân viên (Shopify Magic) | `Inbox > Settings > Message preferences` | Bật sẵn (nếu đủ điều kiện) | Shop & admin tiếng Anh, ≥1 hội thoại, **≤200.000 sản phẩm** | observed |
| Cơ sở tri thức AI (Knowledge Base) | `Sales channels > Agentic > Knowledge base` | Facts quét từ storefront **chưa xuất bản**; nguồn admin/Policies đồng bộ | Tổng tối đa **1.000 facts** (tự động + thủ công); không quét được nếu shop đặt mật khẩu; không thấy giới hạn ký tự/fact | observed |
| Kênh AI ngoài (`Manage for me` / `Manual`) | `Sales channels > Agentic` | `Manage for me` (tự bật kênh khả dụng) | Yêu cầu đủ 3 chính sách ở `Settings > Policies`; sản phẩm đủ tên, ≥1 ảnh, giá >0, trừ B2B | observed |
| Giọng điệu & độ dài mô tả sản phẩm (Shopify Magic) | Trình soạn mô tả tại `Products > [Sản phẩm]` | Theo prompt nhập | 6 giọng gợi ý (*Expert, Playful, Supportive, Sophisticated, Persuasive, Custom*); độ dài ghi trong prompt | observed |
| Quản trị cấp sàn (tài liệu RAG chung / giám sát nhiều shop) | Không áp dụng (Shopify là SaaS đơn shop; mỗi shop tự quản trị) | Không thấy được | Không thấy được | observed |

---

## 5. Cách Shopify xử lý nội dung do người bán nhập

- **Rào chắn ghi đè cài đặt & hành vi an toàn** (`observed`, `help.shopify.com/en/manual/shopify-inbox`): tài liệu nêu rõ *persona* chỉ điều chỉnh cách diễn đạt, **không thể ghi đè cài đặt Inbox hoặc cơ chế an toàn tích hợp** (như cấm bàn giao nhân viên hay ép chèn gợi ý sản phẩm vào mọi câu); chỉ dẫn trái quy tắc hệ thống có thể bị bỏ qua.
- **Tách nguồn chuẩn khỏi chỉ dẫn tự do** (`observed`, `help.shopify.com/en/manual/shopify-inbox`): dữ kiện ghi trong persona không được xem là nguồn sự thật chính thức; AI ưu tiên catalog, `Settings > Policies` và Knowledge Base.
- **Cổng duyệt trước khi áp dụng & giới hạn tần suất** (`observed`, `help.shopify.com/en/manual/online-sales-channels/agentic`, `help.shopify.com/en/manual/shopify-inbox`): facts quét từ web phải qua bước duyệt xuất bản; thay đổi persona từ luyện tập không tự áp dụng mà phải bấm chấp nhận; áp trần 1.000 facts, 100/1.000 tin nhắn và 50 hội thoại/ngày.
- **Cô lập quyền giữa AI cho người mua và AI quản trị** (`inferred`, từ phân tích bảo mật bên thứ ba trên Armo/NoProb): Inbox agent chỉ dùng nguồn đã duyệt và thao tác giới hạn phía người mua, tách khỏi Sidekick có quyền gọi API quản trị (và Sidekick yêu cầu người bán xác nhận trước khi chạy thay đổi).
- **Phần không thấy được**: Shopify không công bố chi tiết bộ lọc kiểm duyệt tự động cho từng dòng fact/FAQ người bán nhập, cơ chế phát hiện/chặn chèn lệnh (*prompt injection*) bên trong mô hình, hay giới hạn ký tự cho trường persona và từng mục Knowledge Base.
