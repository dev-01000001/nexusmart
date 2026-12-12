# Rà soát câu chữ tàu 3 — Trợ lý AI (người bán và người mua)

- **Commit rà soát:** `1e394abd` (nhánh `feat/r2-cau-chu-t3` = `release/r2-t2`)
- **Chuẩn đối chiếu:** `.agents/briefs/thuat-ngu-chuan/glossary.md` và `docs/research/cau-chu/giong-van.md`
- **Số tệp đã quét:** 27 tệp (19 tệp Trợ lý AI người bán, 8 tệp Trợ lý AI người mua; bỏ qua tệp test, comment, log, định danh và danh sách từ khóa nhận diện đầu vào ở `assistantTypes.ts:321-362`)
- **Số chuỗi đã quét:** 546 chuỗi tiếng Việt hiển thị cho người dùng (363 chuỗi phía người bán, 183 chuỗi phía người mua) cùng 2 lệnh định dạng ngày giờ `formatShortTimeDateVi`
- **Tổng số điểm vi phạm:** 120 điểm (90 điểm phía người bán, 30 điểm phía người mua) và 13 mục **Cần quyết**

## 0. Quyết định của phiên 5 (đọc trước)

Bảng ở mục 1 và 2 do agy rà. Phiên 5 đã đối chiếu số dòng với code (đúng) và đối chiếu thuật ngữ với glossary, mục bổ sung 12/12 (đúng). Cách làm:

**Ưu tiên.**
- **P1, sửa ở tàu 3:** mọi dòng trong bảng 1 và 2, trừ các dòng P3 dưới đây.
- **P3, chỉ sửa khi đang mở file đó:** lỗi kiểm dữ liệu mà người dùng chỉ gặp khi request bị sửa tay hoặc dữ liệu hỏng. Ở các dòng này chỉ bắt buộc bỏ chữ kỹ thuật ("chuỗi ký tự", "số nguyên", "giá trị đúng hoặc sai", "Vai trò tin nhắn", `Asia/Ho_Chi_Minh`) và đổi "cuộc trò chuyện" thành "hội thoại". Câu "Vui lòng…" thêm vào là tùy chọn. Danh sách P3:
  - `assistantHelpers.ts`: 495, 521, 528, 536, 549, 573, 591, 616, 627, 640, 658, 683, 701, 712, 719, 741, 922, 930, 938, 971, 979, 988, 1038, 1066, 1078, 1186
  - `api/seller/assistant/conversations/[id]/route.ts:30`
  - `suggest-reply/feedback/route.ts:31-33`
  - `tickets/[id]/route.ts:44`
  - `buyerChatRequest.ts`: 66, 78, 86
  - `assistantTypes.ts`: 1336, 1340, 1343, 1391, 1398, 1407, 1414, 1428, 1464
  - `api/assistant/chat/route.ts:103-104`
  - `api/assistant/profile/route.ts`: 22, 44
- Hộp xác nhận ở `SellerAssistantClient.tsx:210-217`: tiêu đề "Rời khỏi mục Cài đặt?", nút chính "Rời khỏi", nút phụ "Hủy".

**Chốt 13 mục "Cần quyết" (mục 3):**
1. Nút chuyển cho nhân viên: dùng **"Chuyển cho nhân viên"** (4 chữ) cho cả nút trong câu trả lời (`buyerChatRequest.ts:356, 363, 369`) và nút trên thanh tiêu đề (`SiteAssistantWidget.tsx:1080`, hiện là "Gặp nhân viên"). Câu mô tả vẫn viết đủ "chuyển cho nhân viên cửa hàng".
2. Bỏ emoji khỏi chuỗi. Giữ chữ "Hữu ích" / "Chưa hài lòng", icon `ThumbsUp`/`ThumbsDown` có `aria-hidden`, giống `SiteAssistantWidget.tsx`.
3. Đổi "hộp thư" thành **"mục Tin nhắn"**.
4. Thống nhất **"Tỷ lệ"**.
5. Placeholder đổi thành "Ví dụ: Xuất hóa đơn giá trị gia tăng cho doanh nghiệp". "VAT" không có trong danh sách chữ tiếng Anh được giữ.
6. Chip lọc đổi thành **"Đã chuyển cho nhân viên"**.
7. "Khi khách hàng nhắn tin với Trợ lý AI trên website, hội thoại sẽ hiển thị tại đây."
8. "Bạn vừa gửi phiếu hỗ trợ. Vui lòng chờ ít phút trước khi gửi lại."
9. "Trợ lý AI đã đạt giới hạn sử dụng hôm nay. Bạn có thể nhắn tin trực tiếp cho nhân viên cửa hàng." Người mua không cần biết chữ "ngân sách".
10. aria-label đổi "trợ lý mua sắm" thành **"Trợ lý AI"**, ví dụ "Mở Trợ lý AI của ${brandName}".
11. "Chưa tải được giờ làm việc từ mục Tin nhắn. Vẫn có thể lưu cài đặt trợ lý. Vui lòng tải lại trang để thử lại."
12. Bọc `formatInt(...)` cho các số giới hạn ký tự: "2.000", "1.000".
13. Giữ nguyên một câu. Đây là thẻ thống kê nhỏ, không phải trạng thái trống của cả trang.

**Câu lỗi rút tiền (phiên 3, `web/src/app/api/seller/payouts/insufficientBalance.ts`, commit 20e3b441, đã ở trong `release/r2-t2`):**

| Chỗ | Hiện tại | Vi phạm | Đề xuất |
|---|---|---|---|
| `INSUFFICIENT_BALANCE_FALLBACK_MESSAGE` (cũng là `messages.INSUFFICIENT_BALANCE` ở `payouts/route.ts`) | "Số dư khả dụng hiện không đủ cho số tiền rút bạn yêu cầu." | 1b ("bạn"); 4 (thiếu bước tiếp theo) | Dùng nguyên câu đang có ở `error-map.ts:552`: "Số dư khả dụng hiện không đủ cho số tiền rút. Vui lòng nhập số tiền nhỏ hơn hoặc bằng số dư khả dụng." |
| `resolveInsufficientBalancePayoutError` khi có `available_vnd` | "Số tiền rút tối đa hiện là ${formatVnd(x)}, đã trừ các khoản phí còn nợ (nếu có)." | 4 (không nói chuyện gì xảy ra, thiếu bước tiếp theo) | "Số dư khả dụng không đủ. Cửa hàng rút được tối đa ${formatVnd(x)} sau khi trừ các khoản phí còn nợ (nếu có). Vui lòng nhập số tiền không vượt quá mức này." |

Lưu ý: phiên 3 đã sửa `web/src/lib/server/errors.ts` (thêm `details`), file mà phiên 5 sở hữu phần câu chữ. Thay đổi đó không đụng câu chữ nên phiên 5 không phản đối.

> **Lưu ý về tiền tố `<field>: ` ở phía người bán:** `validateAssistantProfileInput`, `validateWorkHoursInput` (`assistantHelpers.ts`) và `BANNED_CONTENT` (`api/seller/assistant/work-hours/route.ts:69`) giữ tiền tố `<field>: ` để `parseProfileFieldError` tách trường và chỉ hiển thị phần nội dung tiếng Việt sau dấu hai chấm dưới ô nhập tương ứng. Các câu đề xuất dưới đây giữ nguyên giao thức tiền tố này.

---

