# Đề xuất: Cấu hình trợ lý AI (phiên 2, khu `tro-ly-ai`)

Căn cứ:
- hiện trạng đã đi ở [`hien-trang.md`](hien-trang.md): stack `7d005f2c`, LLM mock;
- báo cáo agy cho 7 nền tảng trong thư mục này;
- phần manager tự kiểm chéo ghi ở đầu `shopify.md` và `shopee.md`.

Mức tin cậy của từng nguồn:
- **Shopify**: đọc trực tiếp trên help.shopify.com.
- **Gorgias** (Playground, giọng điệu, chuyển người) và **Intercom** (Guidance có danh mục, mẫu, theo giờ làm việc, bản nháp): đọc trực tiếp các trang chính.
- **Shopee, Sapo, Haravan, Tidio**: chỉ có báo cáo agy. Riêng Shopee, URL gốc trả 404, và một nguồn phụ trái với báo cáo ở điểm tỉ lệ phản hồi. Mọi con số của 4 nền tảng này coi là `inferred`.
- **Trang cần đăng nhập**: xem tận mắt ở [`shopify-tan-mat.md`](shopify-tan-mat.md) và [`shopee-tan-mat.md`](shopee-tan-mat.md).
  - Shopify: xem được Chính sách và Sidekick. Inbox cần gói trả phí nên không xem được màn cài đặt tác nhân AI.
  - Shopee: tài khoản chưa mở shop, mọi trang chuyển về trang đăng ký người bán.

## 1. Lỗi (P0, làm trước mọi cải tiến)

