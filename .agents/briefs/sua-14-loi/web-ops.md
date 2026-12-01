# Swarm `web-ops` — OPS05, F-02, F-01 (seed), A14 (web), AI06, test e2e hồi quy

Đọc trước `.agents/briefs/sua-14-loi/common.md`, `web/CLAUDE.md`, skill `design-system`.

**Được sửa**: `web/src/features/{admin,seller,platform}/**`, `web/src/app/{(admin),(seller),(shop)}/**`, `web/src/app/api/{admin,seller}/**`,
`.github/**`, `tools/seed/**`, `tests/**`.
**Cấm sửa**: `web/src/features/{assistant,account,checkout,commerce,site,chat,search,product}/**`, `web/src/app/(site)/**`, các route khác
trong `web/src/app/api/**`, `web/src/lib/**`, `web/src/components/**`, `web/src/context/**` (swarm `web-site` giữ; cần kiểu dữ liệu mới thì khai
cục bộ trong file của bạn), `services/**`, `proto/**`, `web/tsconfig.json`, `web/next-env.d.ts`, `web/package*.json`.

## 1. OPS05 — CI dùng trivy-action có lỗ hổng
- Hiện trạng: `.github/workflows/ci.yml:322` `uses: aquasecurity/trivy-action@0.28.0` (dính `CVE-2026-33634` / `GHSA-69fq-xp46-6x23`).
  ADR `docs/adr/0008-kubernetes-cicd-and-backup.md:86,125`: `trivy-action >= v0.35.0` ghim full commit SHA, Trivy `v0.76.2`.
- Cần (manager đã tra GitHub API ngày 01/12): đổi thành
  `uses: aquasecurity/trivy-action@ed142fd0673e97e23eac54620cfb913e5ce36c25 # v0.36.0` và thêm `version: v0.76.2` vào khối `with:` của bước
  đó (action mặc định dùng Trivy v0.70.0). Giữ nguyên các input khác và `on: workflow_dispatch`. Không thêm trigger.
- Kiểm: YAML parse được (`python3 -c "import yaml,sys; yaml.safe_load(open('.github/workflows/ci.yml'))"`), `rg -n 'trivy-action@' .github`
  chỉ còn dòng ghim SHA; `actionlint` nếu có trong máy. (Lỗi cấu hình CI nên ngoại lệ không cần test tự động.)

## 2. F-02 — Tổng quan quản trị đếm theo trang, không theo tổng
- Tái hiện: `/admin` hiện 99 shop hoạt động, 1 shop chờ duyệt, 20 SP chờ duyệt; DB có 923, 9, 4.956 ⇒ 8 shop chờ duyệt bị ẩn.
- Nguyên nhân: `web/src/app/(admin)/admin/page.tsx:70-80` lấy 1 trang (shop `page_size: 100`, SP chờ duyệt `page_size: 20`, trả hàng ESCALATED
  `page_size: 20`) rồi `web/src/features/admin/AdminOverviewClient.tsx:229-236` (và chỗ hiển thị ~793, ~808) đếm `.length` của trang đó.
- Cần: số liệu trên thẻ lấy từ `total` mà API trả về; với số shop theo trạng thái (hoạt động/chờ duyệt) gọi API có lọc trạng thái (`page_size`
  nhỏ, đọc `total`) nếu gateway hỗ trợ lọc — đọc `docs/contracts.md` và handler admin trong `services/gateway` để biết tham số (không sửa gateway).
  Danh sách xem nhanh giữ nguyên. Gateway không trả `total` cho API nào thì báo manager, đừng đếm theo trang.
- Test: `node --test` cho hàm tính số liệu tổng quan từ phản hồi API.

## 3. F-01 (phần seed) — 4 site mẫu có khối Bộ sưu tập trỏ tới bộ sưu tập không tồn tại
- Nguyên nhân: `tools/seed/seed.mjs:1717,1830,1933,2057` gán `collection_slug` (`cotton-220gsm-bach-dang`, `chay-bo-sai-gon`,
  `cong-so-soi-tu-nhien`, `combo-tat-cotton-ha-noi`) cho khối trang chủ nhưng không tạo bộ sưu tập (bảng `shop_collections`).
- Cần: seed tạo các bộ sưu tập đó qua API bộ sưu tập của người bán đã có từ đợt 2 (đọc `docs/contracts.md`, route `collections` của gateway), công
  khai, có sản phẩm phù hợp của đúng shop; idempotent như phần còn lại của seed (chạy lại không tạo trùng). Phần renderer do swarm `web-site` sửa.
