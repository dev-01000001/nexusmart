# Swarm C: widget trợ lý trên website cửa hàng và giao diện quản trị

Đọc trước:
- `.agents/briefs/sau-trinh-bay-1212/tro-ly-ai/contract.md`: REST, BFF, sở hữu file, lệnh kiểm.
- `web/CLAUDE.md`, skill `design-system`, `.agents/briefs/ui-unify/contract.md`.
- `.agents/briefs/thuat-ngu-chuan/glossary.md`.

Backend đang được swarm A viết song song, nên bám đúng REST ở `contract.md` §4. Không chạy stack.

## 1. Widget `web/src/features/assistant/SiteAssistantWidget.tsx`

- **Hồ sơ công khai.** Đọc qua BFF mới `GET /api/assistant/profile?shop_id=` (`web/src/app/api/assistant/profile/route.ts`, công khai, `no-store`, kiểm `shop_id` an toàn như phía server).
  - Tiêu đề widget dùng `display_name`, rỗng thì "Trợ lý AI".
  - Trạng thái rỗng:
    - có `greeting` thì hiện lời chào, không thì giữ "Hỏi nhanh tại {brandName}";
    - **trang chủ** có `starter_prompts` thì dùng chúng làm câu gợi ý;
    - trang sản phẩm, giỏ hàng, đơn hàng giữ câu theo ngữ cảnh ở `pageContext.ts`.
  - Lỗi khi đọc hồ sơ thì dùng mặc định, không chặn widget.
- **Câu gợi ý "Kiểm tra đơn gần nhất"** trong `pageContext.ts` giữ chữ, vì backend đã hiểu "gần nhất".
- **Nhãn "AI" luôn hiện** cạnh tên trợ lý, người bán không gỡ được.
- Dòng báo cố định dưới ô nhập (chữ nhỏ): "Cửa hàng có thể xem lại cuộc trò chuyện này để cải thiện câu trả lời."
- **Mã lỗi mới** trong SSE `error`: `ASSISTANT_DISABLED`, `SHOP_BUDGET_EXCEEDED`, `CONVERSATION_LIMIT`.
  - Hiện đúng câu ở `contract.md` §4.
  - Kèm nút "Nhắn tin cho cửa hàng" khi dock có chat. Dùng callback có sẵn mà `SiteSupportDock` truyền xuống nếu có, không có thì thêm prop tuỳ chọn `onOpenShopChat`.
- **Chữ "nhân viên hỗ trợ"** trên widget thành "nhân viên cửa hàng" (thuật ngữ phiên 5).
- **Prop `mode?: "site" | "preview"`** (mặc định `"site"`), export qua `index.ts`. Ở `mode="preview"`:
  - hiển thị ngay trong khung chứa (không nổi, không nút đóng, cao vừa khung, tối thiểu 480 px ở 1440);
  - gửi `preview: true` trong body chat;
  - nhãn "Chạy thử" cạnh tiêu đề;
  - không gọi API feedback;
  - không lưu lịch sử vào storage chung với widget thật, vì người bán cũng có thể là khách trên cùng trình duyệt.
- **`web/src/app/api/assistant/chat/route.ts`**: route này đang lấy `shop_id` theo host của website cửa hàng (dòng ~24–34). Khung chạy thử lại nằm ở `/seller/assistant` trên **host gốc**, nên cần một nhánh riêng khi body có `preview: true`:
  - **không** tìm shop theo host;
  - bắt buộc phiên người bán bằng helper có sẵn trong `web/src/features/seller/sellerServer.ts` (như các route `/api/seller/*`);
  - `shop_id` lấy từ phiên người bán, **không** lấy từ body;
  - gửi kèm `preview: true` và JWT của người bán (cookie, như `gwRaw` đang làm);
  - không có phiên người bán thì trả 403.
  - Nhánh thường (không có `preview`) giữ nguyên.
  - **Unit test:** body `preview: true` kèm `shop_id` giả thì vẫn dùng shop của phiên người bán; không có phiên thì 403.
