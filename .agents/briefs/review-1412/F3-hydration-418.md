# F3: lỗi hydration React #418 chập chờn trên trang chủ website cửa hàng

**Nhánh:** `fix/review-1412`
**Worktree:** `/Users/Apple/Document/nexusmart-rv1412-fix` (`web/node_modules` đã symlink sẵn)
**Đọc trước:** `AGENTS.md`, `web/CLAUDE.md`, skill `design-system`

## Hiện tượng

F2 chạy ui-flows `templates` 8 mẫu, gặp lỗi một lần ở bước `buyer:home` sau khi người bán áp dụng và xuất bản mẫu `sport-active` (dark). Chi tiết trong `/Users/Apple/Document/nexusmart/.runs/review-1412/F2-report.md` mục 3.

- Trang lỗi: `http://kho-dai-ly-nexusmart.nexusmart.localhost:43000/`
- Lỗi `pageerror`: `Minified React error #418 ... args[]=HTML&args[]=`, nghĩa là cấu trúc HTML server render khác client, không phải lệch chữ.
- Trình duyệt chạy với `reducedMotion: "reduce"`. Máy lúc đó đang tải nặng vì nhiều build chạy song song.
- Chạy lại thì không tái hiện. Đây là cùng họ với L-08 trước đây.

## Việc cần làm

1. **Tìm nguyên nhân gốc.** Ưu tiên rà các chỗ render không tất định trên trang chủ site (SSR và client có thể ra cây khác nhau):
   - `Date.now()`, `new Date()`, `Math.random()`, `toLocale*` dùng thẳng trong render;
   - nhánh rẽ theo `window`, `localStorage`, `matchMedia` trong render;
   - so sánh thời điểm bắt đầu/kết thúc Flash Sale hay voucher ngay trong render. Khung vừa mở hoặc vừa hết giữa lúc SSR và lúc hydrate thì cây sẽ khác.

   **Nghi vấn F2 đã nêu (cần kiểm, chưa chắc đúng):**
   - `web/src/components/Reveal.tsx`: ghi thuộc tính `data-shown`, `data-counted` trước khi hydrate xong;
   - `SiteVoucherStripClient.tsx`;
   - `web/src/app/(site)/s/[host]/page.tsx`.

   Lưu ý: React 19 không ném #418 khi chỉ thừa thuộc tính.

   **Cách tái hiện được phép:** chạy `next dev` của worktree ở cổng **3411**, `NEXT_DIST_DIR=.next-f3`, `GATEWAY_URL=http://127.0.0.1:48080` (gateway của stack audit). Mở trang chủ site bằng Playwright ở chế độ khách, không đăng nhập; bản dev in đầy đủ diff hydration.
   - Playwright: `PLAYWRIGHT_MODULE=/Users/Apple/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs`.
   - Có thể giả lập thời điểm để ép lệch, ví dụ `page.clock`.
   - Không gửi request ghi dữ liệu nào vào stack.
   - Không đụng cổng 3111, 4777, 43000. Tắt `next dev` khi xong.
2. **Sửa ở gốc.** Giá trị phụ thuộc thời điểm tính một lần ở server rồi truyền xuống, hoặc chỉ đổi sau khi mount (`useEffect`). Không dùng `suppressHydrationWarning` để che lỗi.
3. **Test.** Logic thời điểm đặt trong hàm thuần, có unit test (test đỏ trước). Ghi lại bước tái hiện bằng `next dev`, kèm diff hydration trước khi sửa và kết quả sau khi sửa.

## Luật

- **Được sửa:** `web/src/features/site/**`, `web/src/components/Reveal.tsx`, `web/src/app/(site)/s/[host]/page.tsx`, cùng test mới trong cùng thư mục.
  - Không sửa file F1 đã commit: `SitePdpView.tsx`, `pdpFlashHelpers.ts`, `CartConfirmSheet.tsx`, `FlashSaleClient.tsx`.
  - Cần sửa file khác thì ghi vào báo cáo.
- **Cấm:**
  - `git commit`, `git stash`, `git checkout`;
  - docker, `make *`, chạy ui-flows trên `:43000`.
- **Kiểm tra trước khi báo xong:**

  ```bash
  cd web && npm run lint && npm run format:check && npx tsc --noEmit && npm run test:unit
  ```
- **Chữ** theo `.agents/briefs/thuat-ngu-chuan/glossary.md`. Comment viết tiếng Anh.
- **Báo cáo:** `/Users/Apple/Document/nexusmart/.runs/review-1412/F3-report.md`, gồm:
  - nguyên nhân kèm file:dòng;
  - bằng chứng tái hiện;
  - phần sửa;
  - test đỏ rồi xanh;
  - lệnh kiểm tra.

  Nếu không tìm được nguyên nhân chắc chắn thì nói thẳng như vậy, ghi các giả thuyết đã loại trừ, và không sửa đoán.
