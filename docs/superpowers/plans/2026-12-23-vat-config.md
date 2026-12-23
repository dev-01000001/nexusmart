# VAT Config Implementation Plan

> Thực thi bằng agy qua `scripts/agy.sh` (CLAUDE.md), hai worker song song: Task 1–2 (backend) và Task 3–4 (web). Claude Code review và nghiệm thu (Task 5).

**Goal:** Admin đặt mức thuế GTGT toàn sàn; checkout, chi tiết đơn và hóa đơn PDF hiện phần thuế đã gồm trong tổng.

**Architecture:** Lịch thuế và cột chụp `orders.vat_bps` nằm ở `order`. `vat_vnd` tính lúc trả dữ liệu. Tổng tiền, phí, hoa hồng, thanh toán không đổi.

**Tech Stack:** Go, sqlc, Protobuf, gopdf, Next.js 15.

**Spec:** `docs/superpowers/specs/2026-12-23-vat-config-design.md`

## Global Constraints

- Mức thuế 0..2000 bps. Công thức: `(total*bps + (10000+bps)/2) / (10000+bps)`, số nguyên.
- Nhãn: `Đã gồm thuế GTGT (8%)`; mức lẻ dùng dấu phẩy: `(8,5%)`. Ẩn khi `vat_bps` hoặc `vat_vnd` bằng 0.
- Tuyệt đối không đổi `total_payable_vnd`, `commission_vnd`, `payment_fee_vnd` hay số tiền gửi sang `payment`.
- Quyền: `fees.payment.read` / `fees.payment.write`, không thêm capability.
- Không thêm phụ thuộc. Worker không commit, không chạy `make up|seed|e2e|e2e-web|test-db`, không đụng container.

## Hợp đồng dùng chung (đã chốt)

```proto
// Order
int32 vat_bps = 44;  // Immutable VAT rate snapshot; prices already include VAT.
int64 vat_vnd = 45;  // VAT portion inside total_payable_vnd, derived from vat_bps.

message VatRateItem {
  string id = 1;
  int32 vat_bps = 2;
  google.protobuf.Timestamp effective_from = 3;
  string created_by = 4;
  string note = 5;
  google.protobuf.Timestamp created_at = 6;
}
message GetVatConfigRequest { bool include_history = 1; } // true cần fees.payment.read
message GetVatConfigResponse { int32 current_vat_bps = 1; repeated VatRateItem history = 2; }
message SetVatRateRequest { int32 vat_bps = 1; google.protobuf.Timestamp effective_from = 2; string note = 3; }
message SetVatRateResponse { VatRateItem rate = 1; }
```

| REST | Quyền | Trả về |
|---|---|---|
| `GET /api/v1/vat-rate` | Công khai | `200 {"vat_bps":800}`, không có trường nào khác |
| `GET /api/v1/admin/fees/vat` | `fees.payment.read` | `200 {"current_vat_bps":800,"history":[{"id","vat_bps","effective_from","created_by","note","created_at"}]}` |
| `POST /api/v1/admin/fees/vat` | `fees.payment.write` | body `{"vat_bps","effective_from","note"}`; `201 {"rate":{...}}`; thiếu `vat_bps` hoặc ngoài 0..2000 → `400` |

Đơn hàng trong REST có thêm `"vat_bps"` và `"vat_vnd"`, trả cho người mua, người bán và quản trị.

## Review Focus

- Đổi mức thuế sau khi đặt: đơn cũ giữ mức cũ.
- Mức hẹn giờ tương lai: chưa áp dụng cho đơn mới.
- Đổi địa chỉ COD làm đổi tổng tiền: `vat_vnd` theo tổng mới.
- Người mua thấy thuế (trường phí thanh toán đang bị che với người mua, không chép theo).
- Admin gõ `8` nghĩa là 8%, không phải 8 bps; `8,5` và `8.5` đều được.

### Task 1: Lịch thuế, snapshot và RPC ở `order`

**Files:** `proto/nexusmart/order/v1/order.proto`, `gen/go` (sinh), `pkg/common/auth/auth.go` + `grpc_trust_test.go`, `services/order/migrations/0030_vat_rates.sql`, `services/order/queries/*.sql`, `services/order/sqlc.yaml`, `services/order/internal/{store,service,invoicepdf}`.

**Interfaces — Produces:** hợp đồng ở trên; Go `invoicepdf`/`service` dùng chung một hàm `VATIncluded(totalVND int64, bps int32) int64`.

