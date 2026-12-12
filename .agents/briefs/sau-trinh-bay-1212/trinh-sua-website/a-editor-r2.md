# Swarm A, đợt 2: sửa theo review đợt 1, rồi U2 (nối), U5, U6, U7

Vẫn theo `common.md`. Được sửa như đợt 1, cộng thêm `web/src/features/seller/site/SitePreviewContent.tsx` (chỉ cho mục R3).

Swarm B có thể vẫn đang sửa `SitePreviewFrame.tsx`, `SectionEditorPanel.tsx`, `SiteNavigationEditor.tsx`, `TemplateGalleryTab.tsx`, `siteError.ts` và `SiteDraftPreviewClient.tsx`. Không sửa các file đó. Lỗi tsc phát sinh ở đó chỉ ghi vào báo cáo.

## Phần R: sửa theo review đợt 1 (làm trước)

### R1. Cửa hàng chưa có website bị hỏi khi rời trang dù chưa sửa gì

**Hiện trạng:** `isDraftDirty(null, …)` trả `true`. Vì vậy với người bán mới (chưa có website):

- `beforeunload` và hộp "Bạn có thay đổi chưa lưu" bật ngay khi mở trang;
- chỉ xem tab Mẫu rồi bấm thanh bên cũng bị chặn.

Đây là lỗi trong brief đợt 1 của manager, không phải lỗi của swarm.

**Cần làm:**

- Giữ `dirty` như hiện tại cho huy hiệu "Bản nháp chưa lưu" và nút Lưu nháp.
- Thêm `hasUnsavedEdits = isDraftDirty(savedDraft ?? initialDraft, current)`, trong đó `initialDraft` là bản chụp lúc mount (dùng `useState` với hàm khởi tạo hoặc `useRef`).
- `beforeunload`, chặn liên kết và nút "Bỏ thay đổi" dùng `hasUnsavedEdits`.
- "Bỏ thay đổi" khi chưa có website thì đưa về `initialDraft`.

**Test:** chưa có website và chưa sửa gì thì không chặn; sửa một trường thì chặn.

### R2. Liên kết cùng trang khác query bị chặn nhầm

**Hiện trạng:** thanh bên Kênh Người Bán có `/seller/site?tab=navigation` và `/seller/site?tab=seo` (`web/src/features/seller/shell/sellerNav.ts:59-60`, `:260-266`).

- Bấm khi `dirty` thì hiện hộp "Rời trang". Đồng ý thì `handleConfirmLeave` còn đặt `config` về bản đã lưu.
- Thực tế đổi query trên cùng `pathname` không làm mất state client. Next giữ component và chỉ đổi `initialTab`.

**Cần làm:**

- `resolveNavigationInterceptTarget` bỏ qua mọi liên kết cùng `pathname`, bất kể query hay hash khác.
- Xóa nhánh đặt lại `config` trong `handleConfirmLeave`.
- Sửa test cho khớp.
- Thêm ca: `/seller/site?tab=seo` từ `/seller/site?tab=customize` thì không chặn.

### R3. Còn mã giảm giá mẫu trong xem trước giỏ hàng

**Hiện trạng:** `SitePreviewContent.tsx:140` có `{vouchers[0]?.code || "SHOP30K"}`.

**Cần làm:**

- Không có mã thì ẩn dòng "Mã giảm giá cửa hàng".
- Tìm trong `SitePreviewContent.tsx` còn chữ hay số mẫu nào khác thì xử lý cùng cách và ghi vào báo cáo.

**Test:** test hiện có của file (nếu có) hoặc kiểm bằng `rg` và ghi lại lệnh.

## Phần U: đợt 2

### U2 (nối): bấm vào khối trong xem trước để chọn

`SitePreviewFrame` có 3 prop mới theo hợp đồng trong `common.md`: `selectableSectionIds`, `selectedSectionId`, `onSelectSection`. Swarm B đang làm phía khung.

Ở khung xem trước tab Tùy chỉnh (`<SitePreviewFrame` đầu tiên, khoảng `:2290`):

- truyền id các khối của trang đang xem (`getPageSections(config, previewPage)`);
- truyền `selectedSectionId`.

Khi `onSelectSection(id)`:

- nếu `previewPage` là trang có khối thì đặt `sectionPageKey = previewPage`;
- đặt `selectedSectionId = id`;
- mở accordion `"sections"` (thêm vào `openAccordions` nếu chưa có);
- cuộn bảng sửa khối vào tầm nhìn bằng `scrollIntoView({ block: "nearest" })`. Ở 390 px bảng sửa nằm trên khung xem trước, nên phải cuộn lên được.

Không truyền prop này cho khung xem trước của tab Điều hướng.

### U5: hoàn tác và làm lại

**Cần làm:**

1. File mới `editorHistory.ts`, reducer thuần:
   - `past` / `present` / `future`, giới hạn 50 bước;
   - `push(state, next, { coalesceKey, now })`: cùng `coalesceKey` trong 800 ms thì gộp vào một bước, để gõ chữ liên tục không thành hàng chục bước;
   - `undo`, `redo`, `reset(present)`.

   Trạng thái là `config` (không gồm `subdomain`).
