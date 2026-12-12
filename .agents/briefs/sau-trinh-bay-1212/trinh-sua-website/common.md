# Trình sửa website cửa hàng, bước một: luật chung cho swarm A (editor) và B (bảng cài đặt, khung xem trước)

Đọc trước:

- `AGENTS.md`, `web/CLAUDE.md` và skill `design-system`;
- skill `ponytail`: lời giải đơn giản nhất mà đúng;
- `docs/research/trinh-sua-website/hien-trang.md`, mục "Lỗi" B1–B6: nguyên nhân và file:dòng đã xác định;
- `docs/research/trinh-sua-website/de-xuat.md`, mục 1 và 2: đề xuất và tiêu chí nghiệm thu của từng mã.

Chữ hiển thị cho người bán theo glossary mới nhất: `git show feat/r2-cau-chu:.agents/briefs/thuat-ngu-chuan/glossary.md`. Câu báo lỗi theo `git show feat/r2-cau-chu:docs/research/cau-chu/giong-van.md` §4: nói việc gì xảy ra, rồi nói cách sửa.

## Bối cảnh

- Chủ dự án đã duyệt **bước một**: sửa trong bố cục hiện tại, **giữ hợp đồng UI** (`.agents/briefs/ui-unify/contract.md`). Chưa làm bố cục 3 cột.
- Hai swarm chạy **cùng lúc** trên **cùng worktree** `/Users/Apple/Document/nexusmart-trinh-sua-website` (nhánh `feat/r2-trinh-sua-website`). Mọi đường dẫn tính từ gốc worktree. **Không** sửa gì ở `/Users/Apple/Document/nexusmart` (cây chính, phiên khác đang dùng).
- Mỗi mục có mã: lỗi là `B…`, cải tiến là `U…`. Quyết định thiết kế đã chốt trong brief riêng. Làm đúng quyết định đó, không tự đổi hướng.

## Hợp đồng giữa hai swarm (đã chốt, không đổi)

1. **`SitePreviewFrame`** (`web/src/features/seller/site/SitePreviewFrame.tsx`, swarm B sửa) thêm 3 prop tùy chọn:

   ```ts
   selectableSectionIds?: readonly string[];
   selectedSectionId?: string | null;
   onSelectSection?: (sectionId: string) => void;
   ```

   Không truyền 3 prop này thì khung chạy y như hiện nay. Swarm A **chưa nối** 3 prop này ở đợt này. A nối ở đợt sau, khi B đã xong.
2. **`SectionEditorPanel`**, **`SiteNavigationEditor`**, **`TemplateGalleryTab`** giữ nguyên props. Swarm B chỉ sửa bên trong.
3. **`resolveSiteErrorMessage`** (`siteError.ts`) giữ tên và kiểu trả về. Swarm B có thể thêm tham số **tùy chọn** thứ hai. Lời gọi cũ (kể cả `app/api/admin/sites/[id]/suspend/route.ts`) phải chạy như cũ.

## Luật cứng

- **Phạm vi file:**
  - Chỉ sửa file trong mục "Được sửa" của brief riêng.
  - Cần đổi chỗ ngoài phạm vi thì **không sửa**, ghi vào báo cáo: file:dòng và thay đổi cần làm.
  - Đặc biệt không sửa: `web/src/features/site/**` (kể cả `SiteRenderer.tsx`, `templateValidator.ts`), `web/src/lib/server/**`, `web/src/features/seller/shell/**`, `web/src/components/**`, `services/**`, `proto/**`, `tests/**` (trừ đúng các dòng brief của bạn cho phép).
- **Cách sửa:**
  - Sửa đúng nguyên nhân gốc, diff nhỏ nhất.
  - Không refactor ngoài chỗ cần, không đổi chữ hay format ngoài chỗ cần sửa.
  - **Không thêm phụ thuộc mới.** Chỉ dùng 10 gói UI đã duyệt trong ADR-0011. Kéo thả dùng HTML5 gốc. Toast dùng `sonner`.
- **Giao diện:** dùng component sẵn có trong `web/src/components/ui/` và `web/src/components/app/`. Màu, bo góc, cỡ chữ đúng hợp đồng UI (`web/CLAUDE.md` mục "Thang chữ, bo góc, khung trang"): không hex, không `text-[..]`, không `rounded-[..]`. Nút chỉ có icon phải có `aria-label` tiếng Việt, vùng chạm ≥ 40×40 px trên điện thoại.
- **Test:**
  - Mỗi lỗi `B…` có ít nhất một test tự động rơi vào nhánh lỗi cũ: **fail trên code cũ, pass sau khi sửa**. Ghi rõ đã xác nhận điều đó bằng cách nào.
  - Logic tách thành hàm thuần trong file `.ts` để test bằng `node --test` (theo mẫu `siteEditorUtils.test.mjs`, `previewData.test.mjs` cùng thư mục).
- **Tìm code:** dùng `rg` trong worktree. Không dùng MCP `codebase-memory`, vì index của nó trỏ cây chính.
- **Cấm công cụ ghi đè hàng loạt:**
  - không `prettier --write <thư mục>`, `npm run format`, `sed -i` trên thư mục;
  - chỉ format đích danh file mình sửa: `npx prettier --write <file>`.
- **Lệnh cấm chạy:**
  - không `git add/commit/stash/checkout/reset/restore/switch`;
  - không `make …`, `docker`/`docker compose`, `npm run build`, `npm install`/`npm ci` (`node_modules` đã có);
  - không sửa `web/tsconfig.json`, `web/next-env.d.ts`.

  Manager chạy build và gate khi nghiệm thu.
- **Lệnh ngắn:** mỗi lệnh phải xong trong khoảng 2 phút; lệnh bị đẩy xuống nền thì phiên agy chết giữa chừng. Chạy test đúng file: `node --test <file>`.
- **Bảo mật giữ nguyên:**
  - dữ liệu người bán lọc theo `shop_id` lấy từ phiên;
  - BFF giữ kiểm phiên và CSRF;
  - không đưa dữ liệu của shop khác vào xem trước;
  - không chèn HTML thô.

## Lệnh kiểm phải xanh trước khi báo xong

Chạy trong `web/`, dán phần cuối output:

1. `npx eslint <các file đã sửa>`
2. `npx prettier --check <các file đã sửa>`
3. `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test <các file test đã thêm hoặc sửa>`
4. Một lần cuối: `npx tsc --noEmit -p .`. Quá 2 phút thì ghi rõ. Lỗi tsc ở file của swarm kia thì ghi lại, không sửa.
   Hai swarm chạy song song trên cùng thư mục, nên tsc và eslint có thể báo lỗi ở file swarm kia đang sửa dở. Lỗi nằm ngoài file của bạn thì chỉ ghi vào báo cáo, không sửa.

## Báo cáo cuối (bắt buộc, theo từng mã)

Ghi lần lượt:

1. Mã.
2. Nguyên nhân gốc (file:dòng).
3. File đã sửa.
4. Test đã thêm: tên, lệnh, kết quả pass, và cách xác nhận test fail trên code cũ.
5. Phần chưa làm hoặc lệch brief, kèm lý do.
6. Việc cần swarm khác hoặc manager làm.

Không khai "đã chạy" lệnh chưa chạy.
