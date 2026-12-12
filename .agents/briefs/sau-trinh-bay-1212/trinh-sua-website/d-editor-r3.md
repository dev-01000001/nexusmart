# Swarm A, đợt 3: nút "Hoàn tác" trên thông báo xóa khối hoàn tác nhầm bước

Đọc `common.md` cùng thư mục trước. Luật ở đó vẫn áp dụng.

## Lỗi U5-T1 (phát hiện khi nghiệm thu trên trình duyệt)

Cách tái hiện, đã chạy thật ở 1440 px:

1. Ở "Khối & thành phần", bấm "…" trên một khối, chọn "Xóa khối". Thông báo "Đã xóa khối … / Hoàn tác" hiện trong 8 giây.
2. Trong 8 giây đó, làm một thao tác khác, ví dụ "…" trên khối khác rồi "Xuống cuối".
3. Bấm "Hoàn tác" trên thông báo xóa.

Kết quả hiện tại: thao tác "Xuống cuối" bị hoàn tác, còn khối đã xóa vẫn mất. Sau đó `setSelectedSectionId(id)` chọn một khối không còn tồn tại.

Nguyên nhân: `SellerSiteEditorClient.tsx` (khoảng :828–837), hành động của thông báo gọi `dispatchHistory({ type: "undo" })`. Lệnh này hoàn tác bước mới nhất, bất kể bước đó có phải lần xóa hay không.

## Cách sửa (đã chốt)

1. `web/src/features/seller/site/editorHistory.ts`:
   - Thêm `presentTag: string | null` vào `EditorHistoryState`. `createEditorHistory` và `resetHistory` đặt giá trị này là `null`.
   - `pushHistory`: `opts` nhận thêm `tag?: string`.
     - Lần push mới (không gộp) đặt `presentTag = opts.tag ?? null`.
     - Lần push gộp (coalesce) đặt `presentTag = null`.
     - Push bị bỏ qua vì `Object.is` giữ nguyên state.
   - `undoHistory` và `redoHistory` đặt `presentTag = null`. `replaceHistoryPresent` giữ nguyên `presentTag`, vì lưu nháp không phải một bước mới.
   - Reducer nhận thêm action `{ type: "undoIfTag"; tag: string }`:
     - nếu `state.presentTag === tag` thì trả `undoHistory(state)`;
     - nếu không thì trả `state` không đổi.
   - Action `push` của reducer chuyển `tag` xuống `pushHistory`.
2. `web/src/features/seller/site/SellerSiteEditorClient.tsx`:
   - `pushConfig` và `updateActivePageSections` nhận thêm tham số tùy chọn `tag`.
   - `handleDeleteSection`:
     - tạo `const tag = \`delete:${id}:${Date.now()}\``, rồi push lần xóa với tag đó;
     - hành động "Hoàn tác" của thông báo phải kiểm tag trước khi đổi gì:
       - còn khớp: `dispatchHistory({ type: "undoIfTag", tag })`, rồi mới `setSelectedSectionId(id)`;
       - không khớp: không hoàn tác, không đổi khối đang chọn, hiện thông báo "Không hoàn tác được vì bạn đã sửa thêm sau khi xóa khối. Dùng nút Hoàn tác trên thanh công cụ để quay lại từng bước.";
     - để biết tag còn khớp lúc bấm, giữ một `ref` theo `configHistory.presentTag` mới nhất, cập nhật trong render hoặc `useEffect`.
   - Không đổi thời lượng thông báo (8 giây). Không đổi nút Hoàn tác/Làm lại trên thanh công cụ.

## Được sửa

- `web/src/features/seller/site/editorHistory.ts`
- `web/src/features/seller/site/editorHistory.test.mjs`
- `web/src/features/seller/site/SellerSiteEditorClient.tsx` (chỉ các chỗ nêu trên)

## Test bắt buộc (trong `editorHistory.test.mjs`)

1. Push với tag `t1`, rồi `undoIfTag t1`: quay về trạng thái trước lần push.
2. Push với tag `t1`, push thêm một bước không tag, rồi `undoIfTag t1`: state không đổi.
3. Push với tag `t1`, `undo`, `redo`, rồi `undoIfTag t1`: state không đổi, vì sau undo/redo tag đã bị xóa.
4. Push với tag `t1`, `replacePresent`, rồi `undoIfTag t1`: vẫn hoàn tác được, vì lưu nháp không làm mất tag.

Ghi rõ test 2 fail trên code cũ như thế nào. Code cũ không có `undoIfTag`, nên hãy viết lại kịch bản bằng `undo` thường để thấy bước sai bị hoàn tác.

## Lệnh kiểm

Theo `common.md`, chạy trên đúng 3 file trên. Lần cuối chạy `npx tsc --noEmit -p .`.
