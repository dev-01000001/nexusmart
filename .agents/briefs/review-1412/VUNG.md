# Brief từng vùng của review-1412

Đọc `CHUNG.md` cùng thư mục trước. Mỗi agy nhận đúng một mục dưới đây, theo mã vùng ghi trong prompt.

## R1-pay: payment (Rust)

- **Worktree:** `/Users/Apple/nm-snap/rv1412-pay`.
- **Phạm vi:** `services/payment/**`, `proto/nexusmart/payment/v1/payment.proto`, `services/gateway/internal/router/handlers_payment.go` (phần nối với payment).
- **Bản sửa trong dải (đọc diff và brief tương ứng):**
  - T25 `359270a7`: clawback lấy `seller_available` trước; chặn rút tiền vượt `available − seller_fee_receivable` (L-31, L-32);
  - T26 `60d91245`: L-30, `buyer_withheld_vnd`;
  - T27 `7e4ead88` và T27j `4c5cd549`: L-29, `surcharge_refs`, `operation_total_vnd`, `affects_escrow`, `list_refunds` trả cả leg phụ phí;
  - T31 `f02097bf`: `withdrawable_vnd`;
  - T35 `dc518e70`: REF-03, REF-04(b), COD-02;
  - T39 `fa5f374b`: L-39;
  - `945843b8`: L-02 đối soát theo lô, L-06;
  - `713d3fa5`: L-19, tiền tố mã lỗi trong message gRPC.
- **Trọng tâm:**
  - mọi đường ghi sổ cân Nợ/Có;
  - không ghi trùng khi event hoặc RPC lặp lại;
  - số tiền không âm, không vượt số đã thu;
  - `list_refunds` theo `order_id`: người mua A có lấy được leg phụ phí của người mua B không, kể cả khi đoán hoặc chế `order_code`;
  - lời gọi bằng token service khác lời gọi bằng token người dùng ở đâu, và có lỗ nào ở chỗ khác đó không;
  - khoá dòng (`FOR UPDATE`) và thứ tự khoá giữa các đường chạy đồng thời: rút tiền, clawback, settle, release.
- **Test:** `cd services/payment && CARGO_BUILD_JOBS=2 cargo test` (unit). Test PG tự skip khi thiếu `DATABASE_URL`.

## R2-ord: order (Go)

- **Worktree:** `/Users/Apple/nm-snap/rv1412-ord`.
- **Phạm vi:**
  - `services/order/**`, gồm `queries/*.sql` và migration `0027`, `0028`;
  - `proto/nexusmart/order/v1/order.proto`;
  - phần order trong `services/gateway/internal/router/`.
- **Bản sửa trong dải:**
  - `3d190c47`: L-15 cộng tồn khi người bán nhận hàng trả, L-21 một event `return_updated`, L-26;
  - T23 `f6b2fd9b`: `EXCHANGE_PRICE_HIGHER`;
  - phần order của T26 `60d91245` và T27 `7e4ead88` (`lifecycle.go`, `returns.go`, `handlers.go`, hoàn phụ phí đổi địa chỉ, `ScanPendingAddressChanges`);
  - T35 COD-02;
  - T36 `329c69c3`;
  - T38 `fa5f374b` (`ShouldMarkOrderRefundedForReturn`);
  - `5fd1f7d5`: L-24, tên khách theo hồ sơ khách của cửa hàng;
  - `33a5db21`: ReserveStock và CreateShipment chỉ nhận token của order.
- **Trọng tâm:**
  - máy trạng thái đơn và return: không kẹt, không chuyển sai;
  - số tiền hoàn: hoàn một phần, phí khách chịu, phụ phí;
  - idempotency của consumer và watchdog;
  - outbox phát trong cùng transaction;
  - bản PG và bản bộ nhớ khớp nhau;
  - `ScanPendingAddressChanges` có hoàn lại lần nữa các dòng cũ `ABORTED` + `surcharge_paid` không (`surcharge_refund_done` mặc định FALSE);
  - L-24: người bán chỉ thấy tên khách của chính cửa hàng mình.
- **Test:** `cd services/order && go test -race ./...` (test PG tự skip).

## R3-svc: gateway, user, notification, chat, promotion, product, search, pkg/common

- **Worktree:** `/Users/Apple/nm-snap/rv1412-svc`.
- **Phạm vi:**
  - `services/{gateway,user,notification,chat,promotion,product,search,shipping}/**`;
  - `pkg/common/**`;
  - proto `chat`, `promotion`, `user`.
  - Phần payment và order của gateway thuộc R1 và R2, phần assistant thuộc R4.
- **Bản sửa trong dải:** xem `git log 0337f1c2..8e19863c` trên các thư mục này. Chính:
  - L-17 `8a42705d` (`ListStaffByCapability`, `internalRPCs`);
  - `63451376`: login handoff gắn với phiên nguồn còn sống;
  - `67d6bf01`: v-31, DNS subdomain;
  - L-27 `c335a656`: `user_used_count`, lấy max(Redis, PG);
  - L-28 `c70531dc`, `1936b26f`;
  - L-24 `5fd1f7d5` (phần chat và gateway);
  - L-19 `713d3fa5` (`httpx/response.go`);
  - `edfc19d5`: Flash Sale người bán chỉ thấy item của mình; hoa hồng danh mục cần `fees.category.write`;
  - `ff0a2b5e`, `13f39215`, `39ea971b`;
  - `add9fb20`: Web Push circuit breaker, chặn IP;
  - `eadaf8f6`: SSRF ảnh chat;
  - `8571c6b8`, `c373dc41`, `281282ef`: notification, một thư cho mỗi event;
  - L-18 `3d190c47`;
  - L-03 `b50f6b79`: khoá theo lô khi reindex;
  - `929540ff`: chuông thông báo người bán.
