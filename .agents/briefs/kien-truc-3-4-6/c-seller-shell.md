# C — gộp dữ liệu layout Kênh Người Bán thành 1 lời gọi gateway

Đọc `AGENTS.md`, `web/CLAUDE.md`, skill `add-rpc` nếu cần. 3 tiến trình agy khác chạy song song. KHÔNG commit. KHÔNG chạy docker, `make up/e2e`, `nm-mac`.

## Phạm vi
`services/gateway/internal/**` (TRỪ `services/gateway/internal/config/**`), `web/src/app/(seller)/layout.tsx`, `web/src/features/seller/**`,
`web/src/lib/**`, `tests/e2e-web/**` (nếu thêm test), `docs/contracts.md` (mục REST seller).
**CẤM**: `services/gateway/cmd/**`, `services/gateway/internal/config/**`, `pkg/common/**` (A1 đang đổi JWT), `proto/`, service khác.

## Vấn đề (đã đo)
`web/src/app/(seller)/layout.tsx` mỗi lần chuyển trang gọi gateway: `requireSellerPortalSession` (`/api/v1/users/me`) rồi `Promise.all`
5 lời gọi: `loadSellerShop` (`/api/v1/seller/shop`), `loadSellerOrders(SELLER_ORDERS_PAGE_SIZE, 1, true)` (`/api/v1/seller/orders`),
`loadSellerPendingReturnsCount` (`/api/v1/seller/returns`), `loadUnreadChatCount` (`/api/v1/seller/chat/conversations`),
`loadSellerSiteSummaryServer` (`/api/v1/seller/site` …). Giới hạn 180 request/phút/user ở gateway bị chạm khi chuyển trang nhanh (journey s19).

## Yêu cầu
1. Gateway REST mới `GET /api/v1/seller/shell` (chỉ seller, shop lấy từ claims đã xác minh — không nhận shop_id từ client): gọi song song
   đúng các gRPC mà 5 endpoint trên đang gọi (dùng token người dùng như các endpoint đó), trả JSON gồm đủ dữ liệu layout cần: shop (cùng dạng
   `/api/v1/seller/shop`), dữ liệu để tính số đơn chờ xử lý, số yêu cầu trả hàng chờ, số tin nhắn chưa đọc, dữ liệu tóm tắt site.
   Không đổi proto. Tính là 1 request với rate limit.
2. **Giữ nguyên ngữ nghĩa huy hiệu hiện tại**: cách `resolveSellerPendingOrdersCount` tính (kể cả giới hạn từ một trang đơn hàng),
   `loadSellerPendingReturnsCount`, `extractSellerUnreadChatCount`, `summarizeSellerSite`. Hỏng một phần → trả phần còn lại, phần hỏng
   rơi về giá trị mặc định như từng loader hiện nay (vd. chat chưa đọc = 0), không làm hỏng cả layout.
3. Layout: sau `requireSellerPortalSession` chỉ gọi `/api/v1/seller/shell` (tổng 2 lời gọi gateway thay vì 6). **Giữ nguyên** nhánh
   token cũ (`isCurrentAccessTokenStale` + `SellerSessionSync`) và nhánh chưa có shop hoạt động (`loadMyShop`). Không đổi UI.
4. `docs/contracts.md`: thêm endpoint vào mục REST Kênh Người Bán (quyền, dạng phản hồi, hành vi lỗi từng phần).

## Test bắt buộc
Gateway: handler test (không phải seller → 403/401; shop từ claims; một gRPC lỗi → các trường còn lại vẫn trả); web: unit test ánh xạ
phản hồi → props `SellerShell` khớp kết quả cách cũ (cùng input).

## Kiểm tra phải xanh (dán kết quả)
- `cd services/gateway && gofmt -l . && go vet ./... && go test -race ./... && golangci-lint run ./...` (PATH có `~/.local/bin`).
- `cd web && npm run lint && npm run format:check && npm run test:unit && npm run check:data && NEXT_DIST_DIR=.next-c npm run build`,
  rồi hoàn nguyên `web/tsconfig.json` nếu build tự chèn dòng.
E2E và journey Claude chạy trên Mac sau.

## Báo cáo
File đã sửa, dạng JSON của `/api/v1/seller/shell`, số lời gọi gateway của layout trước/sau, output kiểm.
