# Task 3 — Dữ liệu + ảnh, lượt 1 (du-lieu-chuan, đợt A1)

Đọc `.agents/briefs/du-lieu-chuan/plan.md` (mục "Luật an toàn cho worker", "Global Constraints", "Hợp đồng dữ liệu", "Task 3")
và `.agents/briefs/du-lieu-chuan/design.md` §6.3–6.4. Xem cách seed hiện tại dựng site config ở `tools/seed/seed.mjs:1626`
(`buildShowcaseSiteSpecs`) và mẫu template ở `web/src/features/site/templateCatalog.ts`.

**Phạm vi lượt 1** (lượt 2 sẽ làm 9 shop còn lại + `activity.json`, CHƯA làm bây giờ), theo thứ tự:
1. Step 0: thêm `tools/seed/.cache/` vào `.gitignore` TRƯỚC khi tải ảnh.
2. `check:data` mở rộng (Step 1–3, TDD).
3. `tools/seed/fetch-images.mjs`.
4. `tools/seed/data/categories.json` (cây đầy đủ §6.3 + phí theo ngành), `tools/seed/data/banned-keywords.json`.
5. Đúng **1 shop**: `tools/seed/data/shops/gom-men-lam-bat-trang.json` (8–16 SP, 2 bộ sưu tập, site đủ chữ/ảnh riêng, mọi ảnh
   mặc định của mẫu bị ghi đè bằng `img:`), mục ảnh tương ứng trong `tools/seed/data/images.json`, ảnh đã tải về cache.
6. `npm run check:data`, `npm run test:unit`, `npm run lint`, `npm run format:check`.

Key Pixabay có sẵn trong biến môi trường `PIXABAY_API_KEY`: không in ra, không ghi vào file nào, không đưa vào URL hiển thị trong
log/báo cáo. Pixabay hay trả 429 trang HTML qua Cloudflare: chờ ≥ 5 s rồi thử lại. Một truy vấn cho mỗi SP, chọn ảnh theo nội dung
(xem `tags`, mở `previewURL` nếu cần), chỉ `isAiGenerated=false`, `isLowQuality=false`. Không có ảnh hợp cho món nào thì đổi món.

LUẬT AN TOÀN (bắt buộc): Cùng working tree có ~190 file CHƯA commit của phiên khác. Cấm `git stash|checkout|restore|reset|clean|add|commit`;
cấm formatter/sinh mã toàn repo (`npm run format`, `prettier --write` ngoài file của bạn, `gofmt -w .`, `go mod tidy`, `make proto`);
cấm `make up|seed|e2e|e2e-web`, `nm-mac`, `docker`. Chỉ sửa/tạo: `.gitignore` (1 dòng), `tools/seed/data/**`, `tools/seed/fetch-images.mjs`,
`web/scripts/check-data.mjs`, `web/scripts/check-data.test.mjs`. Test/lint đỏ ở file khác → báo lại, không sửa.

Báo cáo cuối (tiếng Việt, ngắn): file đổi; số SP/ảnh/KB của shop gốm; món nào đổi so với ý định ban đầu và vì sao; output các lệnh kiểm.