- [ ] Test trước: `VATIncluded` với (540000,800)=40000, (108000,800)=8000, (100000,1000)=9091, (1,800)=0, (0,800)=0, (540000,0)=0.
- [ ] Bảng `vat_rates` (id, seq, vat_bps CHECK 0..2000, effective_from, created_by, note, created_at) chỉ thêm dòng; `orders.vat_bps INT NOT NULL DEFAULT 0` CHECK 0..2000. Không seed dòng nào.
- [ ] RPC `GetVatConfig`, `SetVatRate`: kiểm capability trong service; đặt vào đúng một danh sách trong `auth.go`.
- [ ] Checkout đọc mức thuế một lần, trước khi giữ hàng hay khuyến mãi, và ghi vào `InsertOrderParams`. Lỗi DB thì hủy checkout như lỗi phí thanh toán.
- [ ] `aggregateToProtoForCaller` luôn trả `vat_bps`, `vat_vnd`, không qua `showFees`. Soát mọi SQL viết tay scan cột của `orders` và `store/memory.go`.
- [ ] PDF: dòng thuế ngay dưới "Tổng thanh toán", trước phần hoàn tiền; chừa thêm chỗ trong `totals()`; giữ câu chân trang.
- [ ] Test Postgres: mức mặc định 0; hai dòng cùng `effective_from` thì dòng sau thắng; dòng tương lai chưa áp dụng; đơn giữ mức cũ sau khi đổi. Test checkout: bật 8% không đổi tổng tiền, phí, hoa hồng, số tiền gửi `payment`. Test `ops` gọi `SetVatRate` bị `PermissionDenied`.

### Task 2: Gateway và hợp đồng

**Files:** `services/gateway/internal/router/{router,handlers_order,audit_before}.go`, `services/gateway/internal/middleware/audit.go`, `docs/contracts.md`.

- [ ] Ba route ở bảng REST; `auditTargetType` trả `vat_rate` cho `fees/vat`; audit-before ghi mức thuế trước khi đổi.
- [ ] `orderDTO` thêm `vat_bps`, `vat_vnd` cho mọi người được xem đơn. Test với token người mua.
- [ ] Test: route công khai chỉ có khóa `vat_bps`; `ops` GET được, POST bị `403`; POST thiếu `vat_bps` bị `400`; POST `0` được `201`.
- [ ] Cập nhật `docs/contracts.md`.

### Task 3: Trang quản trị

**Files:** `web/src/app/api/admin/fees/vat/route.ts` (mới), `web/src/features/admin/{AdminFeesPanel.tsx,AdminConfigValidators.ts}`, nhãn nhật ký thao tác, `web/src/lib/gateway-types.ts`.

- [ ] Mục "Thuế GTGT" trong `AdminFeesPanel` sau "Phí thanh toán": mức đang áp dụng, form (mức thuế %, bắt đầu hiệu lực, ghi chú), bảng lịch sử có trạng thái qua `resolveFeeScheduleStatuses`. `ops` chỉ xem.
- [ ] `parseVatPercentToBps(input: string): number | null`: `"8"`→800, `"8,5"`→850, `"8.5"`→850, `"0"`→0, `"20"`→2000, `"20.01"`/`"-1"`/`""`/`"abc"`/`"8.123"`→null.
- [ ] Nhật ký thao tác có nhãn tiếng Việt cho `vat_rate`.
- [ ] Cập nhật số đếm BFF route (288 → 289) ở `web/CLAUDE.md`.

### Task 4: Trang thanh toán và chi tiết đơn

**Files:** `web/src/lib/vat.ts` + `vat.test.mjs` (mới), `web/src/app/(site)/s/[host]/checkout/{page,CheckoutClient}.tsx`, `web/src/features/account/OrderDetailClientView.tsx`, `web/src/features/seller/SellerOrderDetailClient.tsx`, kiểu và hàm map đơn hàng liên quan.

- [ ] `vatIncludedVnd(total: number, bps: number): number` cùng bộ ca kiểm với Task 1; `vatLabel(bps: number): string` → `Đã gồm thuế GTGT (8%)`, 850 → `Đã gồm thuế GTGT (8,5%)`.
- [ ] `page.tsx` đọc `GET /api/v1/vat-rate` song song với `payment-methods`; lỗi thì coi như không có dòng thuế. Dòng nằm dưới "Tổng thanh toán", ẩn khi đang tính lại.
- [ ] Chi tiết đơn của người mua và người bán đọc `vat_vnd`, `vat_bps` từ backend, không tự tính.

### Task 5: Nghiệm thu (Claude Code)

- [ ] Đọc diff; `make lint`, `make test`, `make test-db` (grep `skipping`), cổng tĩnh và build web.
- [ ] `make e2e`, `make e2e-web` trên stack audit.
- [ ] Trình duyệt thật: admin đặt 8% → đặt đơn COD → xem đơn hai phía → mở PDF → đổi mức → đơn cũ giữ 8% → trả về 0%.
- [ ] Commit trên `main`. Chỉ push khi chủ dự án đồng ý.