2. Mọi thay đổi `config` từ người bán đi qua history. Đơn giản nhất là bọc chỗ `setConfig` của các handler.
3. `reset` history khi thay toàn bộ cấu hình từ server: áp dụng mẫu, hoàn tác đổi mẫu, khôi phục phiên bản, "Bỏ thay đổi". Lưu nháp và xuất bản thì **không** reset.
4. Hai nút biểu tượng "Hoàn tác" và "Làm lại" ở hàng nút đầu editor:
   - có `aria-label` và tooltip ghi phím tắt;
   - mờ khi không còn bước.
5. Phím tắt:
   - ⌘Z / Ctrl+Z là hoàn tác;
   - ⌘⇧Z / Ctrl+Shift+Z / Ctrl+Y là làm lại;
   - **bỏ qua** khi tiêu điểm đang ở `input`, `textarea`, `select` hoặc `[contenteditable]`, để trình duyệt tự hoàn tác chữ;
   - bỏ qua khi đang mở dialog.
6. Xóa khối thì hiện toast "Đã xóa khối <tên>." có nút "Hoàn tác". Bấm thì gọi `undo`.

Vì `dirty` suy ra từ bản đã lưu, hoàn tác hết thì cờ tự tắt. Kiểm điều này bằng test.

**Test** `editorHistory.test.mjs`:

- push, undo, redo;
- push sau khi undo thì xóa `future`;
- gộp theo `coalesceKey` trong 800 ms, khác key hoặc quá 800 ms thì tách bước;
- giới hạn 50;
- `reset`.

Kèm một test hàm quyết định có bỏ qua phím tắt không, nhận tên thẻ và `isContentEditable`.

### U6: kéo thả và menu "…" cho từng khối

Danh sách khối là các hàng trong accordion `"sections"`, có nút mũi tên ở khoảng `:2197`.

1. Hàm thuần mới, đặt trong `editorHistory.ts` hoặc `sectionListOps.ts`, có test:
   - `moveSection(list, from, to)`;
   - `insertSectionAt(list, index, section)`;
   - giữ nguyên mảng khi chỉ số sai.
2. Kéo thả HTML5, không thêm thư viện:
   - mỗi hàng có tay nắm `GripVertical` (`draggable`);
   - khi kéo qua thì hiện vạch chèn bằng màu token;
   - thả thì gọi `moveSection`.

   Trên màn cảm ứng HTML5 DnD không chạy, nên **giữ** nút lên/xuống hiện có.
3. Mỗi hàng có nút "…" (`DropdownMenu`, `aria-label="Thao tác khối <tên>"`) gồm:
   - Lên đầu;
   - Xuống cuối;
   - Thêm khối phía trên;
   - Thêm khối phía dưới;
   - Ẩn hoặc Hiện khối, nếu loại khối có cờ hiển thị;
   - Xóa khối.

   Mục nào không áp dụng (đã ở đầu hoặc cuối) thì `disabled`.
4. "Thêm khối phía trên/dưới" mở bộ chọn khối U7, chèn đúng vị trí đó.

### U7: bộ chọn khối có hình minh họa

**Hiện trạng:** thêm khối hiện chọn loại trong một `Select` rồi bấm nút. Tìm quanh `handleAddSection` (`:576`) và `newSectionType`.

**Cần làm:**

1. Component mới `AddSectionPicker.tsx`:
   - `Dialog` có lưới thẻ, 2 cột ở 390 px, 3 cột từ `md`;
   - mỗi loại trong `SECTION_V2_TYPE_META` (7 loại) là một thẻ gồm tên, một dòng mô tả ngắn, và hình phác bằng CSS: vài `div` dùng token `bg-muted`, `bg-border`, `rounded-sm`… để gợi bố cục, không dùng ảnh hay SVG ngoài;
   - bấm thẻ thì thêm khối và đóng hộp.
2. Vị trí chèn:
   - từ nút "Thêm khối" chung thì chèn **ngay sau khối đang chọn**, hoặc cuối danh sách nếu chưa chọn;
   - từ menu "…" thì chèn phía trên hoặc dưới khối đó.

   Sau khi chèn, chọn khối mới và cuộn bảng sửa tới nó.
3. Giữ đúng giới hạn hiện có: `activePageMeta.maxSections`, `MAX_TOTAL_SECTIONS`, và loại khối được phép theo trang nếu `activePageMeta` hay validator có quy định. Loại không thêm được thì thẻ mờ, kèm lý do ngắn.
4. Bỏ `Select` cũ và `newSectionType` nếu không còn dùng.

**Test:** hàm tính vị trí chèn (chọn khối giữa thì chèn sau nó; chưa chọn thì chèn cuối), có thể đặt trong `sectionListOps.ts`.

## Đích số lần bấm (manager đo trên trình duyệt)

- **Thêm, ẩn và chuyển một khối: ≤ 7 lần bấm.**
  - Thêm khối ảnh sau khối đang chọn: Thêm khối, rồi chọn thẻ.
  - Ẩn: "…", rồi Ẩn.
  - Chuyển lên đầu: "…", rồi Lên đầu.
- **Hoàn tác:** ⌘Z ngoài ô nhập, hoặc nút Hoàn tác.

## Báo cáo

Theo mẫu `common.md`, gồm R1–R3 và U2, U5, U6, U7. Thêm 1 dòng cho mỗi file đã đổi.
