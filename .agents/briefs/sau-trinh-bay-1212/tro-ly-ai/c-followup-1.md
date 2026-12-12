# Swarm C — sửa tiếp 1 (bảo mật v-09, v-10; chủ dự án chọn phương án 12/12)

Đọc `contract.md` §10 trước. Chỉ sửa file thuộc C (bảng sở hữu §6). Ghi kết quả vào `report-c.md` mục "Sửa tiếp 1".

1. **Bỏ tự xác nhận thêm vào giỏ bằng chữ** (`web/src/features/assistant/buyerChatRequest.ts`):
   - xoá `confirmedByText`, `isAffirmativeCartConfirmation`, `hasPendingCartConfirmation` cùng các regex của chúng nếu không còn nơi nào dùng;
   - bỏ trường `confirmed` khỏi `BuyerAssistantChatPayload`, `parseAssistantChatRequest` và BFF `web/src/app/api/assistant/chat/route.ts`. Body có `confirmed` thì bỏ qua, không lỗi.
   Nút "Thêm vào giỏ hàng" trên thẻ giữ nguyên, đây là cách xác nhận duy nhất. Sửa hoặc xoá test cũ tương ứng.
2. **Nút chuyển nhân viên từ đề nghị của trợ lý** (`SiteAssistantWidget.tsx`):
   - khi tin trợ lý có `tool_result` của `handoff_to_agent` với `data.handoff_offer === true`, hiện dưới tin đó nút "Chuyển cho nhân viên cửa hàng";
   - bấm nút gọi đúng `handleHandoff` (luồng của nút "Gặp nhân viên");
   - sau khi chuyển xong, nút khoá và hiện câu "Đã chuyển cho nhân viên cửa hàng (phiếu #HT-…). Cửa hàng sẽ trả lời bạn trong mục Tin nhắn.";
   - chưa đăng nhập thì như nút "Gặp nhân viên" hiện nay (gợi ý đăng nhập);
   - ở `mode="preview"`: nút hiện nhưng khoá, kèm chú thích "Chỉ hoạt động trên website cửa hàng.".
   Bỏ phần đọc `ticket_code`/`status` từ `tool_result` của `handoff_to_agent` nếu chỉ phục vụ luồng tự chuyển cũ.
3. **BFF handoff** (`web/src/app/api/assistant/handoff/route.ts`): giữ `reason` tối đa 500 ký tự; câu lỗi dùng "nhân viên cửa hàng" (glossary).
4. **Test đơn vị:**
   - payload chat không bao giờ có `confirmed`, kể cả khi khách gõ "có" lúc có thẻ chờ;
   - `tool_result` `handoff_offer` sinh nút, bấm nút gọi `/api/assistant/handoff` đúng một lần;
   - preview thì nút khoá.
5. Chạy trong `web/`: `npm run lint`, `npm run format:check`, `npm run test:unit`, `npm run check:data`, `NEXT_DIST_DIR=.next-r2c npm run build`. Không hoàn nguyên `web/tsconfig.json`.
