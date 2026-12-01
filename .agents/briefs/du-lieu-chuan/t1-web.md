# Task 1 — Web (du-lieu-chuan, đợt A1)

Đọc `.agents/briefs/du-lieu-chuan/plan.md` (mục "Luật an toàn cho worker", "Global Constraints", "Task 1") và
`.agents/briefs/du-lieu-chuan/design.md` §4, §6.4 mục Web. Làm đúng **Task 1**, theo các Step (TDD: test hỏng trước).

LUẬT AN TOÀN (bắt buộc): Cùng working tree có ~190 file CHƯA commit của phiên khác. Cấm `git stash|checkout|restore|reset|clean|add|commit`;
cấm formatter/sinh mã toàn repo (`npm run format`, `prettier --write` ngoài file của bạn, `gofmt -w .`, `go mod tidy`, `make proto`);
cấm `make up|seed|e2e|e2e-web`, `nm-mac`, `docker`. Chỉ sửa: `web/src/lib/catalog.ts`, `web/src/lib/catalog-map.ts` (nếu cần),
`web/src/data/products.ts`, `web/src/lib/catalog.test.mjs`. Test/lint/build đỏ ở file khác → báo lại, không sửa
(`web/scripts/check-data.mjs` thuộc swarm khác). Build: `cp web/tsconfig.json /tmp/w1-tsconfig.json` trước,
`NEXT_DIST_DIR=.next-w1 npm run build`, rồi `cp /tmp/w1-tsconfig.json web/tsconfig.json`.

Báo cáo cuối (tiếng Việt, ngắn): file đã đổi; output từng lệnh kiểm ở Step 4 (mã thoát + dòng tóm tắt); lỗi ngoài phạm vi nếu có.
