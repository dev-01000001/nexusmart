# VAT – worker web

Làm Task 3 và Task 4 trong `docs/superpowers/plans/2026-12-23-vat-config.md`. Đọc hết plan đó và `docs/superpowers/specs/2026-12-23-vat-config-design.md` trước, gồm Global Constraints, Hợp đồng dùng chung và Review Focus. Hợp đồng đã chốt: không đổi tên trường, đường dẫn hay kiểu dữ liệu. Thấy hợp đồng sai thì dừng và báo.

- **Được sửa:** `web/`.
- **Cấm sửa:** mọi thứ ngoài `web/`. Backend do worker khác viết song song; dựa vào hợp đồng JSON trong plan, đừng chờ. Không đụng `bao-cao-do-an/`.
- **Không:** commit, stash, checkout, reset git; chạy `make up|seed|e2e|e2e-web|test-db`; đụng container; tạo subagent.
- Theo mẫu có sẵn của phí thanh toán (`fees/payment`, `AdminFeesPanel.tsx`), trừ chỗ plan nói khác. Diff nhỏ nhất đạt yêu cầu, không refactor ngoài phạm vi.
- Viết test trước.

**Lệnh phải xanh:** trong `web/`: `npm run lint`, `npm run format:check`, `npm run test:unit`, `npm run check:data`, `NEXT_DIST_DIR=.next-vat npm run build` (xong thì hoàn nguyên `web/tsconfig.json` và xóa `.next-vat`). Đọc `web/CLAUDE.md` và skill `design-system`. Không chạy `next dev` nền.

**Báo cáo cuối:** file đã đổi, kết quả thật của từng lệnh, test bị skip, phần chưa xong hoặc còn nghi ngờ.