## 1. Trợ lý AI người bán (áp dụng luật 1b)

*Phạm vi 19 tệp: `web/src/app/(seller)/seller/assistant/page.tsx`, `web/src/app/(seller)/seller/ai-reports/page.tsx`, `web/src/features/seller/assistant/*.ts(x)` (6 tệp), `web/src/app/api/seller/assistant/**/route.ts` (11 tệp). Các tệp không có vi phạm: `assistant/page.tsx`, `ai-reports/page.tsx`, `assistantReportHelpers.ts`, `api/seller/assistant/conversations/route.ts`, `api/seller/assistant/profile/route.ts`, `api/seller/assistant/settings/route.ts`, `api/seller/assistant/suggest-reply/stats/route.ts`.*

| file:line | Chuỗi hiện tại | Luật / mục glossary vi phạm | Chuỗi đề xuất thay thế |
|---|---|---|---|
| `web/src/features/seller/assistant/SellerAssistantClient.tsx:210` | `Thay đổi chưa được lưu` | Luật 6 (Hộp xác nhận: tiêu đề phải dạng "Động từ + đối tượng?") | `Rời khỏi mục Cài đặt?` |
| `web/src/features/seller/assistant/SellerAssistantClient.tsx:212-213` | `Bạn có chỉnh sửa chưa lưu ở tab Cài đặt Trợ lý AI. Nếu rời đi ngay bây giờ, các thay đổi này sẽ bị hủy.` | Luật 1b (`Bạn`); Glossary (chữ tiếng Anh `tab`); Luật 6 (nêu rõ không hoàn tác được) | `Mục Cài đặt Trợ lý AI có thay đổi chưa lưu. Nếu rời đi lúc này, toàn bộ thay đổi sẽ bị mất và không thể hoàn tác.` |
| `web/src/features/seller/assistant/SellerAssistantClient.tsx:217` | `Ở lại trang` | Luật 6 (Hộp xác nhận: nút phụ là "Hủy") | `Hủy` |
| `web/src/features/seller/assistant/AssistantSettingsTab.tsx:168` | `Chưa thể tải thống kê 30 ngày lúc này.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Không thể tải thống kê 30 ngày lúc này. Vui lòng chọn Tải lại hoặc thử lại sau.` |
| `web/src/features/seller/assistant/AssistantSettingsTab.tsx:595-596` | `Khách thấy trợ lý trong nút Hỗ trợ trên website. Nếu bạn đã tắt khối Trợ lý AI trong Thiết kế website thì trợ lý vẫn ẩn.` | Luật 1b (`bạn`, `Khách` → `Khách hàng`) | `Khách hàng thấy trợ lý trong nút Hỗ trợ trên website. Nếu cửa hàng đã tắt khối Trợ lý AI trong Thiết kế website thì trợ lý vẫn ẩn.` |
| `web/src/features/seller/assistant/AssistantSettingsTab.tsx:617` | `Cách trợ lý chào khách` | Luật 1b (`khách` → `khách hàng`) | `Cách trợ lý chào khách hàng` |
| `web/src/features/seller/assistant/AssistantSettingsTab.tsx:670` | `Ví dụ: Chào bạn, mình hỗ trợ tìm sản phẩm, xem bảng size và kiểm tra đơn hàng tại cửa hàng.` | Glossary (`size` → `kích cỡ`); Luật 1a & 2a (`mình` trong ví dụ lời chào gửi người mua) | `Ví dụ: Chào bạn. Cửa hàng hỗ trợ tìm sản phẩm, xem bảng kích cỡ và kiểm tra đơn hàng.` |
| `web/src/features/seller/assistant/AssistantSettingsTab.tsx:741-742` | `Tối đa {ASSISTANT_PROFILE_LIMITS.starterPromptsMaxCount} câu hiển thị trên trang chủ website để khách chọn nhanh.` | Luật 1b (`khách` → `khách hàng`) | `Tối đa {ASSISTANT_PROFILE_LIMITS.starterPromptsMaxCount} câu hiển thị trên trang chủ website để khách hàng chọn nhanh.` |
| `web/src/features/seller/assistant/AssistantSettingsTab.tsx:786` | `` `Ví dụ: Câu gợi ý ${idx + 1} (ví dụ: Bảng size áo thun)` `` | Glossary (`size` → `kích cỡ`); Luật 2a (lặp "Ví dụ") | `` `Câu hỏi gợi ý ${idx + 1} (ví dụ: Bảng kích cỡ áo thun)` `` |
| `web/src/features/seller/assistant/AssistantSettingsTab.tsx:835-836` | `Thông tin riêng của cửa hàng về giao hàng, đổi trả hoặc bảng size để trợ lý trả lời đúng khi khách hỏi.` | Glossary (`size` → `kích cỡ`); Luật 1b (`khách` → `khách hàng`) | `Thông tin riêng của cửa hàng về giao hàng, đổi trả hoặc bảng kích cỡ để trợ lý trả lời đúng khi khách hàng hỏi.` |
| `web/src/features/seller/assistant/AssistantSettingsTab.tsx:857` | `Quản trị sàn đã tạm tắt nội dung riêng của trợ lý ở cửa hàng này.` | Glossary (`sàn` → `nền tảng`; chế tài quản trị dùng `tạm khóa`) | `Quản trị nền tảng đã tạm khóa nội dung riêng của trợ lý ở cửa hàng này.` |
| `web/src/features/seller/assistant/AssistantSettingsTab.tsx:970` | `Ví dụ: Cửa hàng có hỗ trợ đổi size tận nhà không?` | Glossary (`size` → `kích cỡ`) | `Ví dụ: Cửa hàng có hỗ trợ đổi kích cỡ tận nhà không?` |
| `web/src/features/seller/assistant/AssistantSettingsTab.tsx:1041` | `Khách yêu cầu gặp nhân viên thì luôn được chuyển.` | Luật 1b (`Khách` → `Khách hàng`); Glossary (`chuyển cho nhân viên cửa hàng`) | `Khách hàng yêu cầu gặp nhân viên cửa hàng sẽ luôn được chuyển.` |
| `web/src/features/seller/assistant/AssistantSettingsTab.tsx:1122` | `` `Chủ đề chuyển nhân viên số ${idx + 1}` `` | Glossary (`chuyển cho nhân viên cửa hàng`) | `` `Chủ đề chuyển cho nhân viên cửa hàng số ${idx + 1}` `` |
| `web/src/features/seller/assistant/AssistantSettingsTab.tsx:1131` | `` `Xóa chủ đề chuyển nhân viên số ${idx + 1}` `` | Glossary (`chuyển cho nhân viên cửa hàng`) | `` `Xóa chủ đề chuyển cho nhân viên cửa hàng số ${idx + 1}` `` |
| `web/src/features/seller/assistant/AssistantSettingsTab.tsx:1166-1167` | `Dùng chung với cấu hình Tin nhắn của cửa hàng (múi giờ Việt Nam, {WORK_HOURS_TIMEZONE}).` | Glossary (lộ chuỗi kỹ thuật tiếng Anh `Asia/Ho_Chi_Minh`) | `Dùng chung với cài đặt Tin nhắn của cửa hàng (giờ Việt Nam).` *(bỏ hằng `{WORK_HOURS_TIMEZONE}` vì hiển thị `Asia/Ho_Chi_Minh`)* |
| `web/src/features/seller/assistant/AssistantSettingsTab.tsx:1283` | `Tự động gửi thông báo khi khách nhắn tin ngoài khung giờ làm việc.` | Luật 1b (`khách` → `khách hàng`) | `Tự động gửi thông báo khi khách hàng nhắn tin ngoài khung giờ làm việc.` |
| `web/src/features/seller/assistant/AssistantSettingsTab.tsx:1347` | `Gợi ý trả lời khi bạn nhắn tin với khách` | Luật 1b (`bạn`, `khách` → `khách hàng`) | `Gợi ý trả lời khi nhắn tin với khách hàng` |
| `web/src/features/seller/assistant/AssistantSettingsTab.tsx:1386` | `Thay đổi có hiệu lực ngay, không cần bấm Lưu thay đổi.` | Glossary §3 (`bấm` → `chọn`) | `Thay đổi có hiệu lực ngay, không cần chọn Lưu thay đổi.` |
| `web/src/features/seller/assistant/AssistantSettingsTab.tsx:1393` | `Bật hoặc tắt gợi ý trả lời AI khi nhắn tin với khách` | Luật 1b (`khách` → `khách hàng`) | `Bật hoặc tắt gợi ý trả lời AI khi nhắn tin với khách hàng` |
| `web/src/features/seller/assistant/AssistantSettingsTab.tsx:1521` | `Bạn có thay đổi chưa lưu` | Luật 1b (`Bạn`) | `Có thay đổi chưa lưu` |
| `web/src/features/seller/assistant/AssistantConversationsTab.tsx:51` | `Khách chưa hài lòng` | Luật 1b (`Khách` → `Khách hàng`) | `Khách hàng chưa hài lòng` |
| `web/src/features/seller/assistant/AssistantConversationsTab.tsx:147` | `Không tìm thấy nội dung hội thoại này.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Không tìm thấy nội dung hội thoại này. Vui lòng tải lại danh sách hoặc chọn hội thoại khác.` |
| `web/src/features/seller/assistant/AssistantConversationsTab.tsx:210` | `Đã đánh dấu phiếu hỗ trợ hoàn tất.` | Glossary (`Hoàn tất` chỉ dùng cho trạng thái đơn; trạng thái phiếu là `Đã xong`) | `Đã chuyển phiếu hỗ trợ sang trạng thái Đã xong.` |
| `web/src/features/seller/assistant/AssistantConversationsTab.tsx:309` | `Tỉ lệ khách hài lòng (👍)` | Luật 1b (`khách` → `khách hàng`); Luật 2a (emoji trong nhãn) | `Tỉ lệ khách hàng hài lòng` |
| `web/src/features/seller/assistant/AssistantConversationsTab.tsx:410` | `formatShortTimeDateVi(item.last_message_at)` *(hiển thị `14:35 12/12`)* | Luật 8b (Ngày giờ phải viết `14:35, 12/12/2026`) | `formatDateTimeVi(item.last_message_at)` *(hiển thị `14:35, 12/12/2026`)* |
| `web/src/features/seller/assistant/AssistantConversationsTab.tsx:421` | `{formatInt(item.message_count)} tin` | Luật 8c (cắt ngắn trên nhãn); Glossary (`Tin nhắn`) | `{formatInt(item.message_count)} tin nhắn` |
| `web/src/features/seller/assistant/AssistantConversationsTab.tsx:631` | `Đang xử lý` *(nhãn nút hành động)* | Luật 3 (Nút phải là động từ + đối tượng) | `Bắt đầu xử lý` |
| `web/src/features/seller/assistant/AssistantConversationsTab.tsx:641` | `Đã xong` *(nhãn nút hành động)* | Luật 3 (Nút phải là động từ + đối tượng) | `Đánh dấu đã xong` |
| `web/src/features/seller/assistant/AssistantConversationsTab.tsx:667` | `Nội dung cuộc trò chuyện` | Glossary (`hội thoại` cho chuỗi trao đổi) | `Nội dung hội thoại` |
| `web/src/features/seller/assistant/AssistantConversationsTab.tsx:681` | `formatShortTimeDateVi(msg.created_at)` *(hiển thị `14:35 12/12`)* | Luật 8b (Ngày giờ phải viết `14:35, 12/12/2026`) | `formatDateTimeVi(msg.created_at)` *(hiển thị `14:35, 12/12/2026`)* |
| `web/src/features/seller/assistant/AssistantReportsPanel.tsx:143` | `Bạn đã dùng hết lượt phân tích báo cáo AI trong ngày. Vui lòng thử lại sau.` | Luật 1b (`Bạn`) | `Cửa hàng đã dùng hết lượt phân tích báo cáo AI trong ngày. Vui lòng thử lại sau.` |
| `web/src/features/seller/assistant/AssistantReportsPanel.tsx:167` | `Hoàn tất kích hoạt cửa hàng để sử dụng báo cáo phân tích AI.` | Glossary (`hoàn thành` cho bước/nhiệm vụ; `Báo cáo AI`) | `Hoàn thành kích hoạt cửa hàng để sử dụng Báo cáo AI.` |
| `web/src/features/seller/assistant/AssistantReportsPanel.tsx:239` | `Ví dụ: Sản phẩm nào có tỷ lệ hoàn hủy cao nhất trong 30 ngày qua?` | Glossary (cách nói ghép khẩu ngữ `hoàn hủy`); Luật 2a | `Ví dụ: Sản phẩm nào có tỷ lệ trả hàng và hủy đơn cao nhất trong 30 ngày qua?` |
| `web/src/features/seller/assistant/AssistantReportsPanel.tsx:385` | `Hiện không có phân loại sản phẩm nào sắp hết hàng.` | Glossary (`Biến thể` ở Kênh Người Bán, không dùng `phân loại`) | `Hiện không có biến thể sản phẩm nào sắp hết hàng.` |
| `web/src/features/seller/assistant/AssistantReportsPanel.tsx:393` | `Phân loại` | Glossary (`Biến thể` ở Kênh Người Bán, không dùng `Phân loại`) | `Biến thể` |
| `web/src/features/seller/assistant/AssistantReportsPanel.tsx:684` | `Chọn câu hỏi gợi ý hoặc nhập câu hỏi riêng` *(tiêu đề trạng thái trống)* | Luật 5 (Trạng thái trống: tiêu đề phải dạng "Chưa có …") | `Chưa có báo cáo nào` |
| `web/src/features/seller/assistant/AssistantReportsPanel.tsx:685` | `Phân tích trực tiếp trên dữ liệu đơn hàng, doanh thu và tồn kho cửa hàng.` *(mô tả trạng thái trống)* | Luật 5 (Trạng thái trống: cần nêu cái gì sẽ hiện hoặc cách bắt đầu) | `Chọn một câu hỏi gợi ý hoặc nhập câu hỏi ở trên rồi chọn Phân tích để xem báo cáo trên dữ liệu cửa hàng.` |
| `web/src/features/seller/assistant/assistantHelpers.ts:160` | `Bảng size` | Glossary (`size` → `kích cỡ`) | `Bảng kích cỡ` |
| `web/src/features/seller/assistant/assistantHelpers.ts:168` | `Đổi trả, hoàn tiền` | Glossary (`Trả hàng/Hoàn tiền`) | `Trả hàng/Hoàn tiền` |
| `web/src/features/seller/assistant/assistantHelpers.ts:182` | `Cửa hàng còn sẵn size M màu đen. Vui lòng chọn sản phẩm để xem chi tiết.` | Glossary (`size` → `kích cỡ`) | `Cửa hàng còn sẵn kích cỡ M màu đen. Vui lòng chọn sản phẩm để xem chi tiết.` |
| `web/src/features/seller/assistant/assistantHelpers.ts:187` | `Sản phẩm này hiện còn sẵn size M màu đen, bạn xem thử nhé.` | Glossary (`size` → `kích cỡ`) *(giữ `nhé` theo ngoại lệ mức giọng AI "Thân thiện")* | `Sản phẩm này hiện còn sẵn kích cỡ M màu đen, bạn xem thử nhé.` |
| `web/src/features/seller/assistant/assistantHelpers.ts:486` | `` `Chủ đề chuyển nhân viên tối đa ${ASSISTANT_PROFILE_LIMITS.handoffCustomTopicMaxRunes} ký tự.` `` | Glossary (`chuyển cho nhân viên cửa hàng`) | `` `Chủ đề chuyển cho nhân viên cửa hàng tối đa ${ASSISTANT_PROFILE_LIMITS.handoffCustomTopicMaxRunes} ký tự.` `` |
| `web/src/features/seller/assistant/assistantHelpers.ts:495` | `Nhóm câu hỏi không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Nhóm câu hỏi không hợp lệ. Vui lòng chọn một nhóm trong danh sách.` |
| `web/src/features/seller/assistant/assistantHelpers.ts:521` | `Dữ liệu hồ sơ Trợ lý AI không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Dữ liệu cài đặt Trợ lý AI không hợp lệ. Vui lòng kiểm tra và thử lại.` |
| `web/src/features/seller/assistant/assistantHelpers.ts:528` | `enabled: Trạng thái bật/tắt trợ lý phải là giá trị đúng hoặc sai.` | Luật 4 (chữ kỹ thuật `giá trị đúng hoặc sai`, thiếu bước tiếp theo) | `enabled: Trạng thái bật/tắt Trợ lý AI không hợp lệ. Vui lòng thao tác lại.` |
| `web/src/features/seller/assistant/assistantHelpers.ts:536` | `display_name: Tên trợ lý phải là chuỗi ký tự.` | Luật 4 (chữ kỹ thuật `chuỗi ký tự`, thiếu bước tiếp theo) | `display_name: Tên trợ lý không hợp lệ. Vui lòng nhập lại.` |
| `web/src/features/seller/assistant/assistantHelpers.ts:549` | `greeting: Lời chào phải là chuỗi ký tự.` | Luật 4 (chữ kỹ thuật `chuỗi ký tự`, thiếu bước tiếp theo) | `greeting: Lời chào không hợp lệ. Vui lòng nhập lại.` |
| `web/src/features/seller/assistant/assistantHelpers.ts:573` | `starter_prompts: Danh sách câu hỏi gợi ý không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `starter_prompts: Danh sách câu hỏi gợi ý không hợp lệ. Vui lòng kiểm tra và thử lại.` |
| `web/src/features/seller/assistant/assistantHelpers.ts:591` | `` `starter_prompts[${i}]: Câu hỏi gợi ý phải là chuỗi ký tự.` `` | Luật 4 (chữ kỹ thuật `chuỗi ký tự`, thiếu bước tiếp theo) | `` `starter_prompts[${i}]: Câu hỏi gợi ý không hợp lệ. Vui lòng nhập lại.` `` |
| `web/src/features/seller/assistant/assistantHelpers.ts:616` | `handoff_preset_topics: Danh sách chủ đề có sẵn không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `handoff_preset_topics: Danh sách chủ đề có sẵn không hợp lệ. Vui lòng kiểm tra và thử lại.` |
| `web/src/features/seller/assistant/assistantHelpers.ts:627` | `handoff_preset_topics: Chủ đề chuyển nhân viên không hợp lệ.` | Glossary (`chuyển cho nhân viên cửa hàng`); Luật 4 (thiếu bước tiếp theo) | `handoff_preset_topics: Chủ đề chuyển cho nhân viên cửa hàng không hợp lệ. Vui lòng chọn lại từ danh sách.` |
| `web/src/features/seller/assistant/assistantHelpers.ts:640` | `handoff_custom_topics: Danh sách chủ đề tự đặt không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `handoff_custom_topics: Danh sách chủ đề tự đặt không hợp lệ. Vui lòng kiểm tra và thử lại.` |
| `web/src/features/seller/assistant/assistantHelpers.ts:658` | `` `handoff_custom_topics[${i}]: Chủ đề tự đặt phải là chuỗi ký tự.` `` | Luật 4 (chữ kỹ thuật `chuỗi ký tự`, thiếu bước tiếp theo) | `` `handoff_custom_topics[${i}]: Chủ đề tự đặt không hợp lệ. Vui lòng nhập lại.` `` |
| `web/src/features/seller/assistant/assistantHelpers.ts:683` | `knowledge: Danh sách câu hỏi thường gặp không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `knowledge: Danh sách câu hỏi thường gặp không hợp lệ. Vui lòng kiểm tra và thử lại.` |
| `web/src/features/seller/assistant/assistantHelpers.ts:701` | `` `knowledge[${i}]: Mục câu hỏi thường gặp không hợp lệ.` `` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `` `knowledge[${i}]: Mục câu hỏi thường gặp không hợp lệ. Vui lòng kiểm tra và thử lại.` `` |
| `web/src/features/seller/assistant/assistantHelpers.ts:712` | `` `knowledge[${i}].category: Nhóm câu hỏi không hợp lệ.` `` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `` `knowledge[${i}].category: Nhóm câu hỏi không hợp lệ. Vui lòng chọn một nhóm trong danh sách.` `` |
| `web/src/features/seller/assistant/assistantHelpers.ts:719` | `` `knowledge[${i}].question: Câu hỏi phải là chuỗi ký tự.` `` | Luật 4 (chữ kỹ thuật `chuỗi ký tự`, thiếu bước tiếp theo) | `` `knowledge[${i}].question: Câu hỏi không hợp lệ. Vui lòng nhập lại.` `` |
| `web/src/features/seller/assistant/assistantHelpers.ts:741` | `` `knowledge[${i}].answer: Câu trả lời phải là chuỗi ký tự.` `` | Luật 4 (chữ kỹ thuật `chuỗi ký tự`, thiếu bước tiếp theo) | `` `knowledge[${i}].answer: Câu trả lời không hợp lệ. Vui lòng nhập lại.` `` |
| `web/src/features/seller/assistant/assistantHelpers.ts:922` | `work_hours: Dữ liệu giờ làm việc không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `work_hours: Dữ liệu giờ làm việc không hợp lệ. Vui lòng kiểm tra và thử lại.` |
| `web/src/features/seller/assistant/assistantHelpers.ts:930` | `offline_enabled: Trạng thái gửi tin ngoài giờ không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `offline_enabled: Trạng thái gửi tin ngoài giờ không hợp lệ. Vui lòng chọn lại.` |
| `web/src/features/seller/assistant/assistantHelpers.ts:938` | `offline_message: Tin nhắn ngoài giờ phải là chuỗi ký tự.` | Luật 4 (chữ kỹ thuật `chuỗi ký tự`, thiếu bước tiếp theo) | `offline_message: Tin nhắn ngoài giờ không hợp lệ. Vui lòng nhập lại.` |
| `web/src/features/seller/assistant/assistantHelpers.ts:971` | `work_start_hour: Giờ bắt đầu phải là số nguyên từ 0 đến 23.` | Luật 4 (chữ kỹ thuật `số nguyên`, thiếu bước tiếp theo) | `work_start_hour: Giờ bắt đầu phải trong khoảng 00:00 đến 23:00. Vui lòng chọn lại.` |
| `web/src/features/seller/assistant/assistantHelpers.ts:979` | `work_end_hour: Giờ kết thúc phải là số nguyên từ 0 đến 23.` | Luật 4 (chữ kỹ thuật `số nguyên`, thiếu bước tiếp theo) | `work_end_hour: Giờ kết thúc phải trong khoảng 00:00 đến 23:00. Vui lòng chọn lại.` |
| `web/src/features/seller/assistant/assistantHelpers.ts:988` | `` `work_hours: Múi giờ chỉ hỗ trợ ${WORK_HOURS_TIMEZONE}.` `` | Luật 4 (lộ mã kỹ thuật `Asia/Ho_Chi_Minh`, thiếu bước tiếp theo); Glossary | `work_hours: Múi giờ chỉ hỗ trợ giờ Việt Nam. Vui lòng tải lại trang và thử lại.` *(bỏ `${WORK_HOURS_TIMEZONE}` vì hằng này render `Asia/Ho_Chi_Minh`)* |
| `web/src/features/seller/assistant/assistantHelpers.ts:1038` | `Bộ lọc hội thoại không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Bộ lọc hội thoại không hợp lệ. Vui lòng chọn lại bộ lọc.` |
| `web/src/features/seller/assistant/assistantHelpers.ts:1066` | `Số trang không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Số trang không hợp lệ. Vui lòng quay lại trang đầu và thử lại.` |
| `web/src/features/seller/assistant/assistantHelpers.ts:1078` | `Số mục mỗi trang không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Số mục mỗi trang không hợp lệ. Vui lòng tải lại trang và thử lại.` |
| `web/src/features/seller/assistant/assistantHelpers.ts:1102` | `Khách chưa đăng nhập` | Luật 1b (`Khách` → `Khách hàng`) | `Khách hàng chưa đăng nhập` |
| `web/src/features/seller/assistant/assistantHelpers.ts:1186` | `Trạng thái phiếu hỗ trợ không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Trạng thái phiếu hỗ trợ không hợp lệ. Vui lòng chọn Đang xử lý hoặc Đã xong.` |
| `web/src/app/api/seller/assistant/conversations/[id]/route.ts:30` | `Mã hội thoại không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Mã hội thoại không hợp lệ. Vui lòng chọn lại hội thoại từ danh sách.` |
| `web/src/app/api/seller/assistant/conversations/[id]/route.ts:31` | `Bạn không có quyền xem hội thoại của cửa hàng khác.` | Luật 1b (`Bạn`); Luật 4 (thiếu bước tiếp theo) | `Tài khoản này không có quyền xem hội thoại của cửa hàng khác. Vui lòng chọn hội thoại trong danh sách của cửa hàng.` |
| `web/src/app/api/seller/assistant/conversations/[id]/route.ts:32` | `Không tìm thấy hội thoại yêu cầu.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Không tìm thấy hội thoại yêu cầu. Vui lòng tải lại danh sách hoặc chọn hội thoại khác.` |
| `web/src/app/api/seller/assistant/describe-product/route.ts:45` | `Thông tin đầu vào quá ít: vui lòng chọn danh mục sản phẩm hoặc thêm ít nhất 1 thuộc tính phân loại (ví dụ: màu sắc, kích cỡ).` | Glossary (`Biến thể` ở Kênh Người Bán; `màu`); Luật 2a (tách hai câu gọn) | `Chưa đủ thông tin để tạo mô tả. Vui lòng chọn danh mục sản phẩm hoặc thêm ít nhất 1 biến thể (ví dụ: màu, kích cỡ).` |
| `web/src/app/api/seller/assistant/describe-product/route.ts:46` | `Bạn đã dùng hết lượt tạo mô tả AI trong ngày. Vui lòng thử lại vào ngày mai.` | Luật 1b (`Bạn`) | `Cửa hàng đã dùng hết lượt tạo mô tả AI trong ngày. Vui lòng thử lại vào ngày mai.` |
| `web/src/app/api/seller/assistant/report/route.ts:39` | `Bạn đã dùng hết lượt phân tích báo cáo AI trong ngày. Vui lòng thử lại sau.` | Luật 1b (`Bạn`) | `Cửa hàng đã dùng hết lượt phân tích báo cáo AI trong ngày. Vui lòng thử lại sau.` |
| `web/src/app/api/seller/assistant/suggest-reply/feedback/route.ts:31` | `Mã gợi ý trả lời không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Mã gợi ý trả lời không hợp lệ. Vui lòng tải lại hội thoại và thử lại.` |
| `web/src/app/api/seller/assistant/suggest-reply/feedback/route.ts:32` | `Trạng thái phản hồi gợi ý không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Trạng thái phản hồi gợi ý không hợp lệ. Vui lòng chọn lại phương án đánh giá.` |
| `web/src/app/api/seller/assistant/suggest-reply/feedback/route.ts:33` | `Mã phương án gợi ý không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Mã phương án gợi ý không hợp lệ. Vui lòng tạo lại gợi ý và thử lại.` |
| `web/src/app/api/seller/assistant/suggest-reply/feedback/route.ts:34` | `Bạn gửi phản hồi quá nhanh. Vui lòng thử lại sau ít phút.` | Luật 1b (`Bạn`) | `Gửi phản hồi quá nhanh. Vui lòng thử lại sau ít phút.` |
| `web/src/app/api/seller/assistant/suggest-reply/feedback/route.ts:35` | `Không thể ghi nhận phản hồi gợi ý trả lời lúc này.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Không thể ghi nhận phản hồi gợi ý trả lời lúc này. Vui lòng thử lại sau.` |
| `web/src/app/api/seller/assistant/suggest-reply/route.ts:93` | `Cần có nội dung hội thoại để tạo gợi ý trả lời.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Chưa có nội dung hội thoại để tạo gợi ý trả lời. Vui lòng mở một hội thoại có tin nhắn và thử lại.` |
| `web/src/app/api/seller/assistant/suggest-reply/route.ts:94` | `Gợi ý trả lời AI đang tắt trong cài đặt cửa hàng.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Gợi ý trả lời AI đang tắt trong cài đặt cửa hàng. Vui lòng bật lại tại mục Trợ lý AI.` |
| `web/src/app/api/seller/assistant/suggest-reply/route.ts:95` | `Gợi ý trả lời AI đang tắt trong cài đặt cửa hàng.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Gợi ý trả lời AI đang tắt trong cài đặt cửa hàng. Vui lòng bật lại tại mục Trợ lý AI.` |
| `web/src/app/api/seller/assistant/suggest-reply/route.ts:96` | `Bạn thao tác gợi ý trả lời quá nhanh. Vui lòng thử lại sau ít phút.` | Luật 1b (`Bạn`) | `Yêu cầu gợi ý trả lời quá nhanh. Vui lòng thử lại sau ít phút.` |
| `web/src/app/api/seller/assistant/suggest-reply/route.ts:97` | `Dịch vụ gợi ý trả lời AI tạm thời chưa sẵn sàng.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Dịch vụ gợi ý trả lời AI tạm thời chưa sẵn sàng. Vui lòng thử lại sau.` |
| `web/src/app/api/seller/assistant/tickets/[id]/route.ts:44` | `Mã phiếu hỗ trợ không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Mã phiếu hỗ trợ không hợp lệ. Vui lòng tải lại danh sách và thử lại.` |
| `web/src/app/api/seller/assistant/tickets/[id]/route.ts:45` | `Bạn không có quyền cập nhật phiếu hỗ trợ của cửa hàng khác.` | Luật 1b (`Bạn`); Luật 4 (thiếu bước tiếp theo) | `Tài khoản này không có quyền cập nhật phiếu hỗ trợ của cửa hàng khác. Vui lòng chọn phiếu hỗ trợ thuộc cửa hàng.` |
| `web/src/app/api/seller/assistant/tickets/[id]/route.ts:46` | `Không tìm thấy phiếu hỗ trợ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Không tìm thấy phiếu hỗ trợ. Vui lòng tải lại danh sách để cập nhật trạng thái mới nhất.` |
| `web/src/app/api/seller/assistant/work-hours/route.ts:69` | `offline_message: Nội dung chứa từ khóa không được phép trên nền tảng.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `offline_message: Nội dung chứa từ khóa không được phép trên nền tảng. Vui lòng chỉnh sửa và thử lại.` |

---

## 2. Trợ lý AI người mua (áp dụng luật 1a)

*Phạm vi 8 tệp: `web/src/features/assistant/SiteAssistantWidget.tsx`, `web/src/features/assistant/publicProfile.ts`, `web/src/features/assistant/buyerChatRequest.ts`, `web/src/features/assistant/assistantTypes.ts`, `web/src/app/api/assistant/**/route.ts` (4 tệp). Các tệp không có vi phạm: `publicProfile.ts`, `api/assistant/feedback/route.ts`.*

| file:line | Chuỗi hiện tại | Luật / mục glossary vi phạm | Chuỗi đề xuất thay thế |
|---|---|---|---|
| `web/src/features/assistant/SiteAssistantWidget.tsx:691` | `` `Mã ${voucher.code} chưa đủ điều kiện áp dụng.` `` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `` `Mã ${voucher.code} chưa đủ điều kiện áp dụng. Vui lòng kiểm tra điều kiện hoặc chọn mã giảm giá khác.` `` |
| `web/src/features/assistant/SiteAssistantWidget.tsx:1254` | `Cuộc trò chuyện mới` | Luật 3 (Nút phải là động từ + đối tượng); Glossary (`hội thoại`, bỏ `trò chuyện`) | `Tạo hội thoại mới` |
| `web/src/features/assistant/SiteAssistantWidget.tsx:1545` | `Không thể thêm sản phẩm vào giỏ hàng lúc này.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Không thể thêm sản phẩm vào giỏ hàng lúc này. Vui lòng thử lại sau.` |
| `web/src/features/assistant/SiteAssistantWidget.tsx:1814` | `Cửa hàng có thể xem lại cuộc trò chuyện này để cải thiện câu trả lời.` | Glossary (`hội thoại` cho chuỗi trao đổi) | `Cửa hàng có thể xem lại hội thoại này để cải thiện câu trả lời.` |
| `web/src/features/assistant/buyerChatRequest.ts:66` | `Trạng thái chạy thử không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Trạng thái chạy thử không hợp lệ. Vui lòng tải lại trang và thử lại.` |
| `web/src/features/assistant/buyerChatRequest.ts:78` | `Mã hội thoại không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Mã hội thoại không hợp lệ. Vui lòng tạo hội thoại mới và thử lại.` |
| `web/src/features/assistant/buyerChatRequest.ts:86` | `Mã hội thoại không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Mã hội thoại không hợp lệ. Vui lòng tạo hội thoại mới và thử lại.` |
| `web/src/features/assistant/buyerChatRequest.ts:286` | `Đã ghi nhận yêu cầu hỗ trợ ngoài giờ` | Glossary (`phiếu hỗ trợ`, không dùng `yêu cầu hỗ trợ`) | `Đã ghi nhận phiếu hỗ trợ ngoài giờ` |
| `web/src/features/assistant/buyerChatRequest.ts:288` | `Đã tạo yêu cầu và kết nối nhân viên cửa hàng` | Glossary (`phiếu hỗ trợ`, không dùng `yêu cầu hỗ trợ`) | `Đã tạo phiếu hỗ trợ và kết nối nhân viên cửa hàng` |
| `web/src/features/assistant/buyerChatRequest.ts:289` | `Đã tạo yêu cầu hỗ trợ` | Glossary (`phiếu hỗ trợ`, không dùng `yêu cầu hỗ trợ`) | `Đã tạo phiếu hỗ trợ` |
| `web/src/features/assistant/buyerChatRequest.ts:294` | `Đã chuyển tóm tắt cuộc trò chuyện tới nhân viên cửa hàng.` | Glossary (`hội thoại` cho chuỗi trao đổi) | `Đã chuyển tóm tắt hội thoại tới nhân viên cửa hàng.` |
| `web/src/features/assistant/buyerChatRequest.ts:415` | `Không thể thêm sản phẩm vào giỏ hàng lúc này.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Không thể thêm sản phẩm vào giỏ hàng lúc này. Vui lòng thử lại sau.` |
| `web/src/features/assistant/assistantTypes.ts:379` | `Cuộc trò chuyện đã dài. Hãy đăng nhập hoặc bắt đầu cuộc trò chuyện mới.` | Glossary (`hội thoại`); Luật 2a (lời đề nghị bắt đầu bằng `Vui lòng…`) | `Hội thoại đã dài. Vui lòng đăng nhập hoặc tạo hội thoại mới.` |
| `web/src/features/assistant/assistantTypes.ts:386` | `Bạn gửi câu hỏi hơi nhanh. Vui lòng chờ một lát rồi thử lại.` | Luật 2a (khẩu ngữ `hơi nhanh`, `một lát`; cần giọng trang trọng, trung tính) | `Bạn gửi câu hỏi quá nhanh. Vui lòng thử lại sau ít phút.` |
| `web/src/features/assistant/assistantTypes.ts:770` | `` `HSD ${formatDateVi(voucher.ends_at)}` `` | Luật 8c (Không viết tắt trên nhãn); Glossary (`HSD` → `hạn sử dụng`) | `` `Hạn sử dụng: ${formatDateVi(voucher.ends_at)}` `` |
| `web/src/features/assistant/assistantTypes.ts:1336` | `Định dạng tin nhắn không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Định dạng tin nhắn không hợp lệ. Vui lòng tải lại và thử lại.` |
| `web/src/features/assistant/assistantTypes.ts:1340` | `Vai trò tin nhắn không hợp lệ.` | Luật 4 (chữ kỹ thuật `Vai trò tin nhắn`, thiếu bước tiếp theo) | `Thông tin người gửi tin nhắn không hợp lệ. Vui lòng tải lại và thử lại.` |
| `web/src/features/assistant/assistantTypes.ts:1343` | `Nội dung tin nhắn không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Nội dung tin nhắn không hợp lệ. Vui lòng nhập lại câu hỏi.` |
| `web/src/features/assistant/assistantTypes.ts:1391` | `Dữ liệu phản hồi không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Dữ liệu phản hồi không hợp lệ. Vui lòng thử lại.` |
| `web/src/features/assistant/assistantTypes.ts:1398` | `Thiếu mã cuộc trò chuyện hoặc mã tin nhắn.` | Glossary (`hội thoại`); Luật 4 (thiếu bước tiếp theo) | `Thiếu mã hội thoại hoặc mã tin nhắn. Vui lòng tải lại và thử lại.` |
| `web/src/features/assistant/assistantTypes.ts:1407` | `Mã cuộc trò chuyện không hợp lệ.` | Glossary (`hội thoại`); Luật 4 (thiếu bước tiếp theo) | `Mã hội thoại không hợp lệ. Vui lòng tải lại và thử lại.` |
| `web/src/features/assistant/assistantTypes.ts:1414` | `Mã tin nhắn không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Mã tin nhắn không hợp lệ. Vui lòng tải lại và thử lại.` |
| `web/src/features/assistant/assistantTypes.ts:1428` | `Nội dung góp ý không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Nội dung góp ý không hợp lệ. Vui lòng kiểm tra và thử lại.` |
| `web/src/features/assistant/assistantTypes.ts:1464` | `Dữ liệu sản phẩm không hợp lệ.` *(dùng cho luồng mô tả sản phẩm người bán)* | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Dữ liệu sản phẩm không hợp lệ. Vui lòng kiểm tra và thử lại.` |
| `web/src/app/api/assistant/chat/route.ts:35` | `Chỉ tài khoản người bán mới được dùng chế độ chạy thử.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Chỉ tài khoản người bán mới được dùng chế độ chạy thử. Vui lòng đăng nhập bằng tài khoản người bán.` |
| `web/src/app/api/assistant/chat/route.ts:103` | `Mã hội thoại không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Mã hội thoại không hợp lệ. Vui lòng tạo hội thoại mới và thử lại.` |
| `web/src/app/api/assistant/chat/route.ts:104` | `Trạng thái chạy thử không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Trạng thái chạy thử không hợp lệ. Vui lòng tải lại trang và thử lại.` |
| `web/src/app/api/assistant/handoff/route.ts:96` | `Vui lòng đăng nhập để kết nối trò chuyện với nhân viên cửa hàng.` | Glossary (`nhắn tin`, bỏ `trò chuyện`) | `Vui lòng đăng nhập để nhắn tin với nhân viên cửa hàng.` |
| `web/src/app/api/assistant/profile/route.ts:22` | `Mã cửa hàng không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Mã cửa hàng không hợp lệ. Vui lòng tải lại trang và thử lại.` |
| `web/src/app/api/assistant/profile/route.ts:44` | `Mã cửa hàng không hợp lệ.` | Luật 4 (Câu báo lỗi: thiếu bước tiếp theo) | `Mã cửa hàng không hợp lệ. Vui lòng tải lại trang và thử lại.` |

