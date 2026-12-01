# Task 2 — Seed, lượt 1 (du-lieu-chuan, đợt A1)

Đọc `.agents/briefs/du-lieu-chuan/plan.md` (mục "Luật an toàn cho worker", "Global Constraints", "Review Focus",
"Hợp đồng dữ liệu", "Task 2") và `.agents/briefs/du-lieu-chuan/design.md`. Đọc kỹ `tools/seed/seed.mjs` và `tools/seed/seed.test.mjs`
trước khi sửa.

**Phạm vi lượt 1** (lượt 2 sẽ làm `lib/activity.mjs` + `make demo-reset`, CHƯA làm bây giờ):
- `SEED_LAYERS` + ánh xạ bước theo lớp; `SEED_PROFILE=prod` (email `.invalid`, file mật khẩu 0600, cấm `hoat-dong`);
- 429 backoff trong `apiRequest`; `resolveLocation` ném lỗi thay fallback; sửa địa chỉ "Thảo Điền" (`web/src/data/shops.ts` + câu trong `seed.mjs`);
- cây danh mục từ `tools/seed/data/categories.json` (hội tụ trên DB cũ: đổi `parent_id`, cập nhật `commission_rate_bps`);
- từ khoá cấm từ `tools/seed/data/banned-keywords.json` + preview guard;
- nhãn "Cửa hàng mẫu" cho 4 shop cũ (mô tả + hero/Giới thiệu của site) — không lặp tiền tố;
- `tools/seed/lib/media.mjs` (`uploadImage`), `tools/seed/lib/verticals.mjs` (shop mới từ `tools/seed/data/shops/*.json`, thay `img:`).
- Test của các mục trên (danh sách test ở Task 2 Step 1, trừ 2 test `activity …`/`review only …`).

Swarm khác đang viết `tools/seed/data/*` song song: nếu file dữ liệu chưa có, test dùng fixture JSON nhỏ trong test, không tạo
file trong `tools/seed/data/`. Đúng hợp đồng, không tự đổi tên trường.

LUẬT AN TOÀN (bắt buộc): Cùng working tree có ~190 file CHƯA commit của phiên khác. Cấm `git stash|checkout|restore|reset|clean|add|commit`;
cấm formatter/sinh mã toàn repo (`npm run format`, `prettier --write` ngoài file của bạn, `gofmt -w .`, `go mod tidy`, `make proto`);
cấm `make up|seed|e2e|e2e-web`, `nm-mac`, `docker`. Chỉ sửa: `tools/seed/seed.mjs`, `tools/seed/seed.test.mjs`, `tools/seed/README.md`,
`tools/seed/lib/media.mjs`, `tools/seed/lib/verticals.mjs` (+ `*.test.mjs` cùng tên), `web/src/data/shops.ts` (chỉ chuỗi địa chỉ).
KHÔNG sửa `Makefile` ở lượt này. Test đỏ ở file khác → báo lại, không sửa.

Kiểm: `node --test tools/seed/` PASS toàn bộ (cả test cũ), `node --check tools/seed/seed.mjs`.

Báo cáo cuối (tiếng Việt, ngắn): file đổi; tên các test mới + output `node --test`; biến môi trường mới; điều gì chưa làm hoặc phải đoán.
