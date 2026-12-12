# Swarm B — UI/UX và logic widget Trợ lý AI trên site cửa hàng (`web/`)

Đọc trước: `.agents/briefs/tro-ly-chat/contract.md` (bắt buộc), `web/CLAUDE.md`, `.agents/briefs/ui-unify/contract.md` (thang chữ, bo góc,
token), skill `design-system`, `frontend-design`. Chỉ sửa thư mục được giao ở mục H5 của contract.

File chính: `web/src/features/assistant/SiteAssistantWidget.tsx` (1.3k dòng), `assistantTypes.ts`, `assistantMarkdown.ts`,
`buyerChatRequest.ts`, `assistant.test.mjs`, `web/src/features/site/SiteSupportDock.tsx`, `web/src/app/api/assistant/chat/route.ts`.

## Việc cần làm

### Logic

1. **Ngữ cảnh trang (H1)**: `SiteSupportDock` tính `page` từ `useSitePathname()` theo bảng H1 (hàm thuần trong `features/assistant`, có unit
   test), truyền cho widget; widget gửi `page` trong mỗi yêu cầu chat. `parseAssistantChatRequest` kiểm `page` theo H1 (enum lạ → `other`, slug
   sai → bỏ), route BFF chuyển `page` lên gateway.
2. **Thẻ mã giảm giá (H3)**: `extractToolCardData` đọc `list_vouchers` → `vouchers` trên tin nhắn; render thẻ; "Áp dụng" gọi
   `/api/vouchers/validate` rồi `setSelectedVoucher`; trạng thái "Đang áp dụng"/"Bỏ chọn" theo `selectedVoucherId`. Dùng lại
   `formatVoucherHeadline` từ `@/features/commerce/cartEnrich` (import thẳng file) và `formatVnd`. `getToolActivityLabel("list_vouchers")` →
   "Đang kiểm tra mã giảm giá của cửa hàng...".
3. **Bỏ code chết**: `productContext` không còn nguồn nào truyền vào widget trợ lý. Bỏ dải "Đang xem" và nhánh gợi ý theo `productContext`,
   thay bằng gợi ý theo `page.kind` (mục 9). Lý do chuyển nhân viên dùng `page.kind`.
4. **Thử lại khi lỗi**: hộp lỗi trong tin nhắn bỏ link "Gặp nhân viên cửa hàng", thay bằng nút "Thử lại" gửi lại câu hỏi gần nhất của khách
   (không tạo lại tin nhắn người dùng trùng lặp).

### UI/UX

5. **Một lối "Gặp nhân viên"**: chỉ giữ nút ở header. Bỏ hàng footer "Gợi ý theo dữ liệu cửa hàng | Gặp nhân viên" và dòng "Đang trả lời...".
6. **Ô nhập**: textarea tự giãn bằng `field-sizing-content` (tối đa `max-h-32`), placeholder ngắn vừa một dòng ở 390 px (ví dụ "Nhập câu
   hỏi…"), không khoá khi đang trả lời (chỉ chặn gửi). Khi đang trả lời, nút gửi đổi thành nút dừng (icon `Square`,
   `aria-label="Dừng trả lời"`).
7. **Mobile < 640 px**: khung trợ lý là sheet toàn chiều ngang neo đáy, cao gần hết màn hình (chừa header site), góc trên `rounded-t-xl`;
   nút mở dock ẩn khi khung đang mở (đóng bằng nút X ở header khung). Desktop giữ thẻ nổi `w-96`, cao tối đa khoảng 560 px và không vượt
   viewport. Không dùng `rounded-none`, `text-[..]`, `rounded-[..]`.
8. **Tin nhắn**:
   - Trợ lý: nền `bg-muted`, không viền; người dùng: `bg-primary`. Thẻ sản phẩm/đơn/mã/xác nhận giỏ bên trong: `bg-card border rounded-xl`.
   - Đang chờ token đầu: 3 chấm nhấp nháy (`motion-safe:`), kèm `sr-only` "Trợ lý đang trả lời". Trạng thái tool giữ dạng chữ nhỏ.
   - Nút đánh giá: chỉ icon `ThumbsUp`/`ThumbsDown`, `aria-label` "Câu trả lời hữu ích"/"Câu trả lời chưa đúng", vùng chạm ≥ 40 px trên mobile;
     gửi xong hiện "Cảm ơn phản hồi của bạn." nhỏ.
   - Nguồn: một dòng "Nguồn:" + các link (dùng `cit.href` đã lọc an toàn như link markdown), cách nhau " · ", bỏ trùng; bỏ nguồn mà nội dung
     đã có link cùng `href`; không còn nguồn nào thì không render khối.
9. **Gợi ý mở đầu theo trang** (chỉ khi chưa có tin nhắn):
   - `cart`, `checkout`: "Mã giảm giá đang có", "Phí vận chuyển", "Chính sách đổi trả".
   - `product`: "Tư vấn phân loại sản phẩm này", "Sản phẩm này còn hàng không?", "Chính sách đổi trả".
   - `orders`: "Kiểm tra đơn gần nhất", "Cách yêu cầu trả hàng/hoàn tiền".
   - Còn lại: giữ bộ hiện tại.
10. **Markdown** (`assistantMarkdown.ts`): render đúng tiêu đề `#`–`######` (thành đoạn `font-semibold text-sm`, không chữ to), đường kẻ
    `---`/`***`/`___` (bỏ hoặc vạch mảnh), trích khối `>` (đoạn có viền trái `border-l-2 pl-3 text-muted-foreground`), danh sách đánh số, bảng
    GFM (`<table>` `text-xs`, bọc `overflow-x-auto`, hàng tiêu đề đậm, nhận dòng phân cách `|---|`). Vẫn giữ lọc link an toàn và bỏ UUID.
    Unit test cho từng loại, gồm đúng đoạn văn thật trong contract (`### 🔗 …`, `---`, `> **Lưu ý:** …`, bảng `| **Phương thức thanh toán** | COD |`).
11. **Tự cuộn**: chỉ bám đáy khi người dùng đang cách đáy ≤ 80 px; khi khách gửi câu mới thì luôn cuộn xuống đáy.
12. **E2E web**: cập nhật `tests/e2e-web/06_search_chat_assistant.test.mjs` nếu đang bám vào chữ/nút đã bỏ; thêm kiểm tra BFF nhận `page` hợp lệ,
    hạ `page` lạ thành `other`.

Giữ nguyên: luồng xác nhận thêm giỏ, chuyển nhân viên, đánh giá (chỉ đổi giao diện), cô lập tenant theo Host, ngân sách First Load JS trang
chủ site và PDP ≤ 296 kB (widget vẫn nạp `next/dynamic`).

## Lệnh phải xanh trước khi báo xong (trong `web/`)

```bash
npm run lint && npm run format:check && npm run test:unit && npm run check:data
NEXT_DIST_DIR=.next-trolychat npm run build   # rồi hoàn nguyên web/tsconfig.json nếu bị sửa
```

Ghi First Load JS của `/s/[host]` và `/s/[host]/products/[slug]` từ output build.

## Báo cáo

Ghi `.agents/briefs/tro-ly-chat/report-b.md`: file đã sửa, test mới (tên), kết quả từng lệnh (dòng tổng kết), số First Load JS, phần chưa
làm và mọi chỗ cần sửa ngoài phạm vi. Không commit.
