# B1–B5: sửa backend theo review-1412

## Luật chung cho mọi việc B

- **Nhánh:** `fix/review-1412`.
- **Worktree:** `/Users/Apple/Document/nexusmart-rv1412-fix`. Lệnh `go` chạy trong thư mục module (`services/<x>`), không chạy ở root.
- **Đọc trước:** `AGENTS.md`; nếu làm `services/payment/` thì đọc thêm `services/payment/CLAUDE.md`.
- **Báo cáo gốc của reviewer.** Mỗi báo cáo có file:dòng, kịch bản lỗi và code test chứng minh ở phần phụ lục:
  - `/Users/Apple/Document/nexusmart/.runs/review-1412/R1-pay.md`
  - `/Users/Apple/Document/nexusmart/.runs/review-1412/R2-ord.md`
  - `/Users/Apple/Document/nexusmart/.runs/review-1412/R3-svc.md`

  Manager đã tự kiểm các mã được giao; đó là lỗi thật.
- **Nhiều agy cùng sửa worktree này, mỗi agy giữ một tập thư mục riêng:**

  | Việc | Thư mục |
  |---|---|
  | B1 | `services/payment/**` |
  | B2 | `services/order/**` |
  | B3 | `services/notification/**` |
  | B4 | `services/user/**` |
  | B5 | `services/search/**` |
  | A1 (đang chạy) | `services/assistant/**`, `services/gateway/**` |
  | F1, F2, W1–W4 (đang chạy) | `web/**`, `tests/ui-flows/**` |

  Chỉ sửa trong thư mục của việc mình. Cần đổi `proto/`, `pkg/common/`, `docs/contracts.md` hay service khác thì dừng, ghi vào báo cáo. Không tự sửa.
- **Cấm:**
  - `git commit`, `git stash`, `git checkout`;
  - docker, `make up|seed|e2e|e2e-web|test-db`, `scripts/test-db.sh`.
  - Manager tự chạy test Postgres/Redis/NATS thật sau khi bạn báo xong.
- **Test viết trước.**
  - Ở nơi chạy được không cần DB (MemoryStore của order, hàm thuần, `httptest`), chạy đỏ, chép output đỏ, rồi sửa, rồi chạy xanh.
  - Test Postgres:
    - viết theo khung test PG đã có của service;
    - lấy code test trong phụ lục báo cáo làm gốc, **đảo assertion về hành vi đúng** (test của reviewer đang khẳng định lỗi);
    - đặt tên `TestRV1412_*` (Go) hoặc `pg_rv1412_*` (Rust), không dùng tiền tố `zz_`;
    - phải biên dịch được và tự skip khi thiếu biến DB.
  - Ghi trong báo cáo tên từng test PG để manager chạy.