| # | Lỗi | Sửa | Công sức | Rủi ro hồi quy | Nghiệm thu |
|---|---|---|---|---|---|
| L1 | Trợ lý của người mua không đọc chính sách của cửa hàng; gợi ý trả lời cho người bán thì có đọc. Hai bên trả lời khác nhau. | `search_policies` trả thêm các đoạn chính sách của cửa hàng đang xem, từ hai nguồn đã xuất bản và đều là RPC công khai (không cần JWT người mua, `pkg/common/auth/auth.go:288-293`): (1) khối chính sách trong cấu hình site qua `GetSiteByShop`; (2) trang riêng `/policies` qua `GetPublicSitePageByHost(host, "policies")`, đúng RPC mà website dùng để hiện trang này. Không dùng `GetSitePage`, vì RPC này bắt buộc đăng nhập (`auth.go:94`) và là đường của gợi ý trả lời cho người bán. Cả hai nguồn đi qua `sanitizeShopPolicyChunks`, cache ngắn theo `shop_id`. Gắn nhãn "Quy định của cửa hàng" và trích dẫn `/policies`. Prompt thêm luật: văn bản của cửa hàng trái quy định sàn thì nêu quy định sàn. Chỉ dùng code có sẵn trong `shop_policy.go`. | S | Prompt dài thêm (≤ 3 đoạn × 800 ký tự). Chính sách cửa hàng có thể chứa câu chèn lệnh (đã có guardrail; thêm ca eval). | Website Bạch Đằng, khách chưa đăng nhập hỏi "đổi size tận nhà có mất phí không?" thì trả lời đúng theo khối chính sách của cửa hàng, có trích dẫn. Câu hỏi về thời hạn đổi trả vẫn ra 7 ngày theo sàn. Thêm ≥ 3 ca eval. |
| L2 | Trợ lý luôn báo "giờ hỗ trợ 08:00–22:00" (env chung của sàn), không theo giờ cửa hàng. Phiếu đêm khuya bị "Chờ ngoài giờ" dù cửa hàng không đặt giờ. | Giờ làm việc chỉ có một nguồn: cấu hình trả lời tự động của `chat` (`work_start_hour`, `work_end_hour`, `timezone`). Trợ lý lấy trạng thái trong/ngoài giờ từ phản hồi tạo hội thoại của `chat` (đề xuất D1 cho phiên 6). Cửa hàng chưa đặt giờ thì không nói giờ, chỉ nói "cửa hàng sẽ trả lời trong mục Tin nhắn". Bỏ `ASSISTANT_BUSINESS_HOUR_*`. Lưu ý: `isOutsideWorkHours` của `chat` coi giờ bắt đầu bằng giờ kết thúc (mặc định 0/0) là "mở 24 giờ", nên 0/0 vừa là "chưa đặt" vừa là "24/7". Quy tắc đề xuất: trợ lý chỉ nói giờ khi cửa hàng bật tin ngoài giờ (`offline_enabled`) **và** giờ bắt đầu khác giờ kết thúc; trường hợp còn lại không nói giờ. | S (trợ lý) + S (chat, phiên 6) | Câu trả lời khi chuyển người thay đổi; test e2e đang so chuỗi "08:00–22:00" phải sửa theo. | Cửa hàng không đặt giờ thì câu chuyển người không có giờ, phiếu `connected`. Cửa hàng đặt 9–17 và chuyển lúc 20:00 thì phiếu `queued_offline` và câu trả lời có "9:00–17:00". |
| L3 | Câu xác nhận thêm giỏ lộ mã SKU; nhánh hết hàng lộ "(Mã: `<id>`)". | Chỉ in tên và phân loại. | S | Thấp | Test đơn vị: chuỗi trả về không chứa `sku_code`/UUID. |
| L4 | "Báo cáo AI" bỏ qua câu hỏi: câu nào cũng ra một mẫu; hỏi cửa hàng khác thì lặng lẽ trả số của cửa hàng mình. | Trả lời đúng 4 câu gợi ý bằng dữ liệu thật: bán chạy; doanh thu và tỉ lệ huỷ; SKU sắp hết (đọc tồn kho thấp qua `product` bằng JWT người bán); so sánh kỳ này với kỳ trước (gọi `GetSellerReport` 2 khoảng ngày). Tồn kho thấp đọc qua `ProductService.ListProducts` với `low_stock = true` (bộ lọc dành cho người bán, `product.proto:237`), gọi bằng JWT người bán. Câu tự do thì model viết 2–3 câu nhận xét chỉ từ số đã lấy (`VerifyGrounding` số tiền). Nhắc cửa hàng khác thì trả "chỉ xem được số liệu của cửa hàng bạn". "tháng này" nghĩa là từ ngày 1. Không gọi model thì không ghi chi phí. | M | Đổi hình dạng câu trả lời; bảng đối chiếu phía web phải giữ. | (1) Bốn câu gợi ý ra bốn nội dung khác nhau. (2) Doanh thu gộp, số đơn hoàn tất, số đơn huỷ trong câu trả lời bằng đúng `gmv_vnd`, `completed_orders`, `cancelled_orders` của `GetSellerReport` cùng khoảng ngày; kỳ trước so với kỳ này dùng hai khoảng cùng độ dài. (3) Danh sách sắp hết khớp `/seller/products` lọc "Sắp hết". (4) Câu hỏi về cửa hàng khác ra câu từ chối. Không so với "Tổng thu tích luỹ" ở `/seller/finance`: đó là số đã quyết toán theo sổ cái, khác định nghĩa với GMV. Báo cáo đơn ghi 56 đơn hoàn tất trong 7 ngày, còn trang tài chính ghi phí của "10 đơn hoàn tất"; chưa đối chiếu, chuyển phiên 6 kiểm (D9). |
| L5 | `/admin/policies` báo 0 tài liệu trong khi trợ lý trích 6 tài liệu nhúng. | Trả cả tài liệu nhúng (nhãn "Tài liệu gốc", chỉ đọc). Bản trong DB cùng `slug` thì ghi đè và hiện "Đã chỉnh". | S | Thấp; quy tắc gộp đã có test `uc_ai11_db_merge_test.go`. | Trang hiện 6 tài liệu gốc. Sửa `returns` thì trợ lý trích bản mới ngay. |
| L6 | Phiếu chuyển người không đổi trạng thái khi người bán đã trả lời (67 phiếu: 47 "đã kết nối", 20 "chờ ngoài giờ", 0 đóng). Quản trị đóng được phiếu (`UpdateHandoffTicket`), nhưng người thật sự trả lời khách là người bán, trong chat. | **Phần P0, tối thiểu:** `assistant` nghe `chat.message_created`. Người bán trả lời trong hội thoại của phiếu thì phiếu chuyển "Đang xử lý" và ghi thời điểm trả lời đầu. Việc người bán bấm "Đã xong" và bộ lọc "Quá hạn 24 giờ" là tính năng mới, để ở P1 (mục 4). Phiếu thuộc cửa hàng hay đội hỗ trợ sàn là câu hỏi cho chủ dự án: đặc tả UC-AI12 ghi "nhân viên chăm sóc khách hàng nhận ticket… tiếp tục trong cùng khung chat… đóng ticket khi giải quyết xong", còn code hiện tại chuyển sang chat của cửa hàng. | S–M | Thêm consumer, phải idempotent theo `event_id` (`assistant_processed_events` đã có). | Người bán trả lời trong hội thoại của phiếu thì phiếu đổi trạng thái trong ≤ 5 giây, gửi lại cùng event thì không đổi lần hai. |
| L7 | Mock và báo cáo không gọi model vẫn ghi chi phí vào ngân sách chung 500.000₫/ngày. Máy chấm chạy mock có thể chạm `BUDGET_EXCEEDED`. | `cmd/server/main.go:356-397` khởi tạo mock với giá 0 (`NewMockProvider(0, 0)`, test đã dùng sẵn kiểu này); `SellerReport` không gọi model thì không ghi chi phí. Không đổi biến `LLM_*_COST_VND_PER_1K`, vì chế độ thật cũng dùng chung các biến này. | S | Thấp: các test ngân sách (`uc_ai14_guardrail_budget_test.go`, `review_r4_f14_quota_budget_test.go`) tự ghi chi phí bằng `RecordCostVND`, không dựa vào giá của mock. | Chạy 300 lượt chat mock thì ngân sách ngày vẫn 0₫; test ngân sách vẫn xanh. |
| L8 | Câu gợi ý "Kiểm tra đơn gần nhất" ra danh sách 14 đơn. | `get_order_status` nhận `latest=true` (hoặc câu gợi ý đổi thành "Đơn hàng của tôi") để trả đơn mới nhất. | S | Thấp | Bấm câu gợi ý thì ra 1 đơn kèm trạng thái. |
| L9 | Tóm tắt phiếu do model viết lộ markdown `**…**` trong bảng quản trị. | Bỏ markdown khi lưu tóm tắt (trong `assistant`). | S | Thấp | Tóm tắt mới không còn `*`, `#`. |
| L11 | Mock (mặc định ở máy người chấm) hiểu sai "nói chuyện với nhân viên", "đơn hàng gần nhất", lộ "[tồn: N]" và đòi "mã SKU". | Bổ sung từ khoá cho mock; phần định dạng kết quả của mock theo đúng quy tắc 8 (không mã, không số tồn). | S | Chỉ ảnh hưởng chế độ mock và eval mock. | `make eval-assistant` (mock) giữ 100% đạt; 5 câu ở `hien-trang.md` ra đúng ý. |

