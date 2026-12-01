# Swarm `web-admin` — S03, A02, A09, A12, A01 (UI quản trị + người bán)

Đọc trước `.agents/briefs/hoan-thien-uc/common.md`, `web/CLAUDE.md`, skill `design-system`.

**Được sửa**: `web/src/features/admin/**`, `web/src/features/seller/**`, `web/src/app/(admin)/**`, `web/src/app/(seller)/**`,
`web/src/app/api/admin/**`, `web/src/app/api/seller/**`.
**Cấm sửa**: mọi chỗ khác trong `web/` (đặc biệt `web/src/lib/**`, `web/src/components/**` — swarm web-site giữ; cần đổi thì ghi báo cáo),
`services/**`, `tests/**`, `tools/**`. Không đổi API backend: nếu một mục cần backend mới ⇒ chọn cách chỉ-UI ghi dưới mục hoặc DỪNG mục đó.

## 1. UC-S03 — Badge và số đếm tab sai sau khi tồn kho về 0
- Hiện trạng: `web/src/features/seller/SellerProductsClient.tsx:607-653` sau PATCH `/api/seller/skus/{id}/stock` chỉ thay `p.skus`, không cập nhật
  `p.status` ⇒ backend đã chuyển SP sang OUT_OF_STOCK (`services/product/internal/server/server.go:1808-1811`) mà badge (≈1141, 1186, 1352,
  1398) và đếm tab (≈630) vẫn "APPROVED" tới khi tải lại; chiều ngược (nhập lại hàng) cũng vậy.
- Cần: lấy trạng thái SP từ backend, không tự suy luật nghiệp vụ ở client. Đọc BFF `web/src/app/api/seller/skus/[skuId]/stock/route.ts` và
  handler gateway xem PATCH trả gì: có trạng thái SP ⇒ dùng; không có ⇒ sau PATCH thành công tải lại đúng SP đó qua BFF chi tiết SP sẵn có.
- Test: unit (`*.test.mjs` cạnh file, theo mẫu trong `features/seller`) cho hàm cập nhật state: SKU cuối về 0 ⇒ status đổi theo dữ liệu backend,
  đếm tab đổi theo.

## 2. UC-A02 — Duyệt sản phẩm: nút Duyệt bật với SP đang ẩn; chỉ thấy 1 ảnh, không thấy danh mục
- Hiện trạng: `web/src/app/(admin)/admin/moderation/AdminModerationClient.tsx:610` nút Duyệt chỉ khoá khi APPROVED ⇒ SP HIDDEN bấm Duyệt nhận 409.
  Khối chi tiết chỉ hiện `images[0]` (≈512) và không có danh mục.
- Cần: đọc luật chuyển trạng thái ở `services/product/internal/server/server.go:1312-1504` và khoá nút Duyệt/Từ chối ở đúng các trạng thái backend
  không cho (kèm `title`/chữ phụ giải thích ngắn). Hiện mọi ảnh (dải ảnh nhỏ, bấm xem lớn nếu đã có component sẵn) và tên danh mục: nếu payload
  BFF admin products đã có danh mục ⇒ hiện; chỉ có `category_id` ⇒ tra tên qua BFF danh mục admin đã có (`/api/admin/categories`), không thêm route.
- Test: unit cho hàm quyết định nút bật/tắt theo trạng thái.

## 3. UC-A09 — Lịch phí cũ đều gắn nhãn "Đang áp dụng"
- Hiện trạng: `web/src/features/admin/AdminFeesPanel.tsx:394-451` nhãn chỉ phân "Chờ hiệu lực"/"Đang áp dụng" ⇒ mọi lịch phí danh mục trong quá
  khứ đều "Đang áp dụng". Kiểm luôn các chỗ ≈604, ≈650 (phí sàn) có cùng lỗi không.
- Cần: hàm thuần — với mỗi danh mục (và phí sàn), lịch có `effective_from <= now` mới nhất là "Đang áp dụng", lịch cũ hơn là "Hết hiệu lực",
  tương lai là "Chờ hiệu lực". Đối chiếu đúng cách backend chọn lịch hiệu lực (đọc `services/product` hoặc `payment`, nơi tính phí) — cùng
  `effective_from` thì theo thứ tự backend dùng.
- Test: unit cho hàm thuần (nhiều lịch quá khứ + một tương lai; một danh mục chỉ có lịch tương lai).

## 4. UC-A12 — "Kiểm tra kết nối" hãng vận chuyển dùng token cũ
- Hiện trạng: `web/src/features/admin/AdminCarriersPanel.tsx:210` gọi `POST /api/admin/carriers/{code}/test` không gửi `api_token` nháp vừa nhập ⇒
  luôn kiểm token đã lưu.
- Cần: đọc BFF `web/src/app/api/admin/carriers/[code]/test/route.ts` + handler gateway/shipping của route này. Backend đã nhận token trong body ⇒
  gửi token nháp khi người dùng có nhập (không gửi chuỗi rỗng). Backend KHÔNG nhận ⇒ không đổi backend: khoá nút khi có token nháp chưa lưu,
  chữ phụ "Lưu cấu hình trước khi kiểm tra kết nối". Không log/hiển thị lại token.
- Test: unit cho điều kiện khoá nút hoặc body gửi đi.

## 5. UC-A01 (UI) — Danh sách duyệt người bán cắt cứng 100 shop
- Hiện trạng: `web/src/features/admin/AdminShopsClient.tsx:173-237` gọi `page_size=100` một lần, shop thứ 101 trở đi không thấy.
- Cần: phân trang theo cách BFF/gateway `admin/shops` đang hỗ trợ (đọc `web/src/app/api/admin/shops/route.ts` + handler gateway: page_token hay
  page/offset), dùng lại kiểu nút trước/sau của trang duyệt SP (`AdminModerationClient.tsx` ≈887-897). Tìm kiếm/lọc giữ nguyên hành vi.
- Test: unit cho hàm dựng query/chuyển trang nếu tách được.

## Lệnh kiểm phải xanh trước khi báo xong (dán phần cuối output)
`cd web && npx eslint <file đã sửa> && npx prettier --check <file đã sửa> && node --test <file test đã thêm/sửa>`
và `npx tsc --noEmit -p tsconfig.json` (nếu quá 2 phút thì ghi rõ). Manager chạy sau: `npm run lint`, `test:unit`, `build`, e2e-web, trình duyệt thật.
