# Lượt biên tập sâu — ÁP đề xuất (tiếp nối hội thoại rà soát của bạn)

Giai đoạn chỉ-đọc đã xong. Manager đã duyệt và gom đề xuất theo FILE SỞ HỮU (không còn theo người đề xuất). Bạn áp danh sách của mình.

Đọc trước:
- `.runs/thuat-ngu/review/decisions.md` — quyết định của manager. Dòng nào trái decisions.md thì BỎ (hoặc áp phần được duyệt).
- `.runs/thuat-ngu/review/apply-<tên-swarm>.tsv` — danh sách của bạn. Cột: `nguồn<TAB>file<TAB>dòng<TAB>chữ hiện tại<TAB>chữ đề xuất<TAB>tiêu chí<TAB>lý do`.
  Nguồn `r-status` = ma trận nhãn trạng thái (ưu tiên cao nhất). Có dòng do swarm khác đề xuất cho file của bạn — áp như của mình.
- `glossary.md`, `common.md` (cùng thư mục brief).

## Phạm vi được sửa (chỉ file bạn sở hữu)
- r-buyer: `web/src/app/(site)/**`, `web/src/features/{site,search,assistant,chat,product,account,checkout,commerce}/**`, `web/src/data/**`
- r-seller: `web/src/app/(seller)/**`, `web/src/features/seller/**`
- r-admin: `web/src/app/(admin)/**`, `web/src/features/admin/**`
- r-platform: `web/src/app/(shop)/**`, `web/src/features/platform/**`, `web/src/components/**`, `web/src/context/**`, `web/src/hooks/**`,
  `web/src/lib/**`, `web/src/app/api/**`, `web/src/app/media/**`, `web/src/app/{layout.tsx,not-found.tsx,sitemap.ts,robots.ts}`,
  `web/src/middleware.ts`, dòng "✓ Đã thiết lập xong" trong `.claude/skills/design-system/SKILL.md`
- r-backend: `services/**` TRỪ `services/payment/**` (của phiên khác); `tools/seed/seed.mjs` chỉ dòng đã duyệt; test Go trong `services/`;
  `evals/assistant/**` chỉ khi ca chấm so khớp chữ vừa đổi (không nới tiêu chí).
Test đơn vị nằm trong thư mục của bạn: sửa theo chữ mới. KHÔNG sửa `web/scripts/*.test.mjs`, `tests/**` (swarm QA làm sau) — ghi vào báo cáo
các assertion bị vỡ ở đó.

## Cách áp
- Mỗi dòng: mở file, tìm đúng "chữ hiện tại" (số dòng có thể lệch vài dòng vì đã sửa trước đó) và thay bằng "chữ đề xuất". Không tìm thấy nguyên
  văn → bỏ, ghi lại.
- Dòng cần đổi lời gọi hàm (formatVnd, formatDateVi, hàm dịch mã enum, sửa nhánh khớp trong error-map.ts, chặn err.Error() ở chat ws…): được đổi
  code tối thiểu, KHÔNG refactor rộng; mỗi thay đổi logic phải có unit test (thêm vào file test hiện có cạnh code).
- Nhãn trạng thái: dùng nguồn chung có sẵn (`lib/format.ts`, `lib/salesChannel.ts`, `lib/admin-rbac.ts`) thay vì tự viết lại; không tạo module mới
  nếu đã có nguồn.
- Chữ dài hơn mà vỡ chỗ hẹp → chọn từ chuẩn ngắn hơn, không giảm cỡ chữ/đổi bố cục.
- Sửa song song với 4 swarm khác: không đụng file ngoài phạm vi.

## Kiểm (máy ít RAM — lệnh nặng qua khóa)
- web: `cd web && npx eslint <file đã sửa> && npx prettier --check <file đã sửa>` (sai thì --write), `flock /tmp/nm-thuatngu-tsc.lock npx tsc
  --noEmit -p .`, `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test <*.test.mjs trong phạm vi>`.
- r-backend: theo từng module đã sửa `gofmt -l . && go vet ./... && go test -race ./...` (qua `flock /tmp/nm-thuatngu-go.lock`); KHÔNG `make proto`,
  không đụng `gen/go`, `proto/`, migration cũ (migration mới chỉ đúng 1 file shipping theo decisions.md).
- Không chạy build/stack/e2e.

## Báo cáo
Số dòng đã áp / bỏ (kèm lý do bỏ), thay đổi logic + test đã thêm, lệnh kiểm + dòng tổng kết thật, assertion ngoài phạm vi bị vỡ (file:dòng, chữ
mới). Ghi `.runs/thuat-ngu/changes-a-<tên-swarm>.tsv`.