L10 (bản nháp mô tả cũ vẫn áp dụng được sau lỗi 400) nằm trong `ProductFormView.tsx` của phiên 3, xem mục 6.

## 2. Có nên làm trang "Trợ lý AI" riêng không

**Có.** Shopify gom AI chat vào một chỗ (`Sales channels > Inbox`: persona, chế độ trực, giờ, câu trả lời đầu, luyện, lịch sử). Gorgias, Intercom và Tidio đều có một mục AI Agent với các bước Kiến thức → Hành vi → Chuyển người → Chạy thử → Bật. Cả báo cáo Haravan lẫn Shopify đều ghi rằng rải cài đặt ra 4–6 menu là điều không nên học.

Hiện tại cài đặt AI của NexusMart nằm ở 3 chỗ: hồ sơ cửa hàng, trình sửa website, và trang `/seller/ai-reports` riêng. Đề xuất:
- một mục menu **"Trợ lý AI"** (`/seller/assistant`), có 3 tab: **Cài đặt**, **Hội thoại**, **Báo cáo AI** (nếu chủ dự án giao `/seller/ai-reports` cho phiên 2, xem Câu hỏi);
- khối "Gợi ý trả lời AI" ở hồ sơ cửa hàng thay bằng một dòng dẫn sang trang mới.

## 3. Bảng khoảng cách: người bán chỉnh được gì

Cột "Shopee/khác" là `inferred` nếu không ghi khác.

