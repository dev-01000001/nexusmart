# Swarm `web-site` — S07, B01 (web), B15, B03 (phần người mua)

Đọc trước `.agents/briefs/hoan-thien-uc/common.md`, `web/CLAUDE.md`, skill `design-system`.

**Được sửa**: mọi file trong `web/` TRỪ phần của swarm khác; gồm `web/src/features/{site,search,account,checkout,commerce,product,assistant,chat,platform}/**`,
`web/src/lib/**`, `web/src/components/**`, `web/src/app/(site)/**`, `web/src/app/(shop)/**`, `web/src/app/api/**` (trừ `api/admin`, `api/seller`).
**Cấm sửa**: `web/src/features/{admin,seller}/**`, `web/src/app/(admin)/**`, `web/src/app/(seller)/**`, `web/src/app/api/{admin,seller}/**`
(swarm web-admin), `web/scripts/check-data.mjs` (swarm seed), `services/**`, `tests/**`, `tools/**`. Không đổi API backend; mục cần backend
mới ⇒ DỪNG mục đó, báo manager.

## 1. UC-S07 — Thẻ sản phẩm chỉ hiện một giá dù các biến thể khác giá
- Hiện trạng: `web/src/features/site/SiteProductCard.tsx:45` `displayPrice = product.price` (giá thấp nhất), không có khoảng giá.
- Cần: khi giá thấp nhất ≠ cao nhất, hiện "min – max" (định dạng tiền bằng helper sẵn có trong `web/src/lib/format.ts`); bằng nhau thì giữ một giá.
  Lần theo dữ liệu thẻ nhận từ đâu (loader trong `web/src/lib/site*`/`sites.ts`, BFF search): `max_price_vnd` đã có ở vài kiểu trong
  `web/src/lib/gateway-types.ts` (≈224, 1330, 1509) — nối qua đúng đường dữ liệu đó. Nguồn nào (vd kết quả search) không có giá cao nhất từ backend
  ⇒ giữ một giá ở nguồn đó, ghi vào báo cáo, không đổi backend. Giá khuyến mãi/gạch giá đang có phải hiển thị đúng như cũ.
- Test: unit cho hàm định dạng giá thẻ (bằng nhau, khác nhau, thiếu max).

## 2. UC-B01 (web) — Regex SĐT ở web lệch backend
- Hiện trạng: `web/src/features/account/AuthForms.tsx:509` dùng `/^0\d{9,10}$/`; backend `services/user/internal/service/helpers.go:72`
  dùng `^(?:0|\+?84)(?:[35789]\d{8}|2\d{9})$` sau khi bỏ dấu cách, `-`, `.` ⇒ web chặn `+84…` hợp lệ và cho qua số backend từ chối.
- Cần: một helper duy nhất trong `web/src/lib/` (dùng lại nếu đã có; `rg -n "0\\\\d\\{9" web/src` để tìm các regex SĐT khác ở phía người mua:
  đăng ký, sổ địa chỉ, hồ sơ, checkout) khớp backend, thay các chỗ phía người mua. Chữ lỗi: "Số điện thoại chưa đúng định dạng (ví dụ 0912345678)."
  Chỗ thuộc admin/seller dùng regex riêng ⇒ ghi báo cáo cho web-admin, không sửa.
- Swarm be đang làm backend `Register` trả `InvalidArgument` khi SĐT sai: kiểm `web/src/lib/server/error-map.ts` có ánh xạ thông điệp lỗi SĐT của
  user service sang tiếng Việt; thiếu thì thêm (đọc chuỗi thông điệp backend ở `services/user/internal/service/server.go`, nhánh validate phone).
- Test: unit cho helper (0912345678, +84912345678, 84912345678, 0212345678 (cố định 11 số), có dấu cách/chấm; sai: 0112345678, 091234567, chữ).

## 3. UC-B15 — Lý do mã giảm giá chưa dùng được chỉ nằm trong tooltip
- Hiện trạng (bảng kiểm 30/11): ở trang thanh toán của site, lý do "chưa đủ đơn tối thiểu" của mã giảm giá cửa hàng chỉ nằm trong thuộc tính HTML
  `title` (≈`CheckoutClient.tsx:1350-1352`; file có thể đã đổi tên — tìm component thanh toán của `(site)/s/[host]/checkout`) ⇒ điện thoại không
  thấy; và tính trên `subtotal` có thể khác cơ sở backend dùng.
- Cần: hiện lý do bằng chữ ngay dưới mã ("Mua thêm 45.000₫ để dùng mã này"), đọc được trên 390 px. Đối chiếu cơ sở tính đơn tối thiểu với backend
  (`services/promotion` — đọc hàm kiểm `min_order`), dùng đúng cơ sở đó.
- Test: unit cho hàm tính số tiền còn thiếu / lý do.

## 4. UC-B03 — Tìm kiếm: thiếu lọc theo số sao; bỏ qua gợi ý chính tả của server
- Hiện trạng: `web/src/app/api/search/route.ts` (≈12-24) không chuyển `min_rating_x100`; `web/src/features/search/SearchFilterControls.tsx` không có
  bộ lọc sao. Gateway nhận `min_rating_x100` 0..500 (`services/gateway/internal/router/handlers_search.go:552`) và trả `did_you_mean`
  (`:630`), nhưng `SiteSearchResults.tsx:256` dùng `suggestSpelling` từ điển tĩnh trong `web/src/lib/search.ts:197`.
- Cần: (a) bộ lọc "Từ 4★" / "Từ 3★" (radio, bỏ chọn được) đi qua URL query như các bộ lọc khác → BFF kiểm số nguyên 0..500 rồi chuyển gateway;
  có trên cả bản desktop và sheet di động (`SearchFilterSheet.tsx`) nếu hai bản dùng chung control. (b) 0 kết quả: dùng `did_you_mean` của server
  nếu khác rỗng; chỉ rơi về `suggestSpelling` khi server không trả (đường dự phòng ListProducts). Không làm khối "SP phổ biến" ở đợt này.
- Test: unit/route test cho BFF (chuyển `min_rating_x100`, từ chối giá trị ngoài khoảng), hàm chọn gợi ý (server ưu tiên, rơi về tĩnh).

## Lệnh kiểm phải xanh trước khi báo xong (dán phần cuối output)
`cd web && npx eslint <file đã sửa> && npx prettier --check <file đã sửa> && node --test <file test đã thêm/sửa>`
và `npx tsc --noEmit -p tsconfig.json` (nếu quá 2 phút thì ghi rõ). Manager chạy sau: `npm run lint`, `test:unit`, `build`, e2e-web, trình duyệt thật.
