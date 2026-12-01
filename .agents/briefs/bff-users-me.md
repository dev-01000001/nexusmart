# Brief — BFF bớt một lượt gọi `/api/v1/users/me` mỗi request

## Vấn đề (đã đo, 01/12/2026)

Khách mua hàng nhanh trên website cửa hàng thì chạm giới hạn tần suất của gateway (180 lượt/phút/người dùng, `RATE_LIMIT_USER_PER_MIN`).
Trang đơn hàng hiện "Không thể tải chi tiết đơn hàng — Bạn thao tác quá nhanh". Trong log gateway, 60 giây trước lần 429 đầu tiên có
192 lượt của cùng một khách: 183 lượt từ web BFF, chỉ 9 lượt từ test. Trong đó 62/186 lượt là `GET /api/v1/users/me`: gần như
mọi request BFF đều gọi `/users/me` trước rồi mới gọi API thật (ví dụ `/users/me` + `/cart`, `/users/me` + `/vouchers`).

Nguyên nhân: route handler gọi `assertSession()` (`web/src/lib/server/session.ts:205`) → `getSession()` → gateway `/api/v1/users/me`.
`getSession` bọc `React.cache`, nhưng cache đó chỉ có tác dụng trong Server Component, không có trong route handler, nên mỗi request
BFF tốn thêm một lượt. Có 31 chỗ `await assertSession();` bỏ không dùng kết quả (`rg -n '^\s*await assertSession\(\);' web/src/app/api`),
ở 24 route mua hàng chạy nhiều nhất: `cart`, `cart/items`, `cart/items/[skuId]`, `checkout`, `checkout/addresses`, `vouchers/*`, `orders`,
`notifications*`, `auth/addresses*`, `users/me/phone/*`, `chat/*`, `assistant/*`, `shops/*`, `auth/me` (PATCH).

## Luật an toàn (bắt buộc)

Working tree đang dùng chung với các phiên khác, có file chưa commit của họ (`tools/seed/**`, `web/src/data/shops.ts`,
`web/scripts/check-data*`, `web/next-env.d.ts`...).
- Cấm `git stash|checkout|restore|reset|clean|add|commit`.
- Cấm formatter hoặc sinh mã toàn repo (`npm run format`, `prettier --write` ngoài file của bạn, `make proto`).
- Cấm `make up|seed|e2e|e2e-web`, `nm-mac`, `docker`.
- **Chỉ sửa**: `web/src/lib/server/session.ts`, các `web/src/app/api/**/route.ts` có `await assertSession();` bỏ kết quả, và file
  `*.test.mjs` mới hoặc cũ cạnh những file đó.
- Test, lint hay build đỏ ở file ngoài phạm vi → báo lại, không sửa.
- Build: `cp web/tsconfig.json /tmp/bff-tsconfig.json && cp web/next-env.d.ts /tmp/bff-next-env.d.ts` trước,
  `NEXT_DIST_DIR=.next-bff npm run build`, rồi chép hai file đó về chỗ cũ.

## Việc cần làm

1. Thêm vào `web/src/lib/server/session.ts` một hàm kiểm phiên chỉ dựa trên cookie, không gọi gateway, ví dụ `assertSessionCookie()`:
   - Không có cả `ACCESS_COOKIE` lẫn `REFRESH_COOKIE` → `throw new GatewayError("unauthenticated")`. Đây là hành vi hiện tại khi chưa đăng nhập.
   - Có cookie thì trả về và không gọi gì. Lời gọi `gw()` phía sau mang JWT. Gateway và service tự xác minh JWT. `gw()` đã xoay refresh một lần khi
     gặp 401 (`web/src/lib/server/gateway.ts:94`), nếu vẫn 401 thì ném `GatewayError("unauthenticated")`, nên client vẫn nhận 401 như cũ.
     Thiếu access nhưng còn refresh cookie: `gw()` gửi không token → 401 → xoay → gọi lại. Kiểm lại đường này chạy đúng.
2. Ở từng chỗ `await assertSession();` bỏ kết quả, đổi sang hàm mới **chỉ khi** mọi endpoint gateway mà route đó gọi đều bắt buộc xác thực
   người dùng. Kiểm trong router gateway (`services/gateway`): endpoint nào công khai thì giữ `assertSession()` ở route đó, vì nếu đổi thì
   cookie hỏng vẫn qua được, và ghi lại tên route đã giữ. Chỗ nào dùng kết quả session (`s.user.id`, `phoneVerified`, role...) thì giữ nguyên.
3. Không đổi `assertRole`, `assertCapability`, `getSession`, `requireSession`, middleware, Server Component, gateway, giới hạn tần suất,
   `tests/ui-flows/*`. Không đổi hành vi xoay token hay cookie. Không đổi status code hay thông báo lỗi trả cho client.

## Tiêu chí nghiệm thu (đo được)

- Unit test (`node:test`, cùng kiểu với `web/src/app/api/cart/items/route.test.mjs`, mock `fetch` của gateway):
  - `GET /api/cart` có cookie → đúng **1** lượt gọi gateway (`/api/v1/cart`), **0** lượt `/api/v1/users/me`.
  - Không cookie → 401, **0** lượt gọi gateway.
  - Gateway trả 401 và refresh hỏng → 401.
  - Ít nhất một route POST đã đổi (ví dụ `cart/items`) cũng chỉ gọi gateway 1 lượt.
  - Cập nhật các test route hiện có đang mong `/users/me` được gọi trước (nếu có).
- `rg -n '^\s*await assertSession\(\);' web/src/app/api`: còn lại chỉ những route có endpoint công khai đã nêu tên ở bước 2.
- Gate xanh trong `web/`: `npm run lint`, `npm run format:check`, `npm run test:unit`, `npm run check:data`, build như mục Luật an toàn.
- Không chạy `make e2e`, `make e2e-web`, `make seed`, `nm-mac`, không rebuild container. Manager sẽ chạy trên stack Mac.
- Không commit.

## Báo cáo khi xong

Danh sách route đã đổi, route đã giữ kèm lý do (endpoint công khai hoặc có dùng session), file test đã thêm hoặc sửa, kết quả từng lệnh gate
(số test pass), và các bẫy đã gặp.