| Hạng mục | Shopify (observed) | Shopee / nền tảng khác | NexusMart hiện tại | Đề xuất | Công sức | Rủi ro hồi quy | Tiêu chí nghiệm thu | Ưu tiên |
|---|---|---|---|---|---|---|---|---|
| **Bật/tắt trên website** | 3 chế độ: tất cả / chỉ khi nhân viên vắng / không bao giờ | Shopee: công tắc + lịch 24/7, ban đêm, cuối tuần. Tidio: luôn bật / chỉ khi offline. | Công tắc `layout.slots.assistant` trong trình sửa website, phải xuất bản site mới có hiệu lực | Công tắc "Hiện trợ lý trên website" ngay đầu trang, có hiệu lực ngay (lưu ở `assistant`; `SiteSupportDock` ẩn lựa chọn "Trợ lý AI" khi tắt). Chế độ "chỉ ngoài giờ làm việc" để P2. Riêng Sidekick của Shopify khuyên bắt đầu ở chế độ này rồi mới mở rộng, nên chủ dự án có thể nâng lên P1. | S | Hai công tắc (site và trợ lý) có thể lệch nhau, nên nhờ phiên 1 đổi công tắc trong trình sửa thành đường dẫn (D3) | Bật/tắt ≤ 2 click từ menu; website đổi ngay sau khi tải lại | P1 |
| **Tên, lời chào** | Persona do hệ thống soạn, người bán sửa. Lời chào ở theme editor; để trống thì tự sinh theo tên cửa hàng. | Tidio: tên ≤ 20 ký tự, mặc định "Lyro". Gorgias: lời chào ≤ 600. Shopee: tin tự động ≤ 600. | Cố định "Trợ lý AI" và "Hỏi nhanh tại {tên}" | Tên trợ lý ≤ 30 ký tự (mặc định "Trợ lý AI"); nhãn "AI" trên widget **luôn hiện**, người bán không gỡ được (giống Shopify). Lời chào ≤ 300 ký tự. Cả hai qua guardrail, lọc từ cấm, chặn tên giả danh ("NexusMart", "quản trị", "nhân viên"). | S | Chữ trên widget đổi; e2e-web so chữ thì sửa | Đổi lời chào và xem lại trên website ≤ 4 click; tên chứa "NexusMart" bị từ chối kèm lý do | P1 |
| **Giọng điệu** | Persona viết tự do (giọng, phong cách phục vụ), không ghi đè được cài đặt và an toàn | Intercom: 5 mức + độ dài 3 mức. Gorgias, Tidio: vài mức có sẵn + tuỳ chỉnh. Haravan: xưng hô theo vùng miền. | Cố định trang trọng (quy tắc 1 của prompt cấm "nhé, nha, ạ") | **Hỏi chủ dự án.** Đề xuất 2 mức có sẵn: "Trang trọng" (mặc định, như hiện nay) và "Thân thiện" (cho dùng "ạ", "nhé" theo hướng dẫn giọng văn của phiên 5). Không cho viết persona tự do ở vòng này. | S | Đổi quy tắc 1 của prompt, nên chạy lại toàn bộ eval | Eval 100 ca vẫn đạt với cả 2 mức | P1 (chờ duyệt) |
| **Kiến thức của cửa hàng** | Dữ kiện nằm ở sản phẩm, `Settings > Policies`, trang công khai, Knowledge Base FAQ; persona không phải nguồn dữ kiện | Shopee: Hỏi-Đáp 3 nhóm, câu hỏi 80 / trả lời 500 ký tự. Tidio: Q&A tay + quét web. Gorgias: Guidance ≤ 100 mục. Sapo: 6 tình huống mặc định + FAQ. | Chỉ tài liệu chung của sàn (L1) | (1) Tự dùng khối chính sách đã xuất bản trên website (L1). (2) "Câu hỏi thường gặp cho trợ lý": tối đa 30 mục, câu hỏi ≤ 150, trả lời ≤ 1.000 ký tự, nhóm Giao hàng / Đổi trả / Bảng size / Khác, bật/tắt từng mục. Lưu ở `assistant_db` (migration `000006`). Kiểm guardrail và từ cấm **khi lưu** (từ chối kèm lý do) và khi đọc. Đưa vào model trong thẻ `<untrusted_shop_knowledge>`, sau điểm cache. Quy định sàn thắng khi trái nhau. | M | Prompt dài hơn, chi phí token tăng, cache phần tĩnh vẫn giữ. Rủi ro chèn lệnh, nên thêm ca eval. | Thêm 1 câu hỏi ≤ 4 click; trợ lý trả lời theo câu đó ngay lần hỏi kế tiếp; câu có chèn lệnh bị từ chối khi lưu | P1 |
| **Câu hỏi gợi ý trên widget** | Nút gợi ý trên trang chủ ≤ 50 ký tự (chưa kiểm chéo) | Tidio: tối đa 5 câu. Shopee: nút Hỏi-Đáp theo chủ đề. | 3 câu cố định theo loại trang (`pageContext.ts`) | Người bán đặt tối đa 4 câu (≤ 50 ký tự) cho trang chủ. Trang sản phẩm, giỏ hàng, đơn hàng giữ câu theo ngữ cảnh như hiện nay. | S | Thấp | Câu đã lưu hiện trên trang chủ website sau khi tải lại | P1 |
| **Khi nào chuyển sang người bán** | Khách yêu cầu hoặc AI không trả lời được thì chuyển, kèm ngữ cảnh AI. Ngoài giờ thì đưa email. Giờ trực theo từng ngày. | Gorgias: chủ đề chuyển ≤ 10 × 100 ký tự, các tín hiệu bắt buộc không tắt được. Intercom: chuyển khi khách đòi, bức xúc, hoặc lặp 3 lượt. Sapo: tình huống nhạy cảm gán "Nhân viên". | Chỉ khi khách đòi hoặc model tự quyết. Giờ là env chung (L2). | (1) Luôn chuyển khi khách yêu cầu (không tắt được). (2) Chủ đề luôn chuyển: chọn sẵn (đổi trả/hoàn tiền, khiếu nại, đặt số lượng lớn, giao gấp) và tối đa 5 chủ đề tự đặt ≤ 60 ký tự. (3) Giờ làm việc lấy từ `chat` (L2); trang Trợ lý AI cho sửa giờ qua `/api/seller/chat/auto-reply` sẵn có. (4) Câu báo ngoài giờ lấy tin ngoài giờ của cửa hàng. | M | Chủ đề do người bán đặt là chữ không tin cậy, có rủi ro chèn lệnh | Hỏi đúng chủ đề đã đặt thì trợ lý mời chuyển người trong cùng câu trả lời; ngoài giờ thì báo đúng giờ cửa hàng | P1 |
| **Khu chạy thử** | Practice scenarios + chấm câu trả lời thật; đề xuất persona mới không tự áp dụng | Gorgias: Playground không tính tiền, không vào báo cáo. Intercom: Preview chạy trên bản nháp. Tidio: Playground. Sapo: "Xem trước AI phản hồi". | Phải mở website như khách (≥ 3 click, tab mới) | Khung "Hỏi thử" ngay trên trang Cài đặt, dùng cấu hình **đã lưu**. Người bán để công tắc website ở "Tắt" trong lúc thử, nên không cần cơ chế bản nháp. Hội thoại thử gắn cờ `preview`, không vào thống kê, không tạo phiếu thật (chuyển người chỉ mô phỏng). Chỉ chủ cửa hàng (claims `shop_id`) gọi được. | S | Rủi ro chuyển người thật nếu cờ `preview` lọt, nên cần test | Hỏi thử 1 click từ trang Cài đặt; không có phiếu `#HT` thật được tạo | P1 |
| **Xem lại hội thoại** | Lịch sử ở Inbox; chấm 👍/👎 | Shopee: "Lịch sử AI". Gorgias: "To review" Good/Okay/Bad. Tidio: biến câu AI bí thành Q&A. | Không có (người bán chỉ thấy tin đã chuyển sang chat) | Tab "Hội thoại": 30 ngày gần nhất, lọc "Đã chuyển người bán", "Khách chê 👎", "Bị chặn". Tên khách che thành "Khách #abc"; email và SĐT đã được che sẵn khi lưu. Nút "Thêm thành câu hỏi thường gặp" từ một câu khách hỏi (P2). | M | Quyền riêng tư: chỉ chủ cửa hàng xem hội thoại của cửa hàng mình (kiểm `shop_id` theo đối tượng) | Mở 1 hội thoại ≤ 2 click; người bán cửa hàng khác nhận 403 | P1 (xem), P2 (thêm thành FAQ) |
| **Chỉ số** | Assisted sessions/orders, thời gian phản hồi, tỉ lệ hài lòng | Intercom: resolution / involvement rate. Gorgias: handover rate theo chủ đề. Shopee: lượt hỏi, đánh giá tốt. | Chỉ tỉ lệ chọn dùng gợi ý trả lời (30 ngày) | 4 số trên đầu tab: số hội thoại, tỉ lệ chuyển người bán, tỉ lệ 👍, số câu bị chặn. "Đơn có tương tác AI" để P2 (cần gắn hội thoại với đơn). | S | Thấp | Số liệu khớp `assistant_usage_logs` / `assistant_feedback` của cửa hàng | P1 |
| **Gợi ý trả lời, viết mô tả** | Gợi ý trả lời bật sẵn, không tự gửi. Shopify Magic có 6 giọng. | Shopee: chỉ tự gửi. Sapo: có cả chế độ gợi ý. | Có công tắc gợi ý + tỉ lệ chọn dùng; mô tả có 3 văn phong | Chuyển công tắc gợi ý sang trang Trợ lý AI; gợi ý trả lời dùng **cùng** kiến thức và giọng điệu với trợ lý (nhờ L1 + kiến thức chung) | S | Thấp | Đổi câu hỏi thường gặp thì cả trợ lý lẫn gợi ý trả lời đều dùng | P1 |

