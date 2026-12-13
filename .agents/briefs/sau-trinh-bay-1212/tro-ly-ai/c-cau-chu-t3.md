# Câu chữ tàu 3: các màn Trợ lý AI (người bán và người mua)

Worktree `/Users/Apple/Document/nexusmart-tro-ly-ai`, nhánh **`feat/r2-tro-ly-ai-t3`** (từ `9427dc9a`). Không commit. Ghi báo cáo vào `report-c.md`, mục "Câu chữ tàu 3".

## Nguồn

`.agents/briefs/sau-trinh-bay-1212/tro-ly-ai/cau-chu-soat-tau-3.md` là bản rà của phiên 5 trên commit `1e394abd`. File của phiên 2 ở `9427dc9a` giống hệt bản đó, nên số dòng trong tài liệu khớp với code. Chuẩn: `.agents/briefs/thuat-ngu-chuan/glossary.md` và `docs/research/cau-chu/giong-van.md`.

**Đọc mục 0 trước.** Mục này quyết định thứ tự ưu tiên, chốt 13 mục "Cần quyết" và câu của hộp xác nhận rời trang. Khi mục 0 khác với bảng 1, 2 hay mục 3 thì làm theo mục 0.

## Việc cần làm

1. **P1:** sửa mọi dòng trong bảng mục 1 (người bán, luật 1b) và mục 2 (người mua, luật 1a), trừ các dòng P3.
   - Phía người bán bỏ "bạn": chủ thể là "cửa hàng", người mua gọi là "khách hàng".
   - Thuật ngữ:
     - "size" → "kích cỡ";
     - "phân loại" → "biến thể" (phía người bán);
     - "cuộc trò chuyện" → "hội thoại";
     - "yêu cầu hỗ trợ" → "phiếu hỗ trợ";
     - "chuyển nhân viên" → "chuyển cho nhân viên cửa hàng";
     - "HSD" → "hạn sử dụng";
     - "Quản trị sàn" → "Quản trị nền tảng".
   - Bỏ chuỗi `Asia/Ho_Chi_Minh` khỏi mọi chữ hiện ra màn hình.
   - Hộp xác nhận rời trang (`SellerAssistantClient.tsx:210-217`): tiêu đề "Rời khỏi mục Cài đặt?", nút chính "Rời khỏi", nút phụ "Hủy".
   - Các nút "Đang xử lý" / "Đã xong" và định dạng ngày giờ trong danh sách hội thoại: làm theo bảng (ngày giờ dạng "14:35, 12/12/2026").
2. **13 mục "Cần quyết":** làm đúng như mục 0 đã chốt. Một số điểm đáng chú ý:
   - Nút chuyển người: "Chuyển cho nhân viên", cả ở nút trong câu trả lời lẫn nút trên thanh tiêu đề; câu mô tả vẫn viết đủ "chuyển cho nhân viên cửa hàng".
   - Bỏ emoji khỏi chuỗi; icon có `aria-hidden`.
   - "hộp thư" → "mục Tin nhắn".
   - Số giới hạn ký tự bọc `formatInt(...)`.
   - aria-label: "Trợ lý AI".
3. **P3** (danh sách ở mục 0): chỉ bắt buộc bỏ chữ kỹ thuật ("chuỗi ký tự", "số nguyên", "giá trị đúng hoặc sai", "Vai trò tin nhắn", `Asia/Ho_Chi_Minh`) và đổi "cuộc trò chuyện" thành "hội thoại". Thêm "Vui lòng…" là tùy chọn.
4. **Giữ nguyên:**
   - câu mẫu mức "Thân thiện" ở `assistantHelpers.ts:187` (giữ "nhé", ngoại lệ đã duyệt);
   - danh sách từ khoá nhận diện đầu vào ở `assistantTypes.ts:321-362`;
   - giao thức tiền tố `<field>: ` trong lỗi kiểm dữ liệu phía người bán (xem lưu ý ở mục 0).
5. **Test:** test nào so câu cũ thì đổi kỳ vọng theo câu mới. Tìm bằng `rg` trong:
   - `web/src`;
   - `tests/e2e-web`;
   - `tests/ui-flows`.

   Không nới test theo kiểu bỏ bớt kiểm tra.

## Không làm

- Không sửa bảng "Câu lỗi rút tiền". File đó (`payouts/insufficientBalance.ts`) thuộc phiên 3.
- Không sửa `web/src/lib/server/errors.ts` (phiên 5 sở hữu phần câu chữ).
- Không sửa backend `services/`. Nếu một câu được đổi cũng xuất hiện nguyên văn ở `services/assistant` (ví dụ câu báo đã chuyển phiếu, câu giới hạn hội thoại), chỉ liệt kê `file:dòng` trong báo cáo, không sửa.
- Không đổi logic, chỉ đổi chữ (và `formatInt`, `aria-hidden` theo mục 0).

## Lệnh kiểm phải xanh

```bash
cd web && npm run lint && npm run format:check && npx tsc --noEmit -p . && npm run test:unit && npm run check:data
cd tests/e2e-web && node --check *.mjs 2>/dev/null || true   # nếu có sửa test e2e-web
```

Không chạy `npm run build`, `make e2e-web`, `make up|seed|e2e`.

Báo cáo:
- số dòng đã sửa theo từng file;
- các dòng không sửa được và lý do;
- câu trùng ở backend (`file:dòng`);
- test đã đổi kỳ vọng;
- output lệnh kiểm.