- **Migration:** chỉ thêm file mới, forward-only, đúng kiểu đánh số của service. Sửa SQL của sqlc thì chạy `sqlc generate` trong thư mục service, không sửa tay file sinh.
- **Kiểm tra trước khi báo xong:**
  - Go: `gofmt -l .` rỗng, `golangci-lint run ./...`, `go test -race ./...`.
  - Rust payment: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`.
  - Trước khi chạy lệnh thì export `PATH="$HOME/.local/bin:$HOME/go/bin:$HOME/.cargo/bin:$PATH"`.
- **Comment** viết tiếng Anh. **Tiền** là `int64` VND. **Chữ cho người dùng** theo `.agents/briefs/thuat-ngu-chuan/glossary.md`.
- **Báo cáo** ghi vào `/Users/Apple/Document/nexusmart/.runs/review-1412/<B?>-report.md`, gồm:
  - file:dòng đã đổi;
  - test mới hoặc đã sửa;
  - output đỏ rồi xanh;
  - lệnh kiểm tra và kết quả;
  - danh sách test PG cho manager chạy;
  - phần bỏ qua và lý do.

## B1: payment (R1-pay-01, 02, 03, 05)

1. **R1-pay-01 (P1).** `decide_seller_payout` nhánh APPROVE (`service.rs:6100-6170`) giải ngân 100% `seller_payout_hold` mà không xét `seller_fee_receivable:<shop>`.
   - Luật đúng, đồng nhất với L-31 ở `request_seller_payout`: khi duyệt, nếu shop đang nợ phí (`seller_fee_receivable > 0`) mà lệnh rút chưa trừ công nợ, thì **từ chối duyệt** bằng `FailedPrecondition` có mã lỗi riêng.
   - Tiền giữ ở `seller_payout_hold` không được chuyển đi.
   - Kế toán từ chối lệnh (REJECT, tiền về số dư khả dụng); người bán gửi lại yêu cầu, lần này đã trừ công nợ.
   - Không tự trừ công nợ trong lúc duyệt.
   - Nếu mã lỗi mới phải ánh xạ ở gateway (`services/gateway/internal/httpx/response.go`) thì ghi vào báo cáo. A1 đang giữ file đó.
   - Khoá `seller_fee_receivable` theo đúng thứ tự khoá tài khoản sổ cái đã có (thứ tự chữ cái, xem R1-pay.md mục 2).
2. **R1-pay-02 (P2).** Trong `import_cod_reconciliation`, `process_single_cod_reconciliation_row` khoá `payment_shop_allocations` trước `payments`, ngược thứ tự toàn cục `payments -> payment_shop_allocations`.
   - Sửa: khoá `payments` (`FOR UPDATE`, hoặc mức khoá các luồng khác đang dùng) **trước**, rồi mới tới allocation.
   - Lỗi `40P01` không được nuốt thành `missing_local` hay `cod_row_error`: trả lỗi để dòng đó thử lại hoặc báo lỗi thật.
3. **R1-pay-03 (P2).** Hai người phê duyệt F11 bị vượt rào khi chia lệnh hoàn giữa thanh toán gốc và phụ phí `address-surcharge:*` của cùng đơn.
   - Sửa theo hướng của reviewer:
     - tổng 24 giờ (`rolling_24h_manual_sum_vnd`) cộng trên mọi `payment_id` liên kết cùng đơn, dùng đúng điều kiện khớp chặt của T27j (`service.rs:5043-5056`);
     - khoá trước cả nhóm bằng `lock_payment_groups_tx`, `ORDER BY id ASC`.
   - Áp dụng cho cả hoàn thủ công của admin lẫn lệnh do order gửi có `require_approval_if_large`.
4. **R1-pay-05 (P3).** `DecideRefundApproval` (`service.rs:3994-3999`) phải dùng `validate_create_refund_eligibility`, để lỗi trả về là `FailedPrecondition("REFUND_EXCEEDS_PAID: ...")` giống L-39.

**Không làm:** R1-pay-04 (ở gateway, giao cho A1 sau).

## B2: order (R2-ord-01, 02, 03, 04). Ưu tiên cao nhất, có P0

Bốn lỗi cùng đụng `returns.go`, `address_update.go`, `handlers.go`, nên một agy làm cả bốn.

**Ràng buộc chung cho B2:**
- Mọi test L-38, T38, T27*, T35 hiện có phải xanh.
- Không đổi định dạng khoá `order-return-refund:<ord>[:r<n>][:<paymentID>]`, vì notification đang tách khoá này.
- Không đổi proto.

1. **R2-ord-01 (P0, hoàn thừa).**
   - Lỗi: `recomputeUncreatedLegAmount` (`address_update.go:2239-2279`) chặn trần leg chính bằng `TotalPayable − phụ phí − đã cam kết`, không trừ phí trả hàng người mua chịu (`buyer_fee_withheld_vnd`).
   - Trong khi đó nhánh lập kế hoạch (`returns.go:1476-1488`) tính `orderNetCap = grossCap − buyerFee`.
   - Sửa: tách **một** hàm tính trần ròng toàn đơn, cho cả nhánh lập kế hoạch lẫn nhánh tính lại khi gặp `REFUND_EXCEEDS_PAID` dùng chung. Không chép công thức sang chỗ thứ hai.
   - **Test đỏ trước** (MemoryStore + payment giả):
     - Đơn VietQR 338.000₫. Có sẵn hoàn thủ công 100.000₫ đang PENDING; lưu ý `fetchCommittedRefundsForOrder` có tính PENDING.
     - Trả toàn bộ, phí ship trả hàng 18.000₫, người mua chịu.
     - Lần gọi `CreateRefund` đầu gặp `REFUND_EXCEEDS_PAID`.
     - Kỳ vọng: leg được tính lại là **220.000₫**, tức tổng hoàn toàn đơn 320.000₫, không phải 238.000₫.
   - Thêm một ca có phụ phí đổi địa chỉ.
2. **R2-ord-02 (P1).** Hoàn thủ công ngoài đang PENDING (chưa giải ngân) bị coi là đã hoàn xong.
   - Hậu quả: yêu cầu trả hàng sang REFUNDED và `RefundDone = true` quá sớm; đơn trả một phần sang COMPLETED với đủ `coins_reward` và bỏ qua `ReleasePromotionShop`.
   - Kỳ vọng: yêu cầu trả hàng chỉ có hoàn PENDING bên ngoài che phủ thì **không** sang REFUNDED và **không** `RefundDone`; nó chờ hoàn đó tất toán (hoặc thất bại thì tạo leg). Đơn không sang COMPLETED với đủ xu.
   - Sửa cả Postgres store lẫn MemoryStore (`postgres_returns.go:417-439, 937, 959`; `memory_returns.go:285-305, 697, 715`) cho khớp nhau.
3. **R2-ord-03 (P2).** `refundAddressChangeSurcharge` (`address_update.go:1874-1918`) bỏ qua `CreateRefundResponse`.
   - Kết quả `REFUND_STATUS_FAILED` (gRPC vẫn OK) phải không đặt `surcharge_refund_done = TRUE`, để lần quét sau thử lại.
   - Lần thử lại cần idempotency key mới theo kiểu `:r<n>` hiện có, nếu key cũ đã gắn với refund FAILED.
   - Ghi rõ cách chọn trong báo cáo.
4. **R2-ord-04 (P3).** `clawbackCompletedOrderRewardOnRefund` (`handlers.go:478-483`) phải thu hồi xu thưởng cả khi T38 đã đặt `PaymentStatus = REFUNDED` do có `buyer_fee_withheld_vnd`.
   - Điều kiện so sánh phải tính cả phí người mua chịu, khớp `shouldMarkOrderRefundedForReturnTx`.

## B3: notification (R3-svc-03, 04, 05)

1. **R3-svc-03 (P2).**
   - Lỗi: các leg hoàn của một lần trả hàng (`order-return-refund:<ord>` và `order-return-refund:<ord>:<paymentID>`) dùng chung khoá `return-refund-done:<ord>`. Leg nào tất toán trước sẽ chiếm khoá, và thông báo chứa tổng bị mất.
   - **Kết quả người mua phải thấy:**
     - đúng **một** in-app và **một** email cho mỗi yêu cầu trả hàng đã hoàn xong;
     - số tiền là **tổng** đã hoàn của yêu cầu đó (215.000₫ trong ví dụ của reviewer);
     - không phụ thuộc leg nào tất toán trước;
     - đơn một leg vẫn chỉ nhận một thông báo như hiện nay, không trùng giữa `payment.refund_settled` và `order.return_updated(REFUNDED)`.
   - **Hướng gợi ý:**
     - với khoá có tiền tố `order-return-refund:`, `payment.refund_settled` **không** báo người mua nữa;
     - `order.return_updated(REFUNDED)` là nguồn duy nhất báo người mua và mang tổng tiền.
     - Trước khi làm, kiểm hai điều: payload `order.return_updated(REFUNDED)` có mang số tiền hoàn và phương thức không, và nó có luôn được phát sau khi mọi leg đã tất toán không.
     - Nếu thiếu dữ liệu (phải đổi order hoặc proto) thì dừng, ghi báo cáo, không tự đổi thư mục khác.
   - Hoàn không phải do trả hàng (huỷ đơn, hoàn thủ công) giữ nguyên hành vi.
2. **R3-svc-04 (P2).** Web Push (`notification.go:570-603, 723-774`) phải tôn trọng `DedupKey` của in-app: khi `InsertNotification` trùng `(user_id, dedup_key)` và không tạo bản ghi mới thì không gửi Web Push. Giữ nguyên sửa lỗi L-18 (Web Push vẫn gửi khi SMTP phải thử lại).
3. **R3-svc-05 (P2).** `services/notification/internal/push/webpush.go`:
   - `isDisallowedPushIP` chặn thêm `::/96`, `::ffff:0:0:0/96`, `fec0::/10`, `192.88.99.0/24`. Đối chiếu `services/chat/internal/validator/image.go:55-88`; chỉ đọc file đó, không import chéo service.
   - `ValidateEndpointURL`:
     - bỏ dấu `.` cuối hostname trước khi kiểm;
     - từ chối hostname một nhãn (`payment`);
     - từ chối `localhost.`, `metadata.google.internal.`.
   - Test bảng cho từng ca.

## B4: user (R3-svc-02, R3-svc-06)

1. **R3-svc-02 (P2).** `RefreshToken` (`server.go:1044-1053`) và `ChangePassword` giữ phiên (`governance.go:808-819`) đặt lại `ExpiresAt = now + 7 ngày`. Vì vậy phiên sinh ra từ login handoff (`google_oauth.go:1218-1244`, đã cắt theo hạn phiên nguồn) sống lâu hơn phiên nguồn.
   - **Quyết định của manager:** chỉ giới hạn các phiên sinh từ handoff. Đăng nhập thường **giữ nguyên** refresh trượt 7 ngày, không đổi trải nghiệm người dùng.
   - Cách làm:
     - thêm migration mới (`0021_…`) với một cột hạn trần nullable trên `refresh_tokens`;
     - handoff ghi cột đó bằng hạn đã cắt;
     - mỗi lần xoay (`RefreshToken`, `ChangePassword`) chép cột sang token mới và đặt `ExpiresAt = min(now + RefreshTTL, hạn trần)`;
     - token có cột NULL giữ hành vi cũ.
   - Sửa `queries/*.sql` rồi chạy `sqlc generate`.
   - **Test:**
     - unit: phiên handoff còn 2 giờ, `RefreshToken` một lần → hạn token mới ≤ hạn phiên nguồn;
     - unit: đăng nhập thường xoay → hạn mới = `now + 7 ngày`;
     - một test PG cho câu SQL mới.
2. **R3-svc-06 (P2, prod đang `CF_MODE=mock`).** `LiveClient.EnsureSubdomainRecord` (`cloudflare/live.go:219-238`) truy vấn `?type=CNAME&name=…`, nên nhánh phát hiện bản ghi không phải CNAME là code chết.
   - Sửa: truy vấn theo `name` không kèm `type`, để bản ghi A/AAAA/TXT có sẵn trả `ErrDNSRecordConflict` và lỗi `409 SUBDOMAIN_TAKEN`.
   - Test bằng `httptest` (lấy từ phụ lục A5, đảo assertion).

## B5: search (R3-svc-01)

**R3-svc-01 (P2).**
- Lỗi:
  - `processReindexBatch` (`indexer.go:1571-1662`) khoá `LockLiveProductsForMeiliRefresh` (chỉ dòng live) trước, rồi mới `UpsertProductFromReindex` các sản phẩm có id nhỏ hơn;
  - như vậy thứ tự khoá dòng bị đảo so với các writer khoá tăng dần (`HandleShopDiscountChanged`, `reindexCategoryBranchTx`) và có thể gây deadlock `40P01`.
- Sửa: mọi dòng `products` của lô bị khoá theo **một** thứ tự tăng dần duy nhất trước khi ghi, gồm cả dòng `deleted = TRUE` và dòng chưa tồn tại. Ví dụ: khoá toàn bộ id của lô bằng một câu `SELECT … FOR UPDATE ORDER BY id`, rồi mới lọc live ở bước sau.
- Giữ nguyên hành vi `refreshFromPGOnly` và `source_updated_at` (test `TestPG_ReindexAll_*` hiện có phải xanh).
- Viết test PG tái hiện hai transaction như kịch bản của reviewer; manager chạy.

## Không giao (ghi nhận để sau)

- R3-svc-07 (P3, product): lệch giữa PG và MemoryStore khi có cả `sku_ids` và `low_stock`. Gateway không truyền `low_stock` nên không đường nào chạm tới.
- R1-pay-04 (P3, gateway): giao cho A1 sau khi A1 xong.