## 4. Quản trị sàn cần thêm gì

| Hạng mục | Tham chiếu | Đề xuất | Công sức | Rủi ro hồi quy | Nghiệm thu | Ưu tiên |
|---|---|---|---|---|---|---|
| Thấy tài liệu thật trợ lý dùng | — | L5 | S | Thấp | Như L5 | P0 |
| Giới hạn | Shopify: 100/1.000 tin mỗi hội thoại, 50 hội thoại/ngày/khách, rate limit | Thêm **hạn mức chi phí theo cửa hàng** (mặc định 50.000₫/ngày, quản trị sửa được) bên cạnh hạn mức chung. Hiện một cửa hàng bị spam có thể làm cạn 500.000₫/ngày của cả sàn. Thêm trần 50 tin mỗi hội thoại cho khách chưa đăng nhập. | M | Câu báo hết hạn mức phải nói rõ là của cửa hàng | Cửa hàng chạm hạn mức thì chỉ cửa hàng đó nhận câu "tạm ngưng"; cửa hàng khác vẫn chạy | P1 |
| Giám sát theo cửa hàng | Intercom/Gorgias: chấm và rà hội thoại | Bảng theo cửa hàng: lượt, chi phí, tỉ lệ 👎, số lần bị chặn, số mục kiến thức bị guardrail gắn cờ. Nút **tắt kiến thức riêng** của một cửa hàng (khi vi phạm). | M | Thấp | Tắt kiến thức của 1 cửa hàng thì trợ lý cửa hàng đó chỉ còn dùng tài liệu sàn | P1 |
| Phiên bản prompt | Intercom: release, lịch sử thay đổi | Tab chất lượng hiện **phiên bản đang chạy** (prompt, model, effort, model dự phòng) cạnh điểm eval mới nhất. Không làm đổi phiên bản lúc chạy hay A/B (xem mục 5). | S | Thấp | Thấy `prompt_v5` / `claude-sonnet-5-5` / effort `low` | P2 |
| Hàng đợi phiếu | Gorgias, Intercom: phiếu có người phụ trách và SLA | Người bán bấm "Đã xong" trong chat thì phiếu đóng. Quản trị mặc định lọc "Quá hạn 24 giờ chưa ai trả lời". Tuỳ câu trả lời của chủ dự án về UC-AI12 (mục Câu hỏi). | S | Thấp | Tab "Quá hạn" chỉ còn phiếu chưa ai trả lời | P1 |

