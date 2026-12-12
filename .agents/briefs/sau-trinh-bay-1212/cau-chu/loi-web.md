# Swarm `loi-web`: câu báo lỗi của BFF (`web/src/lib/server`)

Đọc `common.md` cùng thư mục trước. Luật câu báo lỗi ở `docs/research/cau-chu/giong-van.md` §4: nói đúng nguyên nhân thật, rồi nói người dùng làm gì tiếp.

## Được sửa

- `web/src/lib/server/error-map.ts`
- `web/src/lib/server/errors.ts`
- Test của hai file này: `web/src/lib/server/security.test.mjs` hoặc một file test mới `web/src/lib/server/error-map-cau-chu.test.mjs`

**Không** sửa BFF route trong `web/src/app/api/**`, component hay service backend. Có thể đọc chúng để biết mã lỗi và HTTP status thật.

## Việc cần làm

### L4: 429 khi gửi mã OTP đổi email ra câu "OTP tài khoản ngân hàng"

`error-map.ts:483-488` hiện khớp `lower.includes("bank") || lower.includes("otp")`, nên lỗi `"too many email otp requests; please try again later"` (`services/user/internal/service/sessions_email.go:359`) bị gán câu ngân hàng, đè lên câu riêng của route `web/src/app/api/users/me/email/otp/route.ts`. Sửa sao cho câu ngân hàng chỉ dành cho lỗi OTP ngân hàng. OTP số điện thoại (`:447-461`) và OTP email phải ra câu đúng của chúng. Viết test cho cả 3 loại.

### L5: 415 và 413

- `errors.ts` `kindFromStatus` không có 415, nên 415 rơi về `unavailable` (503 "dịch vụ tạm gián đoạn"). Thêm kind cho 415, câu: "Định dạng tệp không được hỗ trợ. Vui lòng chọn ảnh JPG, PNG hoặc WebP." Định dạng lấy từ `services/gateway/internal/router/handlers_media.go:175`.
- 413: `errorResponse` dùng `e.safeMessage` (câu chung "Không thể xử lý yêu cầu…") trước `SAFE_MESSAGES[kind]`. Với kind `payload_too_large` và kind 415 mới, dùng câu của kind. Câu 413 phải nêu giới hạn dung lượng thật: tìm `mediaMaxUploadBytes` trong `services/gateway`. Nếu giới hạn khác nhau theo route thì câu không ghi số mà viết "Tệp vượt quá dung lượng cho phép. Vui lòng chọn tệp nhỏ hơn."
- Test: 413 và 415 ra đúng câu và đúng HTTP status (415 không được biến thành 503).

### C4: mã lỗi đang bị che bằng câu chung

Mỗi mã dưới đây: đọc service để biết chuỗi lỗi thật, gRPC code và HTTP status do gateway trả (`services/gateway/internal/httpx/response.go`). Sau đó thêm câu riêng (việc gì đã xảy ra, làm gì tiếp) và viết một test cho mỗi mã.

| Mã | Nơi phát (gợi ý, tự kiểm) | Hiện tại | Ghi chú |
|---|---|---|---|
| `CART_LIMIT_EXCEEDED` | `services/cart/internal/server/server.go:119` | câu chung | Câu nêu số mặt hàng tối đa nếu chuỗi lỗi có số |
| `VOUCHER_NEW_USER_ONLY` | `services/promotion` (lúc thanh toán) | câu chung | |
| `INVALID_PRICE` (giỏ hàng) | `services/cart` | câu chung | |
| `FLASH_SALE_QUEUE_FULL` | `services/promotion/internal/service/flash_queue.go` | "Bạn thao tác quá nhanh…" (bị kind 429 nuốt) | Mã cụ thể phải thắng kind 429 |
| `BUYER_BLOCKED_BY_SHOP` | `services/chat` | câu chung | |
| `REFUND_EXCEEDS_PAID` | `services/payment/src/error.rs:45,106,139` | không khớp qua gRPC vì chuỗi là "refund exceeds paid amount…" (không có tiền tố) | Khớp thêm theo chuỗi này |

Chi tiết từng mã ở `docs/research/cau-chu/kiem-ke-loi-thong-bao.md` §1a (nhóm A, B).

### Câu chung và câu lộ chữ kỹ thuật trong `error-map.ts`

- `:1119` "Yêu cầu xung đột với trạng thái hiện tại." đổi thành "Dữ liệu vừa thay đổi. Vui lòng tải lại trang và thử lại."
- Các câu ở `kiem-ke-loi-thong-bao.md` §1d mục 1 và 2 **thuộc `error-map.ts`** (không làm `siteError.ts`, file đó của phiên 1): bỏ đường dẫn nội bộ `/media/...`, tên cột `(cod_amount_vnd)`…, "chỉ mục tìm kiếm"; thêm bước tiếp theo cho câu nào còn thiếu. Giữ đúng nghĩa. Không đổi câu đang đúng.
- Rà nhanh `error-map.ts` theo glossary bổ sung 12/12 (ví dụ "xác thực" cho email/OTP/số điện thoại, "xác minh" cho giấy tờ/tên miền) và sửa chỗ lệch.

## Kiểm (chạy trong `web/`)

```bash
cd web
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/server/security.test.mjs   # và file test mới nếu có
npx eslint src/lib/server/error-map.ts src/lib/server/errors.ts <file test đã sửa>
npx prettier --check src/lib/server/error-map.ts src/lib/server/errors.ts <file test đã sửa>
npx tsc --noEmit -p . 2>&1 | tail -20   # quá 2 phút thì bỏ, ghi vào báo cáo
```

Test cũ đang khẳng định một câu bạn đổi thì cập nhật câu đó trong test, không xoá test.
