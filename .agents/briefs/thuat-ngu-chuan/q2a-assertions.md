# Swarm Q2a — cập nhật assertion chữ sau lượt biên tập sâu (web đã commit: 1d0ae512, 5703a025, 9ef2da43, ce48f60c)

Đọc trước: `common.md`, `glossary.md` (cùng thư mục). Danh sách assertion bị vỡ do các swarm áp báo lại:
`.runs/thuat-ngu/review/out-of-scope-assertions.md` (mục a-r-buyer, a-r-seller, a-r-admin, a-r-platform). Danh sách có thể thiếu: tự tìm thêm.

## Được sửa
CHỈ assertion/selector chữ trong `web/scripts/*.test.mjs`, `tests/ui-flows/**`, `tests/e2e-web/**`, `tests/playwright/**`. KHÔNG sửa code sản phẩm
(`web/src/**`, `services/**`), không sửa `tests/e2e/**` (Go, để lượt sau khi backend xong). Không nới assertion: thay chữ cũ bằng ĐÚNG chữ mới
trong code hiện tại (mở file nguồn để chép nguyên văn). Nếu test đỏ vì hành vi sản phẩm (không phải chữ) → không sửa, ghi báo cáo.

## Cách làm (máy ít RAM, quota hạn chế — CHỈ lệnh ngắn, không chạy nền, không make/docker/stack)
1. `cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test scripts/<file>.test.mjs` cho TỪNG file trong `web/scripts/` (chạy lần lượt,
   mỗi lệnh vài giây). Sửa cho xanh hết. Cuối cùng `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test "scripts/**/*.test.mjs"` một lần.
2. `tests/ui-flows`, `tests/e2e-web`, `tests/playwright`: KHÔNG chạy (cần stack). Với mỗi selector/chuỗi cũ: `rg` chữ cũ trong `web/src` — không còn
   thì đổi sang chữ mới (chép từ code). Kiểm cú pháp: `node --check <file .mjs>`; file .ts playwright: chỉ sửa chuỗi.
3. Prettier/ESLint chỉ đúng file đã sửa trong `web/` (`npx prettier --check`, `npx eslint`).
Không `git add/commit/stash/checkout/reset`.

## Báo cáo
Từng file đã sửa (file:dòng: cũ → mới), lệnh kiểm + dòng tổng kết thật (tests/pass/fail), test đỏ không phải do chữ (file:dòng, lý do).