- **Chữ do người bán viết** (`display_name`, `greeting`, `starter_prompts`) luôn hiện dạng **chữ thường**: không qua `assistantMarkdown.ts`, không `dangerouslySetInnerHTML`, không tự nhận link.
- `buyerChatRequest.ts`: thêm trường `preview` nếu request được dựng ở đây.

## 2. `web/src/features/site/SiteSupportDock.tsx`

- Đọc hồ sơ công khai, dùng chung một lần fetch với widget: nâng lên dock và truyền xuống, hoặc cache theo `shopId` trong module.
- `enabled = false` thì ẩn lựa chọn "Trợ lý AI".
  - Nếu chat cũng ẩn thì ẩn cả dock, như logic hiện tại khi không có gì để hiện.
  - Điều kiện từ `SiteShell` (`layout.slots?.assistant !== false`) giữ nguyên: widget chỉ hiện khi **cả hai** bật. Không sửa `SiteShell.tsx`.
- Nhãn trong dock dùng `display_name` nếu có.

## 3. Quản trị

**`web/src/features/admin/AdminPoliciesClient.tsx` (lỗi L5):**
- Hiện cả tài liệu nhúng theo `source`:
  - "Tài liệu gốc" (`builtin`, chỉ đọc, nút "Chỉnh sửa" tạo bản ghi đè);
  - "Đã chỉnh" (`builtin_overridden`, có nút "Khôi phục bản gốc", tức xoá bản ghi đè, hỏi lại bằng dialog có sẵn);
  - "Tài liệu riêng" (`custom`).
- Không cho xoá tài liệu gốc.
- Trạng thái rỗng chỉ hiện khi thật sự không có tài liệu nào.

**`web/src/features/admin/AdminAssistantQualityPanel.tsx`:**
- Đầu panel hiện **phiên bản đang chạy**: `prompt_version`, `model`, `effort`, `fallback_model`, lấy từ `quality-stats`.
- Thêm khối **"Theo cửa hàng"** (BFF mới `/api/admin/assistant/shop-usage`):
  - bảng: cửa hàng, số hội thoại, số lượt, chi phí trong kỳ, chi phí hôm nay / hạn mức ngày, tỉ lệ khách chưa hài lòng, số lần bị chặn, số câu hỏi thường gặp, trạng thái nội dung riêng;
  - chọn kỳ 7 / 30 ngày, phân trang;
  - mỗi dòng có thao tác "Sửa hạn mức" (dialog nhập số ₫/ngày, để 0 là dùng mặc định; hiện mặc định `default_daily_cost_limit_vnd`) và "Tắt nội dung riêng" / "Bật lại" (dialog xác nhận nêu hậu quả). Cả hai gọi PATCH `/api/admin/assistant/shops/[shopId]/controls`.
  - Tiền là số nguyên VND, định dạng như trang quản trị khác.
- BFF admin kiểm phiên quản trị như các route admin assistant hiện có.

Không sửa `AdminSupportTicketsClient.tsx` và `web/src/app/(admin)/**` (của phiên 6). Khối mới nằm trong panel đã được mount sẵn.

## 4. Chữ, giao diện, khả năng truy cập

- Chữ theo glossary và `contract.md` §1.9.
- Ở 390 px: widget toàn màn hình như hiện nay, bảng quản trị cuộn ngang trong khung riêng, không tràn trang.
- Không thêm component vào `components/ui`.

## 5. Test (unit)

- Chọn câu gợi ý theo trang (trang chủ dùng `starter_prompts`, trang khác giữ theo ngữ cảnh).
- Ánh xạ 3 mã lỗi mới ra câu hiển thị.
- Body chat có `preview` chỉ khi `mode="preview"`.
- Gộp nhãn `source` của tài liệu chính sách.
- Parse `shop-usage` (thiếu trường thì dùng mặc định an toàn).
- Dock ẩn lựa chọn trợ lý khi `enabled = false`.

## Lệnh kiểm

Như `contract.md` §7 phần C (`NEXT_DIST_DIR=.next-r2c`). Báo cáo vào `report-c.md`.