- **Trọng tâm:**
  - authz theo đối tượng ở mọi handler mới hoặc đã sửa;
  - allowlist RPC nội bộ đúng service gọi;
  - lỗi trả ra không lộ chi tiết nội bộ;
  - login handoff không bị dùng lại, không sống lâu hơn phiên nguồn;
  - SSRF: dải IP, redirect, DNS rebinding;
  - Redis và PG lệch nhau ở `user_used_count`;
  - reindex: deadlock, bỏ sót sản phẩm.
- **Test:** `go test -race ./...` trong từng module đã đổi.

## R4-ai: assistant

- **Worktree:** `/Users/Apple/nm-snap/rv1412-ai`.
- **Phạm vi:**
  - `services/assistant/**`, migration `000006`;
  - `proto/nexusmart/assistant/v1/assistant.proto`, các RPC mới: profile, public profile, conversations, handoff ticket, admin usage và controls;
  - phần assistant trong gateway;
  - BFF `web/src/app/api/**` có chữ `assistant`;
  - logic widget trong `web/src/features/**/assistant*`, chỉ đọc phần logic.
- **Trọng tâm:**
  - tool chỉ chạy bằng JWT của người mua, không có quyền riêng;
  - cô lập theo cửa hàng: profile, knowledge, hội thoại, thống kê. Người bán chỉ thấy hội thoại của cửa hàng mình. Admin controls cần đúng capability;
  - chữ do người bán nhập (greeting, knowledge, starter prompts, handoff topics) vào prompt hệ thống như thế nào. Prompt injection từ người bán sang người mua; lọc từ khoá cấm (`d5b4519d` fail closed);
  - PII hoặc mã SKU lọt vào input model hay log;
  - ngân sách và hạn mức theo cửa hàng; chi phí tính bằng số nguyên;
  - SSE: huỷ, timeout, dồn token;
  - prompt caching không trộn dữ liệu giữa các cửa hàng hay người mua.
- **Test:** `cd services/assistant && go test -race ./...`.

## R5-bff: web BFF và middleware

- **Worktree:** `/Users/Apple/nm-snap/rv1412-bff` (`web/node_modules` đã symlink).
- **Phạm vi:**
  - `web/src/app/api/**` (bỏ phần assistant, thuộc R4);
  - `web/src/lib/server/**`, `web/src/middleware.ts`.
  - Chỉ các file đổi trong dải: `git diff --stat 0337f1c2 8e19863c -- web/src/app/api web/src/lib/server web/src/middleware.ts`.
- **Trọng tâm:**
  - mỗi route mới hoặc đã sửa: kiểm phiên đăng nhập, chuyển `Authorization` xuống gateway, không tin `shop_id`/`user_id`/`buyer_id` client gửi khi gateway không tự lọc;
  - dữ liệu theo người dùng có `no-store` (L-14 và L-14b: `gw()` chỉ cache dữ liệu tham chiếu);
  - L-19: các mã `FLASH_SALE_QUEUE_FULL`, `REFUND_EXCEEDS_PAID`, `BUYER_BLOCKED_BY_SHOP`, `CART_LIMIT_EXCEEDED`, `VOUCHER_NEW_USER_ONLY`, `INVALID_PRICE` đi từ gateway (status và kind) qua route tới câu báo người dùng thấy. Truy từng mã, ghi mã nào rơi vào câu chung;
  - upload lớn qua middleware (`504e4c36`);
  - `orders.server.ts` và route `app/api/orders/**`: leg hoàn tiền phụ phí (T27j), sku lookup theo lô 100 (`lib/catalog.ts`).
- **Test:** `cd web && npm run test:unit`.

## R6-ui: web UI và logic phía client

- **Worktree:** `/Users/Apple/nm-snap/rv1412-ui` (`web/node_modules` đã symlink).
- **Phạm vi:**
  - `web/src/features/**`, trừ assistant và trừ `features/**/server`;
  - `web/src/app/(site|seller|admin|shop)/**`, trừ `app/api`;
  - `web/src/components/**`, `web/src/lib/**` không phải server.
  - Chỉ các file đổi trong dải.
- **Trọng tâm:**
  - tiền hiển thị: VND nguyên, không phép chia số thực ra số lẻ, tổng khớp;
  - Flash Sale: chỉ lấy trạng thái từ khung đang chạy (`0337f1c2`); nhãn khung giờ qua ngày (`f825f524`); cửa hàng hơn 500 sản phẩm (`41edd570`, `buildShopFlashSlots`). Tìm các chỗ anh em còn cắt ở 500 sản phẩm: `sites.ts`, `siteContext`, `catalog.ts`, `shopSearch.ts`, nhãn dòng giỏ và đơn;
  - trình sửa website (phiên 1): undo/redo, kéo thả, xuất bản, khôi phục, chặn rời trang khi chưa lưu, `previewSelectableSections`, quick-add trang vào menu;
  - tài chính người bán: "Có thể rút" dùng `withdrawable_vnd`, nút rút tiền ở 0₫;
  - hiển thị leg hoàn tiền và nhãn trạng thái đơn (`orderMeta.ts`);
  - lệch hydrate: `Date.now()`, locale, `Math.random` trong lúc render;
  - chữ hiện cho người dùng xưng "bạn" (`.agents/briefs/thuat-ngu-chuan/glossary.md` và `docs/research/cau-chu/`): chỉ liệt kê, không phải trọng tâm.
- **Test:** `cd web && npm run test:unit`.
