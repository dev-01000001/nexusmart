# T15 — L-19: mã lỗi nghiệp vụ đi tới web đúng mã, phần backend và `error-map.ts`

Đọc `CHUNG.md` trước. Bằng chứng chi tiết: `docs/research/on-dinh-dong-goi/agy-chuyen-giao.md` mục 4–7.

## Được sửa
- `services/gateway/internal/httpx/response.go`, test cùng package.
- `services/payment/src/error.rs` (kể cả `#[cfg(test)]` trong file).
- `web/src/lib/server/error-map.ts`, test mới cùng thư mục.

**Không sửa** các file thuộc phiên 4: `web/src/features/commerce/*` (`checkoutErrors.ts`, `cartEnrich.ts`), `web/src/app/api/cart/**`, `web/src/app/api/checkout/**`, `web/src/app/api/chat/**`. Phiên 4 sẽ sửa các route đó theo bảng mã trong báo cáo của bạn.

## Yêu cầu
1. Gateway `response.go`:
   - `codes.ResourceExhausted` có tiền tố `FLASH_SALE_QUEUE_FULL:` → HTTP 429, `error.code = "FLASH_SALE_QUEUE_FULL"`, giữ câu của promotion. ResourceExhausted khác giữ nguyên `RESOURCE_EXHAUSTED`.
   - `codes.FailedPrecondition` bóc thêm `REFUND_EXCEEDS_PAID`, `CART_LIMIT_EXCEEDED`, `INVALID_PRICE` theo đúng cách các mã đã có trong `extractDomainCode` (giữ HTTP status mà nhánh FailedPrecondition đang dùng).
   - Kiểm `BUYER_BLOCKED_BY_SHOP` (PermissionDenied) và `VOUCHER_NEW_USER_ONLY` đã được bóc; nếu thiếu đường nào thì bổ sung.
2. Payment `error.rs`: `RefundExceedsPaid` qua gRPC mang tiền tố `REFUND_EXCEEDS_PAID: ` giống `InsufficientBalance`, `PayoutPendingExists`. Rà các biến thể khác trong `to_tonic_status()` có `error_code()` riêng mà message gRPC thiếu tiền tố: liệt kê trong báo cáo, chỉ sửa biến thể nào gateway hoặc web đang so theo mã.
3. `error-map.ts`: thêm câu riêng cho `FLASH_SALE_QUEUE_FULL`, `BUYER_BLOCKED_BY_SHOP`, `CART_LIMIT_EXCEEDED`, `VOUCHER_NEW_USER_ONLY` (đặt trước nhánh chung `lower.includes("voucher")`), và cho `REFUND_EXCEEDS_PAID` khớp cả mã lẫn message thật của Rust. Câu theo `.agents/briefs/thuat-ngu-chuan/glossary.md`; `VOUCHER_NEW_USER_ONLY` dùng lại đúng câu đang có ở `web/src/app/api/vouchers/[id]/save/route.ts`. Đề xuất:
   - `FLASH_SALE_QUEUE_FULL`: "Hàng chờ Flash Sale đã đầy. Vui lòng thử lại sau ít phút."
   - `BUYER_BLOCKED_BY_SHOP`: "Cửa hàng hiện không nhận tin nhắn từ tài khoản của bạn."
   - `CART_LIMIT_EXCEEDED`: "Giỏ hàng đã đủ số sản phẩm tối đa. Hãy bớt sản phẩm rồi thêm lại."
4. Test viết trước cho từng mã ở cả ba nơi (gateway: gRPC status → HTTP + code; Rust: `status.message()` bắt đầu bằng tiền tố; web: code/message → câu tiếng Việt).
5. Báo cáo có bảng: mã | gRPC code | HTTP status | `error.code` | câu tiếng Việt | route web của phiên 4 đang che mã này (`file:dòng`, lấy từ mục 4–7).

Mã việc cho báo cáo: `t15-l19-error-codes`.
