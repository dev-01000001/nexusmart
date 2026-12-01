# Task 3 — Dữ liệu + ảnh, lượt 2 (du-lieu-chuan, đợt A3)

Tiếp phiên lượt 1 của bạn. Đọc lại `.agents/briefs/du-lieu-chuan/plan.md` (đã sửa 01/12: mục "Hợp đồng dữ liệu" — file shop có thêm
`vouchers`, `activity.json` bỏ `shop_vouchers`; không dùng mẫu `craft-atelier`).

Thí điểm shop gốm đã chạy thật trên dev và ĐẠT: 14 SP duyệt, ảnh `/media/shops/<id>/…`, site 0 ảnh hỏng, không sót chữ/ảnh xưởng dệt,
0 SP bị từ khoá cấm gắn cờ. Giữ đúng chất lượng đó.

Việc lượt 2:
1. `npx prettier --write web/scripts/check-data.mjs web/scripts/check-data.test.mjs` (HEAD sạch prettier, lượt 1 làm lệch).
2. 9 shop còn lại theo bảng design §6.4 (được đổi tên/món theo ảnh tìm được), mỗi shop 8–16 SP, 2 bộ sưu tập, 1–3 voucher SHOP,
   site đủ chữ/ảnh riêng dùng 7 mẫu (trừ `craft-atelier`, trải đều, mẫu của shop gốm đã là `editorial`). Thêm `vouchers` cho shop gốm.
3. `tools/seed/data/activity.json`: ~20 buyer ở ≥ 10 tỉnh (địa chỉ khớp đơn vị hành chính mới), 60–80 đơn trên ≥ 10 shop phủ mọi
   `target_status`, có đơn dùng voucher SHOP, đánh giá 1–5 sao nghiêng 4–5 có cả chê (không ảnh), 1–3 chat/shop, 3–6 `moderation_products`
   (PENDING/REJECTED kèm lý do/HIDDEN; dùng ảnh cache sẵn có của shop đó).
4. `check:data` thêm: voucher (mã duy nhất kể cả `web/src/data/vouchers.ts`, PERCENT 1..90, FIXED nguyên > 0, `min_order_vnd` ≥ 0);
   mọi cặp tỉnh/phường trong file shop + activity tồn tại trong dữ liệu hành chính 2025 mà seed dùng (xem test `resolveLocation throws on
   unknown ward` trong `tools/seed/seed.test.mjs` để biết file dữ liệu); `site.template_key` ≠ `craft-atelier` cho shop mới;
   activity tham chiếu buyer/shop/sku/voucher có thật.
5. Ảnh: như lượt 1 (Pixabay, một truy vấn mỗi SP, `isAiGenerated=false`, `isLowQuality=false`, bỏ tài khoản mang tên thương hiệu thật,
   không người nhận diện được); tổng cache ≤ 80 MB. Key trong env `PIXABAY_API_KEY`, không in/ghi.

LUẬT AN TOÀN (bắt buộc): working tree có file CHƯA commit của phiên khác (BFF web). Cấm `git stash|checkout|restore|reset|clean|add|commit`;
cấm formatter/sinh mã toàn repo (chỉ `prettier --write` đúng 2 file ở mục 1); cấm `make up|seed|e2e|e2e-web`, `nm-mac`, `docker`.
Chỉ sửa/tạo: `tools/seed/data/**`, `tools/seed/fetch-images.mjs`, `web/scripts/check-data.mjs`, `web/scripts/check-data.test.mjs`.
Test/lint đỏ ở file khác → báo lại.

Kiểm: `node tools/seed/fetch-images.mjs` (mọi khoá có file), `cd web && npm run check:data && npm run test:unit && npm run lint`,
`npx prettier --check scripts/check-data.mjs scripts/check-data.test.mjs`.

Báo cáo cuối (tiếng Việt, ngắn): bảng 10 shop (tên, ngành, tỉnh, mẫu site, số SP/ảnh/voucher); tổng MB; phân bố `target_status`;
món đổi so với design và vì sao; output các lệnh kiểm.
