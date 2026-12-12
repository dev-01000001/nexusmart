<!-- agy ux-researcher (gemini-4-neon-xhigh), conversation d5a69c05-6f88-4e56-a460-dae3aa325d6c, 1 lượt, 321 s, 12/12/2026. Chưa kiểm chéo trừ khi ghi rõ ở de-xuat.md. -->

# Nghiên cứu UX: Tidio Lyro AI Agent — Cấu hình Trợ lý AI cho shop nhỏ

*Nguồn & mốc thời gian: tài liệu công khai `help.tidio.com` (từng bài không hiển thị ngày đăng riêng; tra cứu 12/2026), bảng giá mới áp dụng từ **16/11/2026** (`tidio.com/pricing`), và case study kỹ thuật cùng Anthropic (`claude.com/customers/tidio`). Không đăng nhập dùng thử; giao diện bên trong tài khoản thật: **không thấy được**.*

---

## 1. Tóm tắt luồng chính của Tidio Lyro

Tidio thiết kế luồng bật Lyro cho chủ shop nhỏ theo **4 bước dạng checklist** (sau khi bật trên ít nhất 1 kênh, trang `Setup` tự chuyển thành bảng điều khiển `Hub`) *(observed, [Lyro Overview](https://help.tidio.com/hc/en-us/articles/9003475527196-Lyro-the-conversational-AI-agent))*:

1. **Nạp tri thức** (`Knowledge > Data sources`): dán URL website để quét tự động thành cặp Q&A, nhập Q&A tay, tải file PDF/CSV hoặc đồng bộ danh mục sản phẩm/Help Center.
2. **Cấu hình nhân cách & bàn giao** (`Configure > General`, `Behavior > Guidance`, `Behavior > Handoff`): đổi tên (nếu muốn), chọn giọng điệu, viết quy tắc hành vi ngắn và chọn cách xử lý khi hết giờ làm việc hoặc không biết trả lời.
3. **Chạy thử an toàn** (`Playground`): hỏi thử bằng câu tự gõ hoặc câu mẫu sinh từ dữ liệu; thêm thẳng câu trả lời còn thiếu ngay trong màn hình thử mà **không tốn hạn mức**.
4. **Bật trên kênh** (`Channels > Live conversations`): kích hoạt widget chat. Khi bật lần đầu, Tidio tự tắt một số luồng `Visitor says` mặc định để tránh đụng độ kịch bản.

**Mặc định quan trọng:** tên `Lyro`; giọng điệu `Neutral`; bật `Use emojis`; tự nhận diện **51 ngôn ngữ** (có Tiếng Việt); khi không trả lời được tự `Transfer conversation to agent` ở cả trạng thái online/offline; widget nằm **góc dưới phải**.

---

## 2. Bảng phân tích chi tiết theo 6 hạng mục

| Hạng mục | Tidio Lyro làm gì (hành vi, trạng thái, giới hạn) | Bằng chứng (URL) | Phân loại | Gợi ý cho NexusMart |
| :--- | :--- | :--- | :--- | :--- |
| **1. Nguồn kiến thức & gợi ý thiếu** | Quét tối đa **500 URL** (`Scan priority pages` tới 100 trang), **không tự cập nhật** (bấm `Re-sync` thủ công sẽ ghi đè sửa tay). Nhận **PDF** (30 MB/file, tối đa 10 file & 50 MB/lô; đọc được chữ trong ảnh nhưng không nhập ảnh), **CSV** (512 KB, 500 dòng/file, tổng **10.000 mục**, 500 ký tự/câu hỏi), Q&A tay, Help Center, catalog. `Suggestions` gom câu AI không biết + câu nhân viên đã xử lý. | [Data sources](https://help.tidio.com/hc/en-us/articles/21463748798108-Data-sources-Lyro-s-knowledge-base), [Suggestions](https://help.tidio.com/hc/en-us/articles/17393478952092-Lyro-Suggestions) | `observed` | Cho shop nhập **Q&A thủ công** (chính sách đổi trả, phí ship, giờ mở cửa) + tải PDF/CSV ngắn; kế thừa sẵn dữ liệu sản phẩm/khuyến mãi của NexusMart mà không cần quét URL ngoài. |
| **2. Nhân cách, giọng điệu & ngôn ngữ** | Đổi tên tối đa **20 ký tự**. Chọn 4 tông (`Neutral`/`Friendly`/`Formal`/`Custom`), bật/tắt emoji. `Guidance` viết quy tắc bằng ngôn ngữ tự nhiên (tối đa **2.500 ký tự/mục**; bật 5 mục ở Free/Starter/Growth, 10 ở Plus, >10 ở Premium; tổng lưu 100 mục). Hỗ trợ **51 ngôn ngữ** gồm Tiếng Việt. Lời chào tĩnh tách sang `Flows launcher`/widget Home. | [Lyro Guidance](https://help.tidio.com/hc/en-us/articles/13642398539036-Lyro-Guidance), [Multilanguage](https://help.tidio.com/hc/en-us/articles/10041284534044-Lyro-Multilanguage-support) | `observed` | Gom tên trợ lý, lời chào, giọng điệu (Thân thiện/Lịch sự/Ngắn gọn), bật/tắt emoji và 3–5 quy tắc hành vi vào **1 trang cài đặt**; mặc định Tiếng Việt. |
| **3. Bàn giao người thật & ngoài giờ** | Tách riêng hành vi khi nhân viên **online** và **offline** (theo `Operating hours`): `Transfer to agent` (đẩy vào Unassigned kèm lịch sử), `Create a ticket` (xin email + transcript), hoặc `Keep conversation`. Sửa được tin nhắn chuyển tiếp; chọn `Lyro responds`: `Always` hoặc chỉ khi offline. Có `Handoff Audiences` và `Handoff guidance`. | [Lyro Overview](https://help.tidio.com/hc/en-us/articles/9003475527196-Lyro-the-conversational-AI-agent), [Online/Offline](https://help.tidio.com/hc/en-us/articles/5399286434460-Using-your-widget-s-online-offline-status) | `observed` | Tận dụng sẵn cơ chế phiếu hỗ trợ của NexusMart: cho shop đặt **giờ trực**; trong giờ chuyển chat trực tiếp, ngoài giờ tự tạo phiếu + hiện thông báo hẹn giờ trả lời. |
| **4. Playground, xem lại & sửa sai** | `Playground` chạy thử miễn phí, gợi ý câu mẫu và cho điền ngay câu trả lời thiếu. Trong `Inbox` có nút **thumbs up/down** dưới câu trả lời Lyro (gửi phản hồi cho Tidio). Biến câu sai/thiếu thành tri thức qua `Suggestions > Review suggestion` (xem tối đa 10 hội thoại gốc) → sửa đáp án → `Save as a Q&A` (dùng cho cả Lyro & Copilot). | [Test Lyro](https://help.tidio.com/hc/en-us/articles/7211119567132-Test-Lyro-before-it-goes-live), [Suggestions](https://help.tidio.com/hc/en-us/articles/17393478952092-Lyro-Suggestions) | `observed` | Làm khung **Chạy thử** ngay cạnh phần cài đặt (có nút thử gọi tool bằng ngữ cảnh giả lập) và nút **"Lưu thành Q&A"** ngay từ hộp thư hoặc danh sách câu AI phải chuyển người. |
| **5. Chỉ số & giới hạn gói** | `Analytics > AI Support` (lọc 30 ngày/tùy chọn): tổng hội thoại, đã tự giải quyết, **Resolution Rate** (Tidio nêu trung bình ~67%–75%; nguồn phụ đánh giá thực tế ~55%–65%), tỉ lệ chuyển người. Sau 16/11/2026: Free có **50 hội thoại Lyro trọn đời**; gói trả phí gộp chung hạn mức AI + người (Starter/Growth từ 50~$39 đến 1.000+~$700/tháng), tự nâng gói ở **95%** (tắt được). | [Pricing](https://www.tidio.com/pricing), `help.tidio.com` (AI Support; Billable conversations); `inferred`: `aitoolradar.io`, `charla.com` | `observed` & `inferred` | Hiển thị 4 chỉ số cốt lõi cho shop (tổng phiên, tỉ lệ tự giải quyết, tỉ lệ chuyển người, tỉ lệ bấm thêm giỏ/xem sản phẩm); quản trị sàn theo dõi tỉ lệ fallback và cảnh báo shop vượt hạn mức token. |
| **6. Cài đặt widget** | Chỉnh màu nền/màu nút, vị trí góc dưới **phải/trái** tách riêng **Desktop & Mobile**, nút bật/tắt hiển thị trên di động, cỡ nút mobile (nhỏ/vừa/lớn). Tối đa **5 `Conversation starters`** bật cùng lúc (không dùng chung được với `Flows launcher`). Có xem trước trực tiếp. | [Customize Widget](https://help.tidio.com/hc/en-us/articles/5398825058588-Customize-Your-Chat-Widget) | `observed` | Bổ sung chọn màu theo bộ màu site shop, vị trí trái/phải, công tắc ẩn hoặc thu nhỏ trên di động, và tối đa **5 câu hỏi gợi ý** bấm gửi nhanh. |

---

## 3. 5 điểm đáng học nhất và 3 điểm không nên học

**5 điểm đáng học:**
1. **Checklist 4 bước + `Playground` không tốn hạn mức**: giảm rào cản tâm lý cho chủ shop nhỏ trước khi bật AI gặp khách thật.
2. **Vòng lặp `Suggestions` → xem hội thoại gốc → `Save as a Q&A`**: biến câu AI bí thành tri thức mới trong 2 thao tác, nuôi chung cả Trợ lý AI lẫn Gợi ý trả lời cho người bán.
3. **Tách hành vi bàn giao Online / Offline**: rất hợp shop nhỏ Việt Nam (ban ngày chat trực tiếp, tối muộn tự tạo phiếu hỗ trợ kèm lịch sử chat).
4. **Cấu hình nhân cách nhẹ (`Tone` có sẵn + công tắc Emoji + vài quy tắc ngắn)**: chủ shop không cần biết viết prompt vẫn chỉnh được giọng bán hàng.
5. **Tách cài đặt hiển thị Mobile và `Conversation starters` (tối đa 5 câu)**: tối ưu màn hình nhỏ vốn chiếm đa số ở VN và dẫn dắt người mua tới đúng khả năng của bot (tra đơn, mã giảm giá, tìm sản phẩm).

**3 điểm không nên học:**
1. **Tách lời chào sang `Flows` và làm xung đột `Flows launcher` với `Conversation starters`**: cấu trúc phân mảnh, gây khó hiểu cho người bán nhỏ; NexusMart nên gom toàn bộ lời chào và câu gợi ý vào cùng trang Trợ lý AI.
2. **Mô hình bán theo gói hội thoại nhỏ (50–100 phiên) kèm tự động nâng gói ở 95% và bán lẻ add-on (gỡ nhãn, Copilot)**: dễ gây phản cảm về chi phí bất ngờ với tiểu thương VN và vượt phạm vi hiện tại; sàn chỉ cần đặt hạn mức chống lạm dụng hợp lý.
3. **`Proactive roles`, `Handoff Audiences` đa điều kiện và `Actions/MCP` gọi API ngoài tùy ý**: quá phức tạp với shop nhỏ và tăng diện tấn công chèn lệnh; NexusMart đã có bộ tool cố định an toàn chạy bằng JWT của người mua.

---

## 4. Bảng: Người bán / quản trị chỉnh được gì

*(Tidio là SaaS đơn shop nên mọi mục dưới đây nằm ở quyền chủ shop/quản trị dự án; tách quyền quản trị sàn kiểu NexusMart: không áp dụng.)*

| Thiết lập | Nơi đặt trong admin (đường dẫn menu) | Giá trị mặc định | Giới hạn (ký tự, mục, nguồn) | Phân loại |
| :--- | :--- | :--- | :--- | :--- |
| Tên trợ lý AI | `Lyro AI Agent > Configure > General > Identity` | `Lyro` | Tối đa **20 ký tự** | `observed` |
| Ngôn ngữ hỗ trợ & dự phòng | `Lyro AI Agent > Configure > General > Languages` | Mọi ngôn ngữ hỗ trợ (tự nhận diện) | **51 ngôn ngữ** (có Tiếng Việt) | `observed` |
| Giọng điệu (`Tone of voice`) | `Lyro AI Agent > Behavior > Guidance` | `Neutral` | 4 lựa chọn (`Neutral`, `Friendly`, `Formal`, `Custom`) | `observed` |
| Dùng emoji (`Use emojis`) | `Lyro AI Agent > Behavior > Guidance` | **Bật** | Công tắc bật/tắt (không trừ suất Guidance) | `observed` |
| Quy tắc hành vi (`Guidance`) | `Lyro AI Agent > Behavior > Guidance` | Trống | **2.500 ký tự/mục**; lưu tối đa **100 mục**; bật đồng thời **5** (Free–Growth) / **10** (Plus) / **>10** (Premium) | `observed` |
| Nguồn URL website | `Lyro AI Agent > Knowledge > Data sources` | Trống | Tối đa **500 URL** tổng (`Scan priority pages`: 100 trang); Re-sync thủ công | `observed` |
| Nguồn PDF & CSV / Q&A tay | `Lyro AI Agent > Knowledge > Data sources` | Trống | PDF: **30 MB/file**, 10 file & **50 MB/lô**; CSV: **512 KB**, 500 dòng/file, tổng **10.000 mục**; câu hỏi **500 ký tự** (giới hạn câu trả lời & số Q&A tay: **không thấy được**) | `observed` |
| Hành vi & tin nhắn bàn giao | `Lyro AI Agent > Behavior > Handoff > Handoff behavior` | `Transfer conversation to agent` (cả online/offline) | 3 hành động cho mỗi trạng thái; giới hạn ký tự tin nhắn: **không thấy được** | `observed` |
| Thời điểm Lyro phản hồi | `Lyro AI Agent > Channels > Live conversations` | `Always` *(inferred từ luồng bật mặc định)* | 2 chế độ: `Always` hoặc `Only when human agents are offline` | `observed` / `inferred` |
| Giờ làm việc | `Settings > Operating hours` | Không bật lịch tự động *(inferred)* | Theo khung giờ trong tuần | `observed` |
| Màu sắc, vị trí & ẩn di động | `Settings > Live Chat > Appearance` (`General`; `Visibility and position`) | Góc **dưới phải**; bật hiển thị Desktop/Mobile *(inferred)* | 2 vị trí ngang (trái/phải); 3 cỡ nút mobile; dời dọc cần code riêng | `observed` |
| Câu hỏi gợi ý (`Conversation starters`) | `Settings > Live Chat > Appearance > Content > Home` | Trống *(inferred)* | Bật đồng thời tối đa **5 câu**; giới hạn ký tự: **không thấy được** | `observed` |

---

## 5. Xử lý nội dung do người bán nhập (giới hạn, kiểm duyệt, chống chèn lệnh)

- **Giới hạn độ dài & tải hệ thống** (`observed`, [Data sources](https://help.tidio.com/hc/en-us/articles/21463748798108-Data-sources-Lyro-s-knowledge-base), [Guidance](https://help.tidio.com/hc/en-us/articles/13642398539036-Lyro-Guidance), `help.tidio.com` — *Tidio AI: Terms and Fair Use Policy*): áp trần cứng theo ký tự/dung lượng (bảng mục 4) và áp *Fair Use Policy* theo tổng token vào/ra trượt 24 giờ — nếu vượt bách phân vị 95 trong 2 ngày liên tiếp, Tidio có quyền xếp hàng hoặc giảm tốc sau khi báo email trước 24 giờ.
- **Ràng buộc tri thức & xử lý xung đột** (`observed`, [Guidance](https://help.tidio.com/hc/en-us/articles/13642398539036-Lyro-Guidance)): Lyro bị khóa chặt chỉ trả lời từ nguồn dữ liệu shop cung cấp (không lấy kiến thức web mở). Các khối `Guidance` chạy **song song, không có thứ tự ưu tiên**, nên nếu người bán viết mâu thuẫn sẽ gây phản hồi khó lường (Tidio chỉ khuyến nghị tự gộp và thử trên khung preview).
- **Chính sách kiểm duyệt & pháp lý** (`observed`, `help.tidio.com` — *Tidio AI: Terms and Fair Use Policy*): cấm tạo spam, mã độc, tư vấn y tế/pháp lý/đầu tư chưa xác minh, đảo ngược system prompt, và bắt buộc thông báo người dùng đang trò chuyện với AI.
- **Chống chèn lệnh (prompt injection)** (`observed`, [Anthropic–Tidio Case Study](https://claude.com/customers/tidio), `help.tidio.com` — *Security Policy*): Tidio nêu lý do chọn nền tảng **Claude** vì có lớp an toàn sẵn và khó bị jailbreak; với tool/API (`Actions`/`MCP`), Tidio nhấn mạnh phải phân quyền tối thiểu và xác thực ở backend thay vì tin vào prompt. **Cơ chế tự động kiểm duyệt hay bộ lọc làm sạch chống chèn lệnh riêng cho nội dung người bán nhập vào `Guidance`/`Q&A`/`PDF`: không thấy được** trong tài liệu công khai.
