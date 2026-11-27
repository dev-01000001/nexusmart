# Swarm Q1 — QA lượt 1: sửa test theo chữ/URL mới, cổng tĩnh + unit, rebuild image

Đọc trước: `common.md`, `glossary.md` (cùng thư mục), `web/CLAUDE.md` mục "Lệnh kiểm tra", `tests/ui-flows/README.md` (nếu có).
Bạn là swarm DUY NHẤT được chạy stack/e2e trong đợt này. Các swarm sửa chữ đã xong; nhật ký đổi chữ ở `.runs/thuat-ngu/changes-*.tsv`.

## Được sửa
- `web/scripts/**/*.test.mjs`, `web/src/**/*.test.mjs` (chỉ assertion chữ/URL), `tests/ui-flows/**`, `tests/e2e-web/**`, `tests/playwright/**`,
  `tests/e2e/**` (chỉ assertion chữ/URL).
- KHÔNG sửa code sản phẩm (`web/src/**` ngoài test, `services/**`). Test đỏ vì lỗi sản phẩm (route 404, redirect sai, nhãn mất, câu cụt)
  → KHÔNG sửa test cho xanh; ghi vào báo cáo: test, file:dòng sản phẩm nghi lỗi, kịch bản tái hiện.
- Không nới assertion (không đổi so khớp chính xác thành "chứa", không xóa bước) — chỉ thay chữ/URL cũ bằng chữ/URL mới tương ứng.

## Stack (audit, xem `.env`: web `http://nexusmart.localhost:43000`, gateway 48080)
- Rebuild các service đã đổi (payment được rebuild: phiên khác đã xong checksum 0019):
  `docker compose up -d --build --no-deps <service>...`
  (chỉ những service có file đổi so với `.runs/thuat-ngu/base-sha`: `git diff --name-only $(cat .runs/thuat-ngu/base-sha) -- services/`).
- Trước rebuild xem `df -h /` (cần > 15 GB trống; thiếu thì `docker builder prune -f --filter until=24h`, không xóa image/volume).
- Không `make down`, không xóa volume.

## Thứ tự chạy (dán dòng tổng kết thật của từng lệnh)
1. `cd web && npm run test:unit` đang đỏ 19 ca (đều ở `web/scripts/*.test.mjs`, test đọc mã nguồn và so chữ). Với TỪNG ca: đọc assertion, đối
   chiếu `git log -p 8424b225..HEAD` / `.runs/thuat-ngu/changes-*.tsv` để tìm chữ/URL mới tương ứng; chỉ thay chữ/URL. Ca nào đỏ vì logic/hành vi
   đổi (không phải chữ) → KHÔNG sửa test, ghi vào báo cáo. Sau đó: `npm run lint && npm run format:check && npm run test:unit && npm run check:data`.
2. `cd web && NEXT_DIST_DIR=.next-qa npm run build` rồi hoàn nguyên `web/tsconfig.json`, `web/next-env.d.ts` về đúng nội dung trước build
   (sao lưu trước khi build: hai file này đang có thay đổi chưa commit của người khác — trả lại đúng nội dung đó, không `git checkout`).
   Ghi First Load JS của `/s/[host]` và `/s/[host]/products/[slug]` (ngân sách ≤ 296 kB).
3. `make lint`, `make test`, `make test-db`.
4. Sửa test ngoài web theo chữ/URL mới nếu còn (tests/ui-flows, tests/e2e-web, tests/playwright, tests/e2e — chỉ assertion chữ/URL; dùng
   `rg` tìm chữ cũ trong các file này đối chiếu changes-*.tsv). `cd tests/e2e && go vet ./...`.
5. Rebuild image các service có file đổi so với base: `git diff --name-only $(cat .runs/thuat-ngu/base-sha) HEAD -- services/ | cut -d/ -f2 | sort -u`
   + `web` → `docker compose up -d --build --no-deps <các service>`; chờ tất cả healthy (`docker compose ps`).
DỪNG sau bước 5 (không chạy e2e/ui-flows — lượt Q2).

## Báo cáo
Từng lệnh + kết quả thật; danh sách test đã sửa (file: chữ cũ → mới); ca đỏ vì lỗi sản phẩm (file:dòng, tái hiện); service đã rebuild + trạng thái.
