# Task 2 — Seed, lượt 2 (du-lieu-chuan, đợt A3)

Tiếp phiên lượt 1 của bạn. Đọc lại `.agents/briefs/du-lieu-chuan/plan.md` (đã sửa 01/12: mục "Hợp đồng dữ liệu" — voucher SHOP
chuyển vào file shop/lớp Trưng bày, `activity.json` bỏ `shop_vouchers`; mục Task 4 — phần `seed.mjs` của catalog-gen thuộc bạn).

Thí điểm lượt 1 đã chạy thật trên dev (`SEED_LAYERS=nen,trung-bay`, exit 0, shop gốm hiển thị đúng). Lần chạy 2 liền sau:
mọi bộ đếm `created=0` TRỪ `Published sites created=1 existing=4` → có 1 site bị xuất bản lại mỗi lần chạy (sinh phiên bản thừa).

Việc lượt 2:
1. **Sửa idempotent site**: tìm site nào bị xuất bản lại (shop gốm sau khi thay `img:`, hoặc 1 trong 4 site cũ sau khi thêm câu nhãn)
   và vì sao so sánh config báo khác; sửa để lần 2 = 0 lần publish. Test hồi quy mô phỏng đúng nguyên nhân.
2. **Voucher SHOP sang lớp Trưng bày**: `verticals.mjs` tạo `vouchers` của file shop (idempotent theo `code`, `ends_at` = now + `days`);
   voucher scope shop của 4 shop cũ (`web/src/data/vouchers.ts`) cũng chạy ở Trưng bày; voucher sàn/freeship + dọn voucher cũ B15
   vẫn ở Hoạt động. Lưu ý `vouchers.ts` import `../lib/format` (ghi trong README: container prod phải mount cả `web/src`).
3. **`tools/seed/lib/activity.mjs`** theo hợp đồng `activity.json` (buyers, orders tới `target_status` gồm `SHIPPING_REDELIVERY`,
   review cho đơn `COMPLETED`, chats, `moderation_products`); nối vào lớp Hoạt động trong `seed.mjs`. Không tạo đơn `PENDING`.
   Nếu `tools/seed/data/activity.json` chưa có (swarm dữ liệu đang viết) → bỏ qua có log, test dùng fixture.
4. **`make demo-reset`** trong `Makefile`: `docker compose down -v && docker compose up -d --build && $(MAKE) seed`.
5. **Pool ảnh cho catalog-gen** trong `seedLargeCatalog`: dựng `tools/seed/.cache/catalog-image-pool.json` =
   `{ "<leaf slug>": [url…] }` — lá thuộc cây Thời trang dùng ảnh tĩnh `/products/…`/`/models/…` của 18 SP cũ theo lá; lá khác dùng
   ảnh cache của các SP trưng bày cùng lá, tải lên shop đại lý bằng `uploadImage` (tuần tự). Truyền `--image-pool <đường dẫn>` cho
   catalog-gen. Lá không có ảnh → không có trong pool.
6. Test mới: `activity skips orders already at target status`, `review only for COMPLETED`, `moderation products end in requested status`,
   `shop vouchers seeded in showcase layer idempotently`, `site publish is idempotent on rerun`, `catalog image pool maps leaves to urls`.

LUẬT AN TOÀN (bắt buộc): working tree có file CHƯA commit của phiên khác (BFF web). Cấm `git stash|checkout|restore|reset|clean|add|commit`;
cấm formatter/sinh mã toàn repo; cấm `make up|seed|e2e|e2e-web|demo-reset`, `nm-mac`, `docker`. Chỉ sửa: `tools/seed/seed.mjs`,
`tools/seed/seed.test.mjs`, `tools/seed/README.md`, `tools/seed/lib/*.mjs` (+ test), `Makefile` (chỉ thêm target `demo-reset`).
KHÔNG sửa `tools/seed/data/**`, `tools/catalog-gen/**`, `web/**`. Test đỏ ở file khác → báo lại.

Kiểm: `node --no-warnings=MODULE_TYPELESS_PACKAGE_JSON --test "tools/seed/**/*.test.mjs"` PASS toàn bộ; `node --check` các file đổi;
`make -n demo-reset` in đúng lệnh.

Báo cáo cuối (tiếng Việt, ngắn): nguyên nhân site xuất bản lại; file đổi; test mới + output; điều chưa làm/phải đoán.