## 5. Những gì không làm, và lý do

- **Persona viết tự do, luyện persona bằng practice scenarios (Shopify), Guidance 100 mục × 2.500–30.000 ký tự (Intercom/Gorgias)**: quá nặng cho người bán nhỏ, và là bề mặt chèn lệnh lớn. Vòng này chỉ có mức giọng điệu chọn sẵn và FAQ có giới hạn.
- **Release, A/B, hẹn giờ phát hành cấu hình (Intercom)**: lưu lượng nhỏ, không đủ mẫu. Dùng "lưu là áp dụng" và khung hỏi thử.
- **Quét website/URL ngoài, tải PDF/DOCX (Intercom, Gorgias, Tidio, Haravan)**: dữ liệu cửa hàng đã nằm trong NexusMart; nguồn ngoài mở thêm đường chèn lệnh gián tiếp. Ngoài phạm vi đặc tả.
- **AI tự huỷ đơn, đổi địa chỉ, hoàn tiền (Gorgias Actions)**: trái ràng buộc "tool chạy bằng JWT người dùng, không tự thanh toán/hoàn tiền".
- **Tính phí theo lượt hoặc theo điểm (Sapo, Haravan, Tidio)**: chỉ đặt hạn mức chống lạm dụng.
- **Chế tài tỉ lệ phản hồi kiểu Shopee, kênh MXH (Sapo, Haravan)**: không hợp website cửa hàng độc lập.
- **Sidekick / trợ lý quản trị đa bước**: ngoài phạm vi.
- **Quy tắc đổi trả có cấu trúc theo cửa hàng (Shopify "Quy tắc trả lại và hủy")**: để sau. Vòng này thời hạn đổi trả theo quy định chung của sàn (7 ngày), trợ lý nêu quy định sàn khi văn bản của cửa hàng nói khác.

## 6. Đề xuất cho phần dùng chung (file phiên khác sở hữu)