- Kiểm: `node --check tools/seed/seed.mjs`; test unit của seed nếu thư mục đã có mẫu. Manager chạy `make seed`.

## 4. A14 (phần web) — hoàn tiền giao dịch chưa khớp đơn
- Hợp đồng backend (swarm `be` đang làm, không đổi): REFUND với mục đối soát KHÔNG có `expected_payment_id` và không chọn payment ⇒ backend
  "đánh dấu đã hoàn", BẮT BUỘC `note` không rỗng (mã giao dịch admin đã chuyển trả tay); note rỗng ⇒ lỗi validation. Mục có payment giữ luồng cũ.
- Cần: trong hộp xử lý đối soát (`web/src/features/admin/AdminReconciliationHelpers.ts:150-170` và component dùng nó), khi chọn REFUND cho mục
  không có `expected_payment_id`: ô ghi chú thành bắt buộc, nhãn "Mã giao dịch chuyển trả", lời giải thích ngắn rằng admin tự chuyển trả tiền
  cho người gửi rồi ghi mã; kiểm phía client với mã lỗi riêng; hiện kết quả "Đã đánh dấu hoàn tiền". Mục có payment giữ nguyên.
- Test: `node --test` cho hàm kiểm input (REFUND + không có expected payment + note rỗng ⇒ lỗi; có note ⇒ hợp lệ; mục có payment ⇒ như cũ).

## 5. AI06 — Mô tả AI chèn chữ kỹ thuật "sku_count 1"
- Nguyên nhân: `web/src/features/seller/ProductFormView.tsx:588` gửi `attributes = { sku_count: String(skuRows.length) }` sang
  `web/src/app/api/seller/assistant/describe-product/route.ts`; trợ lý đưa nguyên cặp khoá-giá trị vào văn bản.
- Cần: chỉ gửi thuộc tính có nghĩa với người mua (tên tuỳ chọn biến thể và các giá trị, vd. `{"Màu sắc": "Trắng, Đen", "Kích cỡ": "M, L"}`),
  không gửi khoá nội bộ; giữ giới hạn số thuộc tính/độ dài mà route BFF đang áp.
- Test: `node --test` cho hàm dựng thuộc tính từ biến thể.

## 6. Test e2e hồi quy (viết theo hợp đồng, manager chạy)
Theo mẫu sẵn có trong `tests/e2e-web/*.test.mjs` và `tests/e2e/*_test.go` (helper đăng nhập, CSRF, ký webhook, tài khoản riêng của test; tránh
dùng chung tài khoản admin demo lúc không cần để khỏi va hạn mức 180 yêu cầu/phút). Thêm một file mới cho mỗi bộ, không sửa bài cũ:
- e2e-web `F-03`: `POST /api/assistant/chat` trên host site, lịch sử có tin assistant 5.000 ký tự + câu hỏi mới ⇒ 200 (luồng bắt đầu), không 400.
- e2e-web `F-07`: người mua trên host site `GET /api/notifications` ⇒ 200, JSON snake_case của gateway có `unread_count`, `total`;
  `POST /api/notifications/read` `{mark_all:true}` có CSRF ⇒ 200 và `unread_count` về 0; chưa đăng nhập ⇒ 401; host gốc ⇒ 404.
- e2e-web `AI13`: lấy `message_id`/`conversation_id` từ một lượt chat rồi `POST /api/assistant/feedback`
  `{conversation_id, message_id, helpful}` ⇒ 200; thiếu trường ⇒ 400; chưa đăng nhập ⇒ 401; host gốc ⇒ 404.
- e2e-web `F-01`: với 4 site mẫu, link "Xem tất cả" của khối Bộ sưu tập trên trang chủ trả 200 (chạy sau `make seed`).
- e2e Go `A14`: webhook VietQR hợp lệ nhưng sai nội dung (không khớp đơn) ⇒ có mục đối soát không có expected payment ⇒ admin REFUND không note ⇒
  lỗi validation; có note ⇒ thành công, mục đã xử lý, tổng sổ cái không đổi; gọi lại ⇒ không lỗi, không đổi gì.
- Kiểm: `node --check` từng file e2e-web mới; `cd tests/e2e && gofmt -l <file> && go vet ./...` cho file Go mới. Không chạy suite.

## Lệnh kiểm phải xanh trước khi báo xong (dán phần cuối output)
`cd web && npx eslint <các file web đã sửa> && npx prettier --check <các file web đã sửa> && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test <test của bạn>`
cùng các lệnh kiểm ở từng mục. Manager chạy sau: `npm run build`, `make seed`, `make e2e`, `make e2e-web`, trình duyệt thật.