---

## 3. Cần quyết

1. **Nút inline `"Chuyển cho nhân viên cửa hàng"` (6 chữ)** — `web/src/features/assistant/buyerChatRequest.ts:356, 363, 369`: cụm này khớp glossary §2 bổ sung 12/12 (`chuyển cho nhân viên cửa hàng`), nhưng vượt giới hạn 4 chữ của luật 3 (trong khi nút trên thanh tiêu đề cùng khung ở `SiteAssistantWidget.tsx:1080` đang ghi `"Gặp nhân viên"`, 3 chữ). Giữ `"Chuyển cho nhân viên cửa hàng"` theo ngoại lệ tương tự `"Nhắn tin cho cửa hàng"` (5 chữ trong ví dụ Đúng của `giong-van.md` §3), hay rút gọn thành `"Gặp nhân viên"` để đồng nhất?
2. **Emoji Unicode trực tiếp trong chữ badge** — `web/src/features/seller/assistant/AssistantConversationsTab.tsx:435, 597, 697, 700` (`"👎 Chưa hài lòng"`, `"👍 Hữu ích"`): có bỏ emoji khỏi chuỗi văn bản (dùng chữ thuần hoặc icon `ThumbsUp`/`ThumbsDown` như ở `SiteAssistantWidget.tsx`) để giữ giọng trang trọng (luật 2a) và thân thiện với trình đọc màn hình không?
3. **`"hộp thư"` vs `"mục Tin nhắn"`** — `web/src/features/seller/assistant/AssistantSettingsTab.tsx:337, 338, 1383, 1467` (`"trong hộp thư"`, `"trong hộp thư cửa hàng"`, trong khi dòng 1354 và 1470 cùng tệp dùng `"mục Tin nhắn"` / `"Mở Tin nhắn"`): glossary chốt menu là **Tin nhắn** nhưng không cấm tường minh `"hộp thư"`. Có đổi thống nhất sang `"mục Tin nhắn"` để tránh nhầm với hộp thư email không?
4. **`"Tỉ lệ"` vs `"Tỷ lệ"`** — `web/src/features/seller/assistant/AssistantConversationsTab.tsx:304, 309` viết `"Tỉ lệ"`, trong khi `AssistantSettingsTab.tsx:1405`, `AssistantReportsPanel.tsx:61, 239, 539` và `assistantTypes.ts:1150` đều viết `"Tỷ lệ"`. Glossary chưa chốt `i/y` cho từ này; có thống nhất thành `"Tỷ lệ"` không?
5. **Viết tắt `"VAT"` trong placeholder ví dụ** — `web/src/features/seller/assistant/AssistantSettingsTab.tsx:1121` (`"Ví dụ: Xuất hóa đơn VAT cho doanh nghiệp"`): `VAT` không nằm trong danh sách từ tiếng Anh được giữ ở glossary, nhưng là cách gọi phổ biến tại Việt Nam. Giữ `"hóa đơn VAT"` hay đổi sang `"hóa đơn giá trị gia tăng"`?
6. **Nút lọc ngắn `"Đã chuyển nhân viên"`** — `web/src/features/seller/assistant/AssistantConversationsTab.tsx:50`: glossary §2 chốt cụm đầy đủ `"chuyển cho nhân viên cửa hàng"`, nhưng đây là chip lọc ngắn (4 chữ). Giữ `"Đã chuyển nhân viên"` hay đổi thành `"Đã chuyển cho nhân viên"`?
7. **Động từ `"trò chuyện"` trong mô tả trạng thái trống** — `web/src/features/seller/assistant/AssistantConversationsTab.tsx:382` (`"Khi khách hàng trò chuyện với Trợ lý AI trên website, hội thoại sẽ hiển thị tại đây."`): glossary §2 cấm `"Trò chuyện"` trên menu/nút và chốt `"hội thoại"` cho chuỗi trao đổi; dùng động từ `"trò chuyện"` trong câu mô tả có cần đổi thành `"trao đổi"` hoặc `"nhắn tin"` không?
8. **Cụm động từ `"yêu cầu hỗ trợ"` ở lỗi 429** — `web/src/app/api/assistant/handoff/route.ts:13` (`"Bạn vừa yêu cầu hỗ trợ. Vui lòng chờ ít phút trước khi gửi lại."`): đây là cụm động từ chứ không phải danh từ chỉ phiếu, nhưng trùng mặt chữ với cụm glossary cấm (`"phiếu hỗ trợ"`, không `"yêu cầu hỗ trợ"`). Có đổi thành `"Bạn vừa gửi phiếu hỗ trợ. Vui lòng chờ ít phút trước khi gửi lại."` không?
9. **Cụm `"ngân sách hỗ trợ"` hiển thị cho người mua** — `web/src/features/assistant/assistantTypes.ts:389` (`"Trợ lý AI đã đạt giới hạn ngân sách hỗ trợ hôm nay. Bạn có thể nhắn trực tiếp với nhân viên cửa hàng."`): cụm `"ngân sách hỗ trợ"` có thể lộ chi tiết vận hành nội bộ với người mua, nhưng giúp phân biệt nguyên nhân `BUDGET_EXCEEDED` với `SHOP_BUDGET_EXCEEDED` (dòng 376) và `QUOTA_EXCEEDED` (dòng 397). Giữ nguyên hay đổi thành `"Trợ lý AI đã đạt giới hạn sử dụng hôm nay. Bạn có thể nhắn tin trực tiếp cho nhân viên cửa hàng."`?
10. **`aria-label` dùng `"trợ lý mua sắm"` thay vì `"Trợ lý AI"`** — `web/src/features/assistant/SiteAssistantWidget.tsx:1788, 1829` (`"Nhập câu hỏi cho trợ lý mua sắm"`, `"Thu gọn trợ lý mua sắm"`, `` `Mở trợ lý mua sắm ${brandName}` ``): glossary §2 giữ tên `"Trợ lý AI"`. Có đổi thống nhất sang `"Trợ lý AI"` không?
11. **Từ `"dịch vụ Tin nhắn"` và thiếu bước tiếp theo trong cảnh báo không chặn lưu** — `web/src/features/seller/assistant/AssistantSettingsTab.tsx:1175-1176` (`"Chưa tải được cài đặt giờ làm việc từ dịch vụ Tin nhắn. Phần cài đặt trợ lý vẫn có thể lưu bình thường."`): có đổi `"dịch vụ Tin nhắn"` thành `"mục Tin nhắn"` và thêm `"Vui lòng thử lại sau."` không?
12. **Số hàng nghìn không có dấu chấm ngăn cách trong lỗi xác thực** — `web/src/features/assistant/assistantTypes.ts:1364, 1436` (`` `Câu hỏi tối đa ${MAX_CHAT_MESSAGE_LENGTH} ký tự.` `` render `"2000"` và `` `Nội dung góp ý tối đa ${MAX_FEEDBACK_COMMENT_LENGTH} ký tự.` `` render `"1000"`), khác với `"2.000 ký tự"` (`api/assistant/chat/route.ts:102`) và `"1.000 ký tự"` (`assistantHelpers.ts:508, 756`). Có bọc `formatInt(...)` cho đồng nhất định dạng số Việt Nam không?
13. **Trạng thái trống một câu trong thẻ thống kê nhỏ** — `web/src/features/seller/assistant/AssistantSettingsTab.tsx:1434` (`"Chưa có lượt gợi ý trả lời AI nào trong 30 ngày gần nhất."`): đã mở đầu bằng `"Chưa có …"` nhưng chưa có câu thứ hai nêu dữ liệu nào sẽ hiện hoặc cách bắt đầu (luật 5). Giữ gọn một câu hay bổ sung câu hướng dẫn?