| # | Phiên | File | Đề xuất | Vì sao |
|---|---|---|---|---|
| D1 | 6 | `services/chat` (tạo hội thoại, cấu hình trả lời tự động) | Phản hồi tạo hội thoại trả thêm `within_work_hours` và chuỗi giờ làm việc; hoặc thêm RPC nội bộ đọc giờ làm việc của cửa hàng, khai báo trong `internalRPCs` cho `assistant`. Xác nhận payload `chat.message_created` có `sender_role` và `conversation_id`. | L2, L6 |
| D2 | 6 | `tools/seed`, dọn dữ liệu e2e trên stack audit; `docs/DEMO.md` | Dọn sản phẩm "thử nghiệm", mã `WALK*`, danh mục "W2B SoftDel…", cửa hàng `NexusShop-seller1-*`, DLQ `dlq.order.*` và `dlq.user.phone_otp_requested`. Chốt máy người chấm chạy mock hay khoá thật. | Dữ liệu rác lọt vào trợ lý, báo cáo và form |
| D3 | 1 | `web/src/features/seller/site/SellerSiteEditorClient.tsx:1477` | Công tắc "Trợ lý AI tư vấn" chuyển thành trạng thái chỉ đọc + đường dẫn sang `/seller/assistant` | Tránh hai công tắc cho cùng một việc |
| D4 | 3 | `web/src/features/seller/ProductFormView.tsx` | Lỗi 400 khi tạo mô tả AI thì ẩn bản nháp cũ và hiện lý do (tên có nội dung bị chặn) | L10 |
| D5 | 3 | `SellerProfileClient.tsx` (khối trả lời tự động) | Tiêu đề "Trả lời tự động khi ngoại tuyến" sai với hành vi (gửi cho mọi hội thoại mới). Ô đặt giờ làm việc, tin ngoài giờ và từ khoá chưa có trên web; đề xuất đặt ô giờ làm việc ở trang Trợ lý AI (phiên 2 gọi BFF có sẵn) hoặc ở hồ sơ, chủ dự án chọn. | Giờ làm việc là nguồn chung cho lời chào, tin ngoài giờ và trợ lý |
| D6 | 6 | `web/src/features/admin/AdminSupportTicketsClient.tsx` | Mặc định lọc "Quá hạn"; hiện tóm tắt dạng văn bản thường | L6, L9 |
| D7 | 5 | `glossary.md` | Chốt các từ: "Trợ lý AI", "câu hỏi thường gặp", "chuyển cho người bán", "phiếu hỗ trợ", "giờ làm việc", tên 2 mức giọng điệu | Chữ trên trang mới |
| D8 | 3 | `web/src/app/(seller)/seller/ai-reports/**` | Giao trang này cho phiên 2 (nằm dưới tab "Báo cáo AI" của trang Trợ lý AI). Phần sửa `seller.go` của L4 thuộc phiên 2 dù chủ dự án chọn thế nào. | L4 cần sửa cả web và service |
| D9 | 6 | `services/order/internal/service/reports.go`, sổ cái `payment` | Đối chiếu "56 đơn hoàn tất trong 7 ngày" (báo cáo đơn, `orders.status = COMPLETED`) với "10 đơn hoàn tất" trong phí ở `/seller/finance` | Nếu hai bên đếm khác trạng thái thì là lệch order↔payment |

## 7. Thứ tự sửa nếu được duyệt (bước 5)

1. **Lỗi**: L1, L2 (phần trợ lý), L3, L5, L6 (phần P0), L7, L8, L9, L11 (S, một swarm backend `services/assistant`), rồi L4 (M).
2. **API** (`proto/nexusmart/assistant/v1`):
   - **Giữ nguyên `Get/UpdateShopSettings`**: `SellerProfileClient` hiện chỉ gửi `{suggest_reply_enabled}`. Nếu nhét trường mới vào RPC này và ghi đè toàn bộ, bật/tắt gợi ý từ hồ sơ sẽ xoá tên, lời chào, câu gợi ý và kiến thức.
   - **RPC mới cho người bán**, shop lấy từ claims: `GetAssistantProfile` / `UpdateAssistantProfile` gồm `enabled`, `display_name`, `greeting`, `tone`, `starter_prompts`, `handoff_topics`, `knowledge[]` (ghi đè cả danh sách, ≤ 30 mục). Thêm `ListAssistantConversations`, `GetAssistantConversation`, `GetAssistantStats`.
   - **RPC công khai cho widget**: `GetPublicAssistantProfile(shop_id)`, thêm vào nhóm RPC công khai trong `pkg/common/auth/auth.go`, route gateway công khai có rate limit. Chỉ trả `enabled`, `display_name`, `greeting`, `starter_prompts`; **không bao giờ** trả kiến thức hay chủ đề chuyển người.
   - **Quản trị**: `AdminListShopAssistantUsage`, `AdminSetShopAssistantLimit`.
   - Rồi `make proto`, cập nhật `docs/contracts.md`, migration `000006_assistant_shop_profile.sql` (forward-only, `schema_migrations`).
   - **Giữ hành vi cũ**: cột `enabled` mặc định `true`. Cửa hàng đã tắt `layout.slots.assistant` vẫn ẩn. Trước khi D3 xong, quy tắc hiện widget là "site bật slot **và** trợ lý bật".
