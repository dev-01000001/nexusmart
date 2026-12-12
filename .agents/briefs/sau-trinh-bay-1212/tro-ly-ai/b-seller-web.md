# Swarm B: trang "Trợ lý AI" cho người bán (`/seller/assistant`)

Đọc trước:
- `.agents/briefs/sau-trinh-bay-1212/tro-ly-ai/contract.md`: REST, BFF, sở hữu file, lệnh kiểm.
- `web/CLAUDE.md`, skill `design-system`, `.agents/briefs/ui-unify/contract.md` (giữ nguyên hợp đồng UI).
- `.agents/briefs/thuat-ngu-chuan/glossary.md`.
- `docs/research/tro-ly-ai/de-xuat.md` §2–§3: bảng khoảng cách và số click mục tiêu.

Backend đang được swarm A viết song song, nên code BFF bám đúng REST ở `contract.md` §4. Không chạy stack. Test BFF bằng unit test với gateway giả, theo mẫu test hiện có trong `web/`.

## 1. Khung trang và điều hướng

- Trang mới `web/src/app/(seller)/seller/assistant/page.tsx`, tiêu đề "Trợ lý AI".
  - 3 tab: **Cài đặt** (mặc định), **Hội thoại**, **Báo cáo AI**, chọn qua `?tab=settings|conversations|reports`.
  - Cách đọc `searchParams` theo mẫu `app/(seller)/seller/site/page.tsx`.
  - Component đặt trong `web/src/features/seller/assistant/`.
- `/seller/ai-reports`: `page.tsx` gọi `permanentRedirect("/seller/assistant?tab=reports")`.
  - Chuyển `SellerAiReportClient.tsx` sang `features/seller/assistant/` (đổi tên cho hợp, ví dụ `AssistantReportsPanel.tsx`), xoá file cũ.
  - Bỏ `PageHeader` riêng, vì trang mới đã có tiêu đề.
- `web/src/features/seller/shell/sellerNav.ts`: mục "Báo cáo AI" ở cả menu (dòng ~83) và bảng tìm nhanh (dòng ~276).
  - Đổi thành `href: "/seller/assistant"`, `label: "Trợ lý AI"`, giữ icon `Sparkles`.
  - Từ khoá tìm nhanh thêm "tro ly ai", "cau hoi thuong gap", "chatbot", "bao cao ai".
  - Mục menu phải sáng khi đang ở `/seller/assistant`.
- `web/src/app/(seller)/seller/profile/SellerProfileClient.tsx`: **chỉ** thay khối "Gợi ý trả lời AI".
  - Phần state, gọi API và hiển thị ở khoảng dòng 318–475 và ~1957–1996, dùng `/api/seller/assistant/settings` và `/suggest-reply/stats`.
  - Thay bằng một dòng: "Gợi ý trả lời AI, câu hỏi thường gặp và cách trợ lý trả lời khách nằm ở trang Trợ lý AI.", kèm nút liên kết "Mở Trợ lý AI".
  - Xoá state và import không còn dùng. Phần lời chào tự động của `chat` (phiên 3) giữ nguyên.

## 2. Tab Cài đặt

Thứ tự các khối từ trên xuống:
1. **Hiện Trợ lý AI trên website.** Công tắc `enabled`, bấm là lưu ngay (gọi PUT hồ sơ với toàn bộ hồ sơ đang có, chỉ đổi `enabled`).
   - Dòng phụ: "Khách thấy trợ lý trong nút Hỗ trợ trên website. Nếu bạn đã tắt khối Trợ lý AI trong Thiết kế website thì trợ lý vẫn ẩn."
   - Mục tiêu 2 click từ menu.
2. **Cách trợ lý chào khách.**
   - Tên trợ lý (≤ 30 ký tự, để trống thì dùng "Trợ lý AI").
   - Lời chào (≤ 300).
   - Giọng điệu (2 lựa chọn: "Trang trọng", "Thân thiện", mỗi lựa chọn có một câu ví dụ ngắn).
   - Câu hỏi gợi ý (tối đa 4, mỗi câu ≤ 50; nút thêm/xoá).
   - Bộ đếm ký tự dưới mỗi ô.
3. **Câu hỏi thường gặp.**
   - Danh sách tối đa 30 mục. Mỗi mục: nhóm (Giao hàng / Đổi trả / Bảng size / Khác), câu hỏi (≤ 150), câu trả lời (≤ 1.000), công tắc dùng/không dùng, xoá.
   - Nút "Thêm câu hỏi" mở một mục mới ngay trong danh sách, con trỏ vào ô câu hỏi.
   - Hiện "x/30".
   - Quản trị đã tắt kiến thức (`knowledge_disabled_by_admin`) thì hiện thông báo khoá: "Quản trị sàn đã tạm tắt nội dung riêng của trợ lý ở cửa hàng này."
4. **Khi nào chuyển cho nhân viên cửa hàng.**
   - Dòng cố định: "Khách yêu cầu gặp nhân viên thì luôn được chuyển."
   - 4 ô chọn chủ đề có sẵn: `returns_refunds` "Đổi trả, hoàn tiền", `complaints` "Khiếu nại", `bulk_orders` "Đặt số lượng lớn", `urgent_delivery` "Giao gấp".
   - Tối đa 5 chủ đề tự đặt (≤ 60).
   - **Giờ làm việc** qua `/api/seller/assistant/work-hours`:
     - chọn "Cả ngày" hoặc "Từ [giờ] đến [giờ]";
     - công tắc "Gửi tin ngoài giờ" kèm ô tin (≤ 300, bắt buộc khi bật).
     - Lưu cùng nút Lưu của trang.