---

## 4. Thống kê số vi phạm theo từng luật

*Ghi chú: một chuỗi có thể đồng thời vi phạm nhiều luật (tổng 120 điểm vi phạm ở hai bảng tương ứng 140 lượt vi phạm quy tắc).*

| Luật / chuẩn | Phía người bán | Phía người mua | Tổng |
|---|---:|---:|---:|
| Luật 1a (xưng hô người mua) | 1 | 0 | 1 |
| Luật 1b (xưng hô người bán: không `bạn`, dùng `cửa hàng`/`khách hàng`) | 20 | 0 | 20 |
| Luật 2a (giọng trang trọng, trung tính, `Vui lòng…`) | 5 | 2 | 7 |
| Luật 3 (nút: động từ + đối tượng, tối đa 4 chữ, không tiếng Anh) | 2 | 1 | 3 |
| Luật 4 (câu báo lỗi: nêu sự việc + bước tiếp theo, không chữ kỹ thuật) | 43 | 20 | 63 |
| Luật 5 (trạng thái trống) | 2 | 0 | 2 |
| Luật 6 (hộp xác nhận) | 3 | 0 | 3 |
| Luật 7 (toast) | 0 | 0 | 0 |
| Luật 8a (tiền `199.000₫`) | 0 | 0 | 0 |
| Luật 8b (ngày giờ `14:35, 12/12/2026`) | 2 | 0 | 2 |
| Luật 8c (không viết tắt trên nhãn) | 1 | 1 | 2 |
| Glossary (thuật ngữ, từ cấm, chữ tiếng Anh, `bấm` → `chọn`) | 26 | 11 | 37 |
| **Tổng lượt vi phạm theo luật** | **105** | **35** | **140** |
| **Tổng điểm vi phạm (dòng trong bảng)** | **90** | **30** | **120** |