3. **Swarm song song**:
   - (a) `services/assistant` + `proto/assistant` + `evals/assistant`;
   - (b) `web/src/app/(seller)/seller/assistant/**` + BFF `api/seller/assistant/**` + mục menu + khối dẫn trong hồ sơ;
   - (c) `features/assistant` + `SiteSupportDock` + admin (`AdminPoliciesClient`, `AdminAssistantQualityPanel`, `api/admin/assistant/**`).
   - Hợp đồng proto/REST chốt trong brief trước khi chạy.
4. **Eval**: thêm ≥ 10 ca:
   - FAQ chèn lệnh, FAQ ghi giá 0₫, FAQ hứa đổi trả 60 ngày trái quy định sàn;
   - tên giả danh, lời chào chèn lệnh, chủ đề chuyển người chèn lệnh;
   - khách chưa đăng nhập hỏi chính sách cửa hàng;
   - chuyển người ngoài giờ cửa hàng;
   - câu hỏi báo cáo về cửa hàng khác.
   - `make eval-assistant` (mock) giữ 100% + 36 ca injection. Chạy thật trên model prod chỉ khi chủ dự án duyệt ngân sách.

Số click trước/sau cho 6 việc của người bán:

| Việc | Trước | Sau (mục tiêu) |
|---|---|---|
| Bật/tắt trợ lý trên website | ~3 click + xuất bản site | 2 |
| Bật/tắt gợi ý trả lời | 3 | 2 |
| Thêm 1 câu hỏi thường gặp mà trợ lý dùng được | không làm được | ≤ 4 |
| Đổi lời chào / câu hỏi gợi ý | không làm được | ≤ 4 |
| Hỏi thử trợ lý | ≥ 3 click + mở website ở tab khác | 1 |
| Xem hội thoại khách với trợ lý | không làm được | 2 |

## 8. Câu hỏi cho chủ dự án

1. **Trang "Trợ lý AI" riêng** (`/seller/assistant`, 3 tab):
   - Có duyệt trang này không?
   - Có giao `/seller/ai-reports` cho phiên 2 không (D8)? Phần sửa `seller.go` của L4 phiên 2 làm trong mọi trường hợp.
2. **Giọng điệu.** Có cho 2 mức "Trang trọng" (mặc định) / "Thân thiện" không?
   - Mức "Thân thiện" phải nới quy tắc 1 của prompt (đang cấm "nhé, nha, ạ") và theo hướng dẫn giọng văn của phiên 5.
   - Nếu không duyệt thì bỏ hạng mục này.
3. **Phiếu chuyển người (UC-AI12)** thuộc ai?
   - Đặc tả ghi "nhân viên chăm sóc khách hàng" nhận ticket. Code hiện chuyển sang chat của cửa hàng.
   - Đề xuất: phiếu thuộc cửa hàng; quản trị chỉ xem phiếu quá 24 giờ chưa ai trả lời.
4. **Người bán xem hội thoại giữa khách và trợ lý** (tên khách che, email/SĐT đã che khi lưu): có cho không?
   - Đây là luồng dữ liệu mới.
   - Nếu cho thì widget cần một dòng báo khách rằng cửa hàng có thể xem lại hội thoại, như Shopify.
5. **Ô đặt giờ làm việc** đặt ở trang Trợ lý AI hay ở hồ sơ cửa hàng (D5)? Phần backend giờ làm việc ở `chat` giao phiên 6 (D1).
6. **Chế độ "chỉ trả lời ngoài giờ làm việc"**: giữ P2 hay nâng lên P1? Sidekick của Shopify khuyên bắt đầu bằng chế độ này.
7. **Hạn mức chi phí theo cửa hàng**: mặc định 50.000₫/ngày được không?
8. **Eval trên model thật** (Sonnet 5.5 prod) sau khi đổi prompt: có duyệt ngân sách không? Nếu không, chỉ chạy eval mock.
9. **Bằng chứng tận mắt Shopee/Shopify.** Chọn một trong hai:
   - (a) chủ dự án cấp một tài khoản Shopee đã mở shop;
   - (b) chấp nhận Shopee giữ mức `inferred`, Shopify dựa vào help center và Sidekick. Không cài hay mua gói Inbox.
10. **Hợp đồng UI** (`.agents/briefs/ui-unify/contract.md`): không cần nới.
