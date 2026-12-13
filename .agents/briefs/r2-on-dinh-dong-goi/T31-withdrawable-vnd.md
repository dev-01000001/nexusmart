# T31 — `withdrawable_vnd` trong số dư người bán (tàu 4)

Đọc `CHUNG.md` cùng thư mục trước. Theo `AGENTS.md`, đổi API thì sửa `proto/` trước, chạy `make proto`, rồi cập nhật
`docs/contracts.md` trong cùng thay đổi.

## Vì sao

Từ T25 (L-31), rút tiền bị chặn khi số tiền xin rút vượt `available − fee_receivable`:
- `validate_seller_payout_balance` gọi `compute_withdrawable_seller_balance_vnd` ở
  `services/payment/src/domain.rs:1481-1504`;
- vượt mức thì trả 409 `INSUFFICIENT_BALANCE`.

Nhưng `GET /api/v1/seller/balance` chỉ trả `available_vnd` thô. Khi shop đang nợ phí trả hàng, UI tài chính người bán
hiện số cao hơn số rút được thật, người bán bấm rút thì nhận 409. Phiên 3 cần một trường mới để hiện đúng số rút được.

## Việc

1. **proto:** thêm `int64 withdrawable_vnd = 6;` vào `GetSellerBalanceResponse`
   (`proto/nexusmart/payment/v1/payment.proto:256`), rồi chạy `make proto`.
2. **payment:**
   - `ledger.rs` `get_seller_balance` (khoảng dòng 1353) đọc thêm số dư `seller_fee_receivable:<shop>`. Dùng đúng
     công thức dấu của `lock_and_get_seller_fee_accounts_tx`: `debit_vnd − credit_vnd`, vì đây là tài khoản ASSET.
     Đây là hàm chỉ đọc, không khoá, không tạo tài khoản.
   - Thêm `withdrawable_vnd` vào `SellerBalance` (`ledger.rs:1163`). Tính bằng
     `compute_withdrawable_seller_balance_vnd(available_vnd, fee_receivable_vnd)`, không viết công thức thứ hai.
   - `grpc.rs` (khoảng dòng 537) trả trường mới. Sửa mọi chỗ dựng `SellerBalance` hoặc `GetSellerBalanceResponse` để
     build và test xanh.
3. **gateway:** `handleSellerBalance` (`services/gateway/internal/router/handlers_payment.go:728`) trả thêm
   `"withdrawable_vnd"`.
4. **`docs/contracts.md`:**
   - dòng `GET /api/v1/seller/balance` (khoảng dòng 436) thêm `withdrawable_vnd`;
   - ghi một câu: `withdrawable_vnd = max(0, available_vnd − nợ phí)`, và đây là trần của `POST /api/v1/seller/payouts`.

## Không làm

- Không đổi logic chặn rút tiền.
- Không thêm trường nào khác.
- Không sửa `web/`: phiên 3 làm UI.
- Không sửa `services/assistant`.

## Test

Mỗi test phải đỏ trước khi sửa và xanh sau khi sửa.

- **payment, test PG** trong file test có sẵn gần nhất về rút tiền hoặc nợ phí, ví dụ
  `tests/pg_payout_bank_snapshot_guard.rs` hoặc test L-31 của T25. Tìm bằng `rg seller_fee_receivable tests`. Shop có
  available 190.000 và nợ phí 30.000, kỳ vọng:
  - `get_seller_balance` trả `available_vnd = 190000`, `withdrawable_vnd = 160000`;
  - không nợ phí thì `withdrawable_vnd == available_vnd`;
  - nợ phí lớn hơn available thì `withdrawable_vnd = 0`.
- **gateway:** unit test JSON có `withdrawable_vnd` lấy từ response gRPC.

## Thư mục

- Được sửa: `proto/nexusmart/payment/v1/payment.proto`, `gen/go/` (sinh lại), `services/payment/`,
  `services/gateway/`, `docs/contracts.md`.
- Cấm sửa mọi thứ khác.
- Không commit. Không chạy docker, `make test-db` hay `make e2e`.

## Kiểm

Các lệnh sau phải chạy xanh:
- `buf lint`;
- `make proto` không để diff lạ;
- payment: `cargo fmt --all -- --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`;
- gateway: `gofmt -l`, `golangci-lint run ./...`, `go test -race ./...`;
- `go build ./...` ở mọi module Go có import `paymentv1`.

## Báo cáo

Ghi `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t31-withdrawable-report.md`:
- diff tóm tắt;
- `file:dòng`;
- test đỏ rồi xanh;
- kết quả các lệnh kiểm.
