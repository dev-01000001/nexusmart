# Swarm Q2 — QA lượt 2: e2e + ui-flows + 308 trên stack audit (image đã rebuild ở Q1)

Đọc trước: `common.md`, `glossary.md`, `q1-qa.md` (cùng thư mục) và báo cáo Q1. Bạn là swarm DUY NHẤT chạy stack trong lượt này.

## Được sửa
Chỉ assertion chữ/URL trong `tests/ui-flows/**`, `tests/e2e-web/**`, `tests/playwright/**`, `tests/e2e/**`. KHÔNG sửa code sản phẩm, KHÔNG
rebuild/restart container (nếu container unhealthy: báo cáo, không tự sửa). Test đỏ vì lỗi sản phẩm → không sửa test, ghi báo cáo.
Không nới assertion.

## Thứ tự chạy (dán dòng tổng kết thật)
1. `make e2e-web` (lưu ý: target này rebuild web `--no-deps` — chấp nhận, web đã build từ cùng source ở Q1).
2. `make e2e`.
3. `make eval-assistant` — so với số liệu lần trước nếu có (tìm trong `evals/assistant/README.md`, `docs/`); tụt điểm thì liệt kê ca.
4. ui-flows: `flock /tmp/nm-web-browser.lock node tests/ui-flows/run.mjs --port 43000 --area <platform|site|seller|admin|templates>` từng khu, và
   `flock /tmp/nm-web-browser.lock node tests/ui-flows/journey.mjs` (18 bước; xem README/đầu file để biết tham số).
5. 308: với host gốc `nexusmart.localhost:43000` và một host site (lấy từ seed, vd `<subdomain>.nexusmart.localhost:43000`),
   `curl -sI -H 'Host: …' http://127.0.0.1:43000<path>` cho: `/gio-hang`, `/san-pham/<slug-thật>?a=1`, `/tai-khoan`, `/dang-nhap?next=%2Ftai-khoan`,
   `/thanh-toan/cho/x`, `/tra-cuu-don`, `/voucher` (host site); `/cua-hang`, `/seller/san-pham/moi`, `/admin/doi-soat`, `/dang-ky?ten=abc`,
   `/gian-hang/<slug-thật>` (host gốc) → 308 + `Location` đúng path mới, giữ query, đúng host; `/gian-hang/<slug>` trên host gốc vẫn tới website.

## Báo cáo
Từng lệnh + kết quả thật; test đã sửa; lỗi sản phẩm (file:dòng, tái hiện, ảnh nếu ui-flows có).
