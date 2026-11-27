# Swarm Q — QA: sửa test theo chữ/URL mới, chạy toàn bộ cổng kiểm trên stack audit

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
1. `cd web && npm run lint && npm run format:check && npm run test:unit && npm run check:data`
2. `cd web && NEXT_DIST_DIR=.next-qa npm run build` rồi hoàn nguyên `web/tsconfig.json`, `web/next-env.d.ts` về trạng thái trước build
   (lưu bản trước khi build: hai file này đang có thay đổi chưa commit của người khác — trả lại đúng nội dung đó, không `git checkout`).
3. `make lint`, `make test` và `make test-db` (toàn bộ; payment có test PG bị skip ở unit).
4. Rebuild stack như trên → `make e2e-web` → `make e2e` → `make eval-assistant` (so với lần chạy trước nếu có số liệu trong `docs/`/`evals/`).
5. ui-flows: `flock /tmp/nm-web-browser.lock node tests/ui-flows/run.mjs --port 43000 --area <platform|site|seller|admin|templates>` và
   `tests/ui-flows/journey.mjs` (18 bước).
6. Kiểm 308: với host gốc và một host site, `curl -sI` các URL cũ tiêu biểu (`/gio-hang`, `/san-pham/<slug>?a=1`, `/tai-khoan`,
   `/dang-nhap?next=%2Ftai-khoan`, `/seller/san-pham/moi`, `/admin/doi-soat`, `/thanh-toan/cho/x`, `/tra-cuu-don`, `/cua-hang`) → 308 + Location
   đúng path mới, giữ query, đúng host.

## Báo cáo
Từng lệnh + kết quả thật; test đã sửa (đếm theo file); danh sách lỗi sản phẩm tìm thấy (file:dòng, tái hiện).