5. **Gợi ý trả lời khi bạn nhắn tin với khách.**
   - Công tắc `suggest_reply_enabled`, bấm là lưu ngay qua `/api/seller/assistant/settings` có sẵn.
   - Kèm tỉ lệ chọn dùng 30 ngày, chuyển từ hồ sơ sang. Dùng `sellerSuggestReplyHelpers`.
6. **Hỏi thử.**
   - `<SiteAssistantWidget mode="preview" shopId={shopId} brandName={tên cửa hàng} />` từ `@/features/assistant` (swarm C thêm prop `mode`). Đặt bên phải ở 1440 px, bên dưới ở 390 px.
   - Dòng phụ: "Hỏi thử dùng cài đặt đã lưu. Không tạo phiếu hỗ trợ thật và không tính vào số liệu."
   - Đang có thay đổi chưa lưu thì hiện nhắc "Lưu để hỏi thử với cài đặt mới."

**Lưu:**
- Thanh lưu dính dưới đáy khi có thay đổi, gồm "Lưu thay đổi" và "Huỷ".
- Bấm lưu thì gọi PUT hồ sơ (toàn bộ hồ sơ), rồi PUT giờ làm việc nếu phần giờ đổi.
- Lỗi 400 từ hồ sơ có dạng `"<trường>: <lý do>"`: tách ở `": "` đầu tiên, tô đỏ và cuộn tới đúng ô (ví dụ `knowledge[3].answer` là mục thứ 4), hiện lý do dưới ô.
- Kiểm trước ở client cùng giới hạn để báo sớm, nhưng server vẫn là nơi quyết định.
- Rời trang khi chưa lưu thì hỏi lại bằng dialog có sẵn của app, không dùng `window.confirm`.

## 3. Tab Hội thoại

- 4 ô số trên cùng (từ `stats`): Số hội thoại, Tỉ lệ chuyển cho nhân viên cửa hàng, Tỉ lệ khách hài lòng (👍), Số câu bị chặn. Có chọn khoảng 7 / 30 / 90 ngày.
- Nút lọc: Tất cả · Đã chuyển nhân viên · Khách chưa hài lòng · Bị chặn.
- Danh sách: nhãn khách, câu hỏi đầu, số tin, thời gian, các nhãn (đã chuyển + trạng thái phiếu, 👎, bị chặn). Phân trang 20.
- Bấm một hội thoại thì mở chi tiết: panel bên phải ở 1440 px, trang con hoặc sheet ở 390 px.
  - Tin khách và tin trợ lý, kèm 👍/👎 của khách.
  - Nếu có phiếu: mã phiếu, trạng thái, nút "Đang xử lý" và "Đã xong" (PATCH `/api/seller/assistant/tickets/[id]`), liên kết "Mở Tin nhắn" tới `/seller/chat`.
- Trạng thái phiếu hiện bằng chữ: open/connected là "Chờ cửa hàng trả lời", queued_offline là "Chờ ngoài giờ", in_progress là "Đang xử lý", resolved là "Đã xong", closed là "Đã đóng".
- Trạng thái rỗng: "Chưa có hội thoại nào trong khoảng này."
- Mục tiêu: mở 1 hội thoại ≤ 2 click từ tab.

## 4. Tab Báo cáo AI

- Panel chuyển từ trang cũ, giữ 4 câu gợi ý và chọn kỳ.
- Hiện thêm theo `intent`:
  - `low_stock`: bảng tên, phân loại, số còn bán được, mỗi dòng có liên kết sang sản phẩm.
  - `compare`: hai cột kỳ này / kỳ trước, kèm chênh lệch.
  - `other_shop`: chỉ hiện câu trả lời, không hiện bảng số.
- Tiền định dạng VND như các trang người bán khác (số nguyên).

## 5. BFF (`web/src/app/api/seller/assistant/**`)

Theo bảng `contract.md` §5, dùng helper sẵn có (`apiRoute`, `assertSellerSession`, `gw`, `readJson`, `GatewayError` với `safeMessage`), theo mẫu `web/src/app/api/seller/chat/auto-reply/route.ts`.
- Route `work-hours`:
  - import `SELLER_AUTO_REPLY_GATEWAY_PATH` và helper đọc cấu hình từ chỗ route auto-reply đang import. **Không sửa** file của route auto-reply.
  - PUT phải đọc cấu hình hiện có rồi chỉ thay 5 trường. **Unit test:** lời chào, từ khoá, câu trả lời nhanh giữ nguyên sau PUT.
- Kiểm đầu vào ở BFF (độ dài, kiểu, giới hạn số lượng) trước khi gọi gateway.
- `tone` chỉ nhận `"formal"`/`"friendly"`.

## 6. Chữ và giao diện

- Chữ theo glossary và quyết định ở `contract.md` §1.9.
- Không viết "AI sẽ…" kiểu quảng cáo, không dùng emoji trang trí. 👍/👎 chỉ dùng để hiện đánh giá của khách.
- Không thêm component vào `components/ui`. Dùng component có sẵn (Switch, Tabs, Input, Textarea, Select, Badge, Sheet, Dialog…).
- Ở 390 px không tràn ngang. Thanh lưu không che ô nhập. Đủ nhãn cho trình đọc màn hình.

## 7. Test (unit, `npm run test:unit`)

- Hàm tách lỗi `"<trường>: <lý do>"` thành ô cần tô.
- Hàm kiểm giới hạn ở client.
- Chuyển đổi dữ liệu hồ sơ giữa form và REST.
- Route `work-hours` giữ nguyên trường khác.
- Ánh xạ trạng thái phiếu sang chữ.

## Lệnh kiểm

Như `contract.md` §7 phần B (`NEXT_DIST_DIR=.next-r2b`). Báo cáo vào `report-b.md`, kèm danh sách route và file đã sửa.