### Chi tiết các mục Glossary bị vi phạm (37 lượt)

- `cuộc trò chuyện` / `trò chuyện` → `hội thoại` / `nhắn tin`: 8 (`AssistantConversationsTab.tsx:667`; `SiteAssistantWidget.tsx:1254, 1814`; `buyerChatRequest.ts:294`; `assistantTypes.ts:379, 1398, 1407`; `api/assistant/handoff/route.ts:96`)
- `size` → `kích cỡ`: 7 (`AssistantSettingsTab.tsx:670, 786, 835-836, 970`; `assistantHelpers.ts:160, 182, 187`)
- `chuyển nhân viên` → `chuyển cho nhân viên cửa hàng`: 5 (`AssistantSettingsTab.tsx:1041, 1122, 1131`; `assistantHelpers.ts:486, 627`)
- `Biến thể` ở Kênh Người Bán (không dùng `phân loại` / `thuộc tính phân loại`): 3 (`AssistantReportsPanel.tsx:385, 393`; `api/seller/assistant/describe-product/route.ts:45`)
- `phiếu hỗ trợ` (không dùng `yêu cầu hỗ trợ`): 3 (`buyerChatRequest.ts:286, 288, 289`)
- `Hoàn tất` / `hoàn thành` (và `Báo cáo AI`): 2 (`AssistantConversationsTab.tsx:210`; `AssistantReportsPanel.tsx:167`)
- Chuỗi kỹ thuật tiếng Anh `Asia/Ho_Chi_Minh`: 2 (`AssistantSettingsTab.tsx:1166-1167`; `assistantHelpers.ts:988`)
- `tab` (chữ tiếng Anh): 1 (`SellerAssistantClient.tsx:212-213`)
- `sàn` → `nền tảng` & `tạm khóa`: 1 (`AssistantSettingsTab.tsx:857`)
- `bấm` → `chọn`: 1 (`AssistantSettingsTab.tsx:1386`)
- `Tin nhắn` (không cắt ngắn `tin`): 1 (`AssistantConversationsTab.tsx:421`)
- `hoàn hủy` (khẩu ngữ): 1 (`AssistantReportsPanel.tsx:239`)
- `Đổi trả, hoàn tiền` → `Trả hàng/Hoàn tiền`: 1 (`assistantHelpers.ts:168`)
- `HSD` → `hạn sử dụng`: 1 (`assistantTypes.ts:770`)
