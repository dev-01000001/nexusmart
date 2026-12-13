# Lỗi tìm được khi rà toàn luồng (phiên 6, bước 2)

- **Stack audit:** bản chụp `7d005f2c` (gate `g-r4`).
- **Code đọc:** `main` 2670ec54, đã có các bản sửa b84650e2 và ece3af9c. Hai bản sửa này chưa lên stack, nên lỗi nào đã sửa trên `main` thì ghi chú "đã sửa trên main".
- **Mức độ:**
  - P0: sai tiền, lộ dữ liệu người khác, hoặc chặn luồng mua chính.
  - P1: gate đỏ, hoặc một chức năng chính của admin hay người bán hỏng.
  - P2: luồng phụ sai, thông báo sai, số liệu lệch.
  - P3: tài liệu, công cụ, chữ.
- **Cột "Phiên":** phiên sở hữu file sửa theo `COMMON.md`. Lỗi trong file của phiên 1–5 sẽ chuyển qua chủ dự án.

## Gate

| Gate | Bản | Kết quả |
|---|---|---|
| `g-r4` (có từ trước) | 7d005f2c | up=0, testdb=2, e2e=2, e2eweb=0. Ba bài đỏ, xem L-02, L-03, L-04 |
| `r2-s6-main-testdb` | main 2670ec54 | **testdb đỏ** ở chat (L-01). order 790, product 276, promotion 283, shipping 195, user 302, notification 198 bài xanh. **assistant không chạy** (L-05) |
| `up e2e e2eweb` trên main | main | **Chưa chạy.** Stack audit đang dùng chung: các phiên 1–4 còn đi luồng trên bản 7d005f2c. Nếu đổi stack giữa chừng, báo cáo hiện trạng của các phiên đó sẽ lệch bản. Chạy khi các phiên dừng ở bước 4, hoặc ngay đầu bước 5 |

## Lỗi

| Mã | Mức | Lỗi | Tái hiện | Mong đợi | Thực tế | Chỗ code | Phiên |
|---|---|---|---|---|---|---|---|
| L-14 | **P0** | Người bán xuất bản, khôi phục, xuất bản lại hoặc xoá trang, nhưng website cửa hàng vẫn hiện bản cũ hơn 140 giây (phiên 1 báo, mã B1) | Stack audit, host da-nang: xuất bản bản mới rồi mở website | Website đổi trong ≤ 5 giây | Gateway `/api/v1/sites/by-host` trả bản mới ngay, web vẫn trả bản cũ. Mục fetch-cache không được ghi lại. Bài e2e 04 vẫn qua trên tiến trình web mới | `web/src/lib/server/domains.ts:60-70` (dùng chung, chưa phiên nào sở hữu), `web/src/features/site/siteContext.server.ts:45,149-150` (phiên 4). Hai nghi vấn chưa kiểm: đồng hồ đơn điệu của VM Docker lệch khoảng 5 giờ sau khi Mac ngủ nên nhánh làm mới sau 30 giây không chạy; `revalidateTag` không có tác dụng. Chi tiết ở nhánh `feat/r2-trinh-sua-website`, `hien-trang.md` §7 và `de-xuat.md` (7567d530). Bằng chứng phiên 6 chụp lúc 15:05Z từ tiến trình web còn tái hiện được, lưu ở `.runs/on-dinh-dong-goi/b1-evidence/`: container chạy từ 08:13Z, tức khoảng 24.750 s theo giờ thật, nhưng giờ khởi động tiến trình trong VM chỉ khoảng 11.200 s, nên đồng hồ của VM lệch khoảng 3,8 giờ. Có đúng một tiến trình `next-server`, không phải lỗi nhiều worker. Mục `by-host` của da-nang trong fetch-cache được ghi lần cuối lúc 14:21:25Z. Đã chép cả 92 mục fetch-cache. **Tiêu chí nghiệm thu (phiên 1 sửa):** (1) lấy site theo host và cấu hình site không còn đi qua fetch cache của Next, kiểm bằng unit test, và sau khi xuất bản thư mục fetch-cache không có mục tag `site-host:`; (2) cùng host, xuất bản 2 lần, khôi phục, xoá trang: mỗi bước hiện trong ≤ 5 s; (3) bài e2e-web 04 có vòng hai; (4) p95 của `/` tăng không quá 20% | 6 (`domains.ts`), báo phiên 4 nếu phải sửa `siteContext.server.ts` |
| L-01 | P1 | Test tích hợp chat đỏ trên `main` | `make test-db` trên 2670ec54 | Xanh | `TestChatIntegrationPostgresRedisAndTwoInstances`: "expected greeting auto-reply" | `services/chat/internal/integration/chat_integration_test.go:376`. **Test cũ, code không sai.** b84650e2 cố ý đổi luật: chỉ chào khi mở hội thoại, tối đa 1 lần/24 giờ, và không chào nếu 24 giờ trước đã có trả lời tự động ngoài giờ hoặc theo từ khoá. Test vẫn chờ câu chào 10 giờ sau một trả lời ngoài giờ. Prod (0337f1c2) đã chạy luật mới. Cách sửa: cho test theo luật mới | 6 |
| L-27 | P1 | Trang sản phẩm vẫn hiện giá Flash Sale khi người mua đã dùng hết lượt (`per_user_limit`). Phiên 3 báo, phiên 4 chuyển, chủ dự án duyệt P1 | Mua hết lượt rồi mở lại trang sản phẩm | Không hiện giá Flash Sale | Vẫn hiện | Backend chưa có API trả số lượt đã dùng. Thêm `user_used_count` / `user_remaining` vào `GET /api/v1/flash-sales` khi đã đăng nhập (promotion và gateway), cập nhật `contracts.md`. Phiên 4 làm UI | 6 + 4 |
| L-02 | P1 | Admin bấm "Chạy đối soát" cho ngày nhiều giao dịch bị 504 | Đối soát ngày có vài trăm giao dịch VietQR, hoặc chạy khi máy bận (e2e `20_payment_ops_test.go:2436` ở `g-r4`) | 200 | 504 `DEADLINE_EXCEEDED` sau 10 s | Gateway dùng timeout gRPC chung 10 s (`services/gateway/internal/router/handlers_payment.go:1068`). Payment mở một transaction cho mỗi giao dịch, kể cả giao dịch đã khớp (`services/payment/src/service.rs:9863-10241`). Phân tích ở `agy-test-do.md` §2 | 6 |
| L-09 | P1 | e2e ghi dữ liệu vào cửa hàng mẫu và để rác lại trên stack | Chạy `make e2e` rồi mở Bạch Đằng | Dữ liệu mẫu sạch | Có sản phẩm "… thử nghiệm 83369", mã `WALK*`, danh mục "W2B SoftDel…" (thành mặc định ở form thêm sản phẩm), cửa hàng `NexusShop-seller1-*`, 13.374 mục chờ kiểm duyệt. Bạch Đằng có 584 đơn trong 7 ngày, 72% huỷ. Phiên 3 đếm thêm: 422 ngành hàng rác, 663 đơn huỷ, sản phẩm "W3B Review SP" lọt vào top bán chạy. Flash Sale seed từ 02/12 đã hết hạn, nên demo không có khung nào đang mở. Seed cần tạo một khung theo giờ hiện tại. Trợ lý AI và báo cáo đọc phải dữ liệu này | `tests/e2e/*` dùng cửa hàng mẫu. Không có bước dọn | 6 |
| L-15 | P1 | Người bán xác nhận đã nhận hàng trả về, nhưng tồn kho chỉ được cộng lại sau khi admin chi hoàn tiền, có khi vài ngày sau. Áp dụng cho trả hàng COD và VietQR | Trả hàng → người bán "Đã nhận hàng trả về" → xem tồn SKU | Cộng tồn ngay khi người bán nhận hàng | Chưa cộng, vì refund còn `pending` | `services/order/internal/service/returns.go:1263-1296`: nhánh `REFUND_STATUS_PENDING` trả về sớm, không tới bước cộng tồn ở dòng 1376. Tôi đã đọc và xác nhận. Chưa có test nào phủ trường hợp này. Phiên 3 báo chủ dự án đã duyệt cách sửa (Q4, 12/12): cộng tồn ngay khi người bán bấm "Xác nhận đã nhận đúng hàng" | 6 |
| L-16 | P1 | Đối soát VietQR chọn "Hoàn tiền": người mua nhận ngay thư "Đã hoàn tiền" trong khi refund còn `pending`, rồi nhận thêm thư thứ hai khi tiền thật sự chuyển (phiên 5 báo, mã L8) | Admin xử lý hàng đợi đối soát với `action=REFUND` | Báo "đang xử lý hoàn tiền", chỉ báo "đã hoàn tiền" khi có `refund_settled` | Báo "đã hoàn tiền" ngay | `services/notification/internal/service/notification.go:2420-2458` (agy xác nhận, mục 1). Phiên 5 đã sửa trên nhánh `feat/r2-cau-chu` (8571c6b8): `reconciliation.resolved` REFUND giờ báo "Đang hoàn tiền…", còn "Đã hoàn tiền" chỉ gửi khi có `refund_settled`. Xong khi nhánh đó merge | 5 |
| L-17 | P1 | Khiếu nại trả hàng chuyển `ESCALATED`, hoặc phiếu hỗ trợ chưa ai nhận: không quản trị viên nào được báo (phiên 5 báo, mã L9) | Người mua khiếu nại sau khi người bán từ chối | Nhân viên có quyền `returns.resolve` được báo | Chỉ người mua và người bán được báo | `notification.go:2843-2886`, `1358-1425`, `services/notification/internal/userclient/client.go` (agy xác nhận, mục 2). Phiên 5 đã xong phần chữ và người nhận (8571c6b8). Phiên 6 làm L-17 sau khi nhánh đó merge | 6 |
| L-18 | P1 | SMTP lỗi rồi thử lại thì Web Push của sự kiện đó mất luôn | Bật cả 3 kênh, SMTP lỗi một lần | Vẫn nhận push | Không nhận | `notification.go:498`: điều kiện `insertedNotif` sai khi thử lại. Tôi đã đọc và xác nhận | 6 |
| L-03 | P2 | Dựng lại chỉ mục tìm kiếm cho khoảng 23.000 sản phẩm mất hơn 5 phút | e2e `47_search_b1_w3b3_test.go:990` | Xong trong 5 phút | `indexed=22000`, còn RUNNING | Mỗi dòng một `SELECT … FOR UPDATE` (`services/search/internal/indexer/indexer.go:1550`). Mỗi lô 200 lại chờ Meilisearch commit trong khi PG transaction còn mở (`indexer.go:1645`). Xem `agy-test-do.md` §3 | 6 |
| L-05 | P2 | `make test-db` dừng ở service đỏ đầu tiên, các service sau không chạy | Một service đỏ | Chạy hết rồi mới báo | Lần chạy trên main bỏ qua assistant | `scripts/test-db.sh:374` | 6 |
| L-06 | P2 | Hộp chi hoàn tiền ghi ô ghi chú là "(tùy chọn)", nhưng không ghi chú thì bị từ chối, và lỗi trả về sai mã | Tranh chấp 96d16817: hoàn tiền → kế toán duyệt → "Đánh dấu đã chuyển" nhập mã FT, để trống ghi chú | Lưu được, hoặc ô ghi chú ghi là bắt buộc | 409 `ALREADY_EXISTS` "Vui lòng cung cấp tài khoản ngân hàng nhận hoàn tiền hoặc ghi chú chuyển khoản thủ công". Hộp không hiện tài khoản người mua | `services/payment/src/service.rs:5341` trả `Conflict`, lẽ ra là `FailedPrecondition`. Nhãn ô ghi chú ở `web/src/features/admin/AdminReconciliationClient.tsx:1046-1056,4060-4064` (agy kiểm, `agy-chuyen-giao.md` mục 10) | 6 |
| L-07 | P2 | Trang Flash Sale của admin đếm 28 "chờ duyệt", nhưng cả 28 đều thuộc khung đã kết thúc và không duyệt được. Các dòng của Bạch Đằng không có tên sản phẩm | `/admin/flash-sale` | Chỉ đếm khung chưa kết thúc. Có tên sản phẩm | Như mô tả | `web/src/app/(admin)/admin/flash-sale/AdminFlashSaleClient.tsx:677-687,697`, `services/promotion/internal/store/store.go:1344-1368` (`agy-chuyen-giao.md` mục 11) | 6 |
| L-08 | P2 | Trang chủ website cửa hàng báo React #418 (lệch hydrate) ở khổ 390 | Mở `bep-nho-tien-ich.nexusmart.localhost:43000` ở 390 px | Không lỗi console | `Minified React error #418` | `web/src/app/(site)` | 4 |
| L-10 | P2 | Trên stack audit, mọi lượt truy cập qua BFF dùng chung một hạn mức 6000/phút, nên nhiều phiên cùng chạy là gặp 429 | 3–4 phiên Playwright chạy cùng lúc | Mỗi khách một hạn mức | 429 ở `/api/search/suggest` (phiên 4, K4) | Web container không gửi `X-Forwarded-For`, nên gateway rơi vào bucket BFF (`RATE_LIMIT_BFF_PER_MIN`). Prod đi qua cloudflared nên vẫn tách theo khách. Tài liệu ghi mạng `bff` là `172.31.250.0/28`, stack audit dùng `172.31.253.0/28` | 6 |
| L-19 | P2 | Mã lỗi nghiệp vụ bị che thành câu chung hoặc câu sai | Hàng chờ Flash Sale đầy; hoàn tiền vượt số đã trả; cửa hàng chặn người mua nhắn tin; vượt giới hạn giỏ; voucher chỉ cho khách mới; giá không hợp lệ | Câu báo đúng lỗi | `FLASH_SALE_QUEUE_FULL` hiện "thao tác quá nhanh". `REFUND_EXCEEDS_PAID` không bao giờ khớp. `BUYER_BLOCKED_BY_SHOP`, `CART_LIMIT_EXCEEDED`, `VOUCHER_NEW_USER_ONLY`, `INVALID_PRICE` hiện câu chung | `services/gateway/internal/httpx/response.go:179-225`, `services/payment/src/error.rs:139`, `web/src/lib/server/error-map.ts`. Phần `web/src/features/commerce/*` thuộc phiên 4 (agy xác nhận, mục 4–7) | 6 + 4 |
| L-20 | P2 | `/seller/finance` ghi "10 đơn hoàn tất" trong khi báo cáo ghi 56 (D9 của phiên 2) | Cửa hàng có hơn 100 đơn | Cùng một con số | Trang tài chính chỉ đếm trong 100 đơn tạo gần nhất | `web/src/app/(seller)/seller/finance/page.tsx:26` (`loadSellerOrders(100)`), `SellerFinanceClient.tsx:400-403,604-608`. Tôi đã đọc và xác nhận | 3 |
| L-21 | P2 | Tạo vận đơn trả hàng phát thêm một event `AWAITING_SHIPMENT→AWAITING_SHIPMENT`, nên người mua nhận thư trùng (phiên 5 báo, mã L1, chưa kiểm) | Người bán chấp nhận trả hàng | Một event, một thư | Hai event | `services/order/internal/store/postgres_returns.go:677` | 6 |
| L-22 | P2 | Gặp 429, trang quản trị hiện tiêu đề "Không thể xác minh phiên quản trị". `/admin` ở khổ 390 gọi `/api/admin/shops/names` dồn dập (phiên 5 báo, mã L7. Phiên 6 đã đo phần gọi dồn dập: một lần mở `/admin` ở 390 gọi `/api/admin/shops/names` 14 lần trong 20 s) | Mở `/admin` ở 390 khi stack đang bận | Báo "đang quá tải, thử lại" | Báo lỗi phiên | `web/src/app/(admin)/layout.tsx:39` và 4 trang khác; vòng gọi ở `web/src/features/admin/useAdminShopNames.ts:40` | 6 |
| L-24 | P2 | Danh sách chat của người bán không có tên khách, chỉ hiện "Khách hàng #id" (phiên 3 báo, mã L7) | `/seller/chat` | Tên khách, che bớt nếu cần | "Khách hàng #id" | Proto chat thiếu `buyer_name`, web tự ghép ở `web/src/features/chat/chatTypes.ts:243`. Sửa ở `proto/nexusmart/chat` và `services/chat` | 6 |
| L-28 | P2 | Huy hiệu Tin nhắn của người bán đếm số tin chưa đọc, bộ lọc "Chưa đọc" đếm số hội thoại, nên hai con số lệch (phiên 3 báo, mã L8) | Shop có 2 hội thoại chưa đọc, tổng 4 tin | Cùng đếm hội thoại | Huy hiệu 4, bộ lọc 2 | `GET /api/v1/seller/shell` chỉ trả `unread_chat_count` (số tin). Web của phiên 3 đã đọc `unread_conversations_count` nếu có. Sửa ở proto `chat`, `services/chat`, `handlers_seller_shell.go` | 6 |
| L-29 | P0 | Đơn online đã trả phụ phí đổi địa chỉ: hoàn tiền khi huỷ, giao thất bại hoặc trả hàng toàn phần đòi `TotalPayableVND` (đã cộng phụ phí) trên payment gốc, vượt phần payment gốc giữ nên bị `RefundExceedsPaid`. Phụ phí nằm trong payment `address-surcharge:<change_id>` riêng, không bao giờ được quyết toán khi đơn hoàn tất (T24 REF-01, ESC-02) | Đơn VietQR 200.000₫, đổi địa chỉ thêm 15.000₫, trả phụ phí rồi huỷ đơn | Hoàn đủ 215.000₫; phụ phí được quyết toán khi đơn hoàn tất | Huỷ: hoàn 200.000₫ qua consumer, 15.000₫ kẹt trong `escrow_liability`, bù trừ của `order` lặp mãi. Trả hàng: hoàn 0₫ | `order` `lifecycle.go:660-676`, `returns.go:1218-1254`, `handlers.go:693-711`; `payment` `service.rs:11740-11933`. Sửa chung với L-34 (khoá idempotency quyết toán). Tái hiện trên stack audit 13/12 (đi trình duyệt): đơn VietQR 773.000₫ + phụ phí 8.000₫ đã trả, trả hàng toàn phần → return kẹt `REFUNDING`, `CreateRefund` 781.000₫ bị `REFUND_EXCEEDS_PAID`, watchdog thử lại mỗi 10 s. Prod (đọc log từ 12/12 15:26Z): 0 lần | 6 |
| L-30 | P0 | Trả hàng một phần, người mua chịu phí trả hàng lớn hơn giá trị món trả: payment trừ đủ phí vào escrow của cả đơn, lấy cả tiền món người mua giữ lại của người bán. Trái quyết định 11/12 (phần không thu được của người mua thì sàn chịu) (T24 REF-02) | Đơn 200.000₫ (A 15.000₫, B 185.000₫), trả A, phí trả 30.000₫ do người mua chịu | Người bán nhận 185.000₫, sàn chịu 15.000₫ | Người bán nhận 170.000₫ | `order` `return_partial.go:182-199`, `returns.go:1404-1413`; `payment` `service.rs:6216-6245`. Cần thêm trường vào `RecordReturnShippingFeeRequest` (proto). Chưa xác nhận bằng test chạy | 6 |
| L-31 | P0 | Rút tiền người bán không trừ hay chặn khoản nợ `seller_fee_receivable:<shop>` (phí trả hàng người bán chịu khi số dư không đủ) (T24 PAY-01) | Shop nợ phí trả hàng rồi yêu cầu rút toàn bộ `seller_available` | Rút tối đa số dư trừ nợ, hoặc bị chặn | Rút được hết, sàn mất khoản phí đã trả hãng vận chuyển | `payment` `service.rs:5770-6110`. Chưa xác nhận bằng test chạy | 6 |
| L-32 | P1 | Hoàn tiền sau quyết toán cho đơn đã `released` lấy từ `seller_pending` (tiền giữ 72 giờ của đơn khác) trước `seller_available`, nên người bán rút được tiền đang giữ (T24 ESC-01) | Đơn 1 đã `released`, đơn 2 đang giữ 72 giờ; admin hoàn 200.000₫ cho đơn 1 | Trừ `seller_available` | Trừ `seller_pending`, `seller_available` còn nguyên và rút được ngay | `payment` `domain.rs:3371-3393` (`compute_post_settlement_clawback`), `service.rs:3603-3625`. Đã đọc lại code, khớp | 6 |
| L-33 | P2 | Các lỗi sổ cái/đối soát P2 của T24: REF-03 (refund VietQR đang chờ mở cửa sổ hoàn thêm), REF-04 (`payments.status` thiếu `buyer_return_fee_vnd`; `REQUEST_TOPUP` trộn ZaloPay với VietQR), ESC-03 (`hold_hours = 0`), PAY-02 (rút tiền gắn cứng kênh STOREFRONT), PAY-03 (chưa có trạng thái giải ngân thất bại), COD-01/FEE-02 (`AdjustCODShippingFee` không tính lại phí), COD-02 (ghi đè `tracking_code` đã đối soát), COD-03, IDEM-02 (cần test chạy) | — | — | — | Chi tiết, file:dòng: `.runs/on-dinh-dong-goi/agy/t24-payment-ledger-audit-report.md`. Để sau bản phát hành trừ khi rẻ | 6 |
| L-34 | P1 | Khoá idempotency `escrow-settle:{order_id}:{shop_id}` và `escrow-release:{order_id}:{shop_id}` thiếu `payment_id`: một đơn có hơn một payment cùng `(order_id, shop_id)` thì bút toán thứ hai bị bỏ qua im lặng (T24 IDEM-01). Hiện chưa gặp vì phụ phí dùng `order_id` riêng; sẽ gặp ngay khi sửa L-29 | — | — | — | `payment` `ledger.rs:651,670`, `service.rs:14142-14199`. Sửa cùng L-29 | 6 |
| L-04 | P3 | Test DLQ của promotion lúc đỏ lúc xanh | `g-r4` testdb | Xanh | delta=0 | Lỗi của test: vòng chờ chỉ đợi sink DB, chưa đợi sink NATS (`services/promotion/internal/events/consumer_internal_test.go:531-558`). Chạy lại thì xanh | 6 |
| L-11 | P3 | `docs/DEMO.md` cũ | Làm theo DEMO.md | Đúng cổng, đúng cửa hàng | Ghi cổng 3300/28080 (audit dùng 43000/48080), ghi 4 người bán (thực tế 14), ghi "Sài Gòn Activewear" (nay là "Kho Basic Sài Gòn") | `docs/DEMO.md` | 6 |
| L-12 | P3 | `tests/ui-flows/routes/seller.txt` trỏ tới một đơn và một sản phẩm không còn trong DB | Chạy quét route người bán | Route có thật | 404 | `tests/ui-flows/routes/seller.txt` (phiên 3 báo). ID còn dùng được nằm ở `.runs/kenh-nguoi-ban/routes.txt` | 6 |
| L-13 | P3 | Script quét giao diện ghi cứng đường dẫn Playwright Linux `/home/tai/...` | Chạy trên Mac | Chạy được | Phải đặt biến `PLAYWRIGHT_MODULE` | `tests/ui-flows` (phiên 4 báo) | 6 |
| L-23 | P3 | Mô tả SEO của "Kho Đại Lý NexusMart" có chữ "kiểm thử", hiện công khai | Mở `/shops` | Không có chữ kiểm thử | Có | `tools/seed/seed.mjs:419-425` | 6 |
| L-25 | P3 | Người bán không lấy được khung Flash Sale theo danh sách ID, nên khung đã kết thúc không hiện tên (phiên 3 báo, mã L4b, không gấp). **Để sau bản phát hành:** cần API mới, chữ "Khung giờ đã kết thúc" hiện tại chấp nhận được | Tab Flash Sale của người bán | Hiện tên khung | Hiện "Khung giờ đã kết thúc" | `promotion` cần thêm API lấy khung theo ID | 6 |
| L-26 | P3 | Mở chi tiết một đơn chưa có trả hàng thì `order` ghi log WARN `GetReturnRequest NotFound` (phiên 3 báo, mã L13) | Mở chi tiết đơn | Không có log cảnh báo | Có WARN | `services/order` | 6 |
| L-35 | P2 | Đơn của cửa hàng rất lớn không có lựa chọn đổi hàng: trang chi tiết đơn dựng danh sách phân loại đổi từ `bundle.products`, cửa hàng gần 18.900 sản phẩm thì sản phẩm của đơn không nằm trong gói đó | Đơn ở Kho Đại Lý, mở hộp đổi hàng | Có các phân loại cùng sản phẩm | Không có lựa chọn nào | `web/src/app/(site)/s/[host]/orders/[id]/page.tsx:64` | 4 (điều phối giao, tàu 3) |
| L-36 | P3 | Test tích hợp lúc đỏ lúc xanh khi máy quá tải (load average 39–45, Docker khoảng 220% CPU): `payment` `pg_f10_parallel_watchdogs…` báo `CircuitOpen`; `order` `TestPostgresW3A_D9_OutboxLeaseAndOrdering` và `shipping` `TestPGStoreW3A_D9_OutboxLeaseAndOrdering/W3A_D9bis_PoisonBackoff` hết `claimed_until` trước khi kiểm | Chạy `make test-db` cùng lúc với gate khác | Xanh | Đỏ lẻ, chạy lại thì xanh | Lease và timeout trong test tính theo giờ thật | 6. Điều phối chốt: gate tàu đỏ đúng các bài này thì chạy lại trên máy rảnh |
| L-37 | P1 | Người mua không thấy lệnh hoàn phụ phí đổi địa chỉ (lỗi của bản sửa L-29 trên `f02095ce`, chưa lên prod): `ListRefunds(order_id)` không khớp refund có `order_id = address-surcharge:<change_id>`, nên trang đơn chỉ hiện lệnh trên payment gốc và người mua không nhập được tài khoản nhận cho lệnh phụ phí | Đi trình duyệt 13/12 trên audit: đơn VietQR 338.000₫ + phụ phí 8.000₫, huỷ đơn (`NM-20261213-C9BBEE9E`) hoặc trả hàng, người bán chịu phí (`NM-20261213-4934B7CA`) | Người mua thấy 2 lệnh, tổng 346.000₫, nhập tài khoản cho cả hai | DB có đủ 338.000₫ + 8.000₫; người mua chỉ thấy "1 lệnh 338.000₫"; admin thấy đủ (lọc theo `order_code`) | `payment` `service.rs` `list_refunds` (điều kiện `$3`). Kèm P3: hộp thoại người bán ở RECEIVED khi người mua chịu phí vẫn ghi `refund_amount_vnd` chưa trừ phí. Brief `T27j-surcharge-legs-visible.md`, giữ T27 tới khi sửa xong (điều phối chọn a) | 6 |

## Đã kiểm, không phải lỗi

- **Outbox:** 0 bản ghi chưa phát ở mọi service.
- **DLQ:** `NEXUSMART_DLQ` có 300 tin. `dead_letter_events`: promotion 30, payment 90, shipping 30, notification 150. Tất cả là tin hỏng do e2e cố ý bơm vào (envelope sai, `w3b43-pay-missing-oi*`). Mốc thời gian đều ≤ 08:05 UTC, không có tin mới, không consumer nào tồn đọng. Khi dọn dữ liệu demo (L-09) thì xoá luôn.
- **Sổ cái payment:**
  - 0 giao dịch lệch.
  - 20.321 bút toán, tổng Nợ = tổng Có = 2.769.047.499₫.
- **Đơn hàng và thanh toán:**
  - 30 đơn VietQR bị huỷ không có dòng thanh toán. Đây là test bù trừ saga, đúng thiết kế.
  - 10 đơn COD `COMPLETED` còn thanh toán nhóm `pending`. Đó là đơn MARKETPLACE nhiều shop, có đơn cùng nhóm chưa giao. Đúng thiết kế, không ảnh hưởng STOREFRONT.
- **Log:**
  - Mọi dòng log của request đều có `trace_id`. Job nền của payment và promotion không có, chấp nhận được.
  - Không thấy email, số điện thoại hay JWT lộ trong log của 13 service.
- **Bấm "Đã nhận được hàng" không có hộp xác nhận:** đã sửa trên main (b84650e2).

## Test phải sửa khi các phiên merge

Thư mục `tests/**` thuộc phiên 6. Phiên 3 báo trước những thay đổi giao diện đã được duyệt sẽ làm vỡ test sau:

- `tests/ui-flows/seller.mjs:375` đang chờ h1 "Thông báo & đánh giá". Trang mới có h1 "Đánh giá" hoặc "Thông báo", tuỳ theo `?tab=`.
- `tests/ui-flows/journey.mjs:2541-2546`: link "Danh sách khách hàng" đổi thành "Khách hàng".
- Mục "Hồ sơ cửa hàng" đổi thành "Cài đặt", h1 của trang đổi thành "Cài đặt cửa hàng".
- Trên menu, "Trả hàng/Hoàn tiền" thành mục con của "Đơn hàng", "Tài chính" chuyển lên nhóm Vận hành.
- Ngành hàng trong form sản phẩm không còn chọn sẵn và đổi thành combobox có ô tìm.
  - `journey.mjs:1134` vẫn chạy: phiên 3 giữ nguyên role và tên combobox.
  - `seller.mjs:254` dùng `selectOption` nên sẽ hỏng.
- Trang Đơn hàng:
  - Nút "Chuẩn bị hàng (n)" thành "Chuẩn bị {n} đơn" và mở hộp xác nhận.
  - Tab "Chờ thanh toán / Hủy / Trả" tách thành 3 tab: "Chờ thanh toán", "Đã hủy", "Trả hàng/Hoàn tiền".
  - Dưới 768 px, bộ lọc mặc định đóng.
  - Lý do huỷ chọn bằng RadioGroup.
- "In nhãn" đổi thành "In vận đơn".
- `/api/seller/media` trả 409 `SHOP_SUSPENDED` thay vì đổi thành 503.

Phiên 3 đính chính thêm. Các chữ sau đổi, `tests/ui-flows` trên main đang dò chữ cũ:
- combobox "Ngành hàng" → "Danh mục" (`journey.mjs` khoảng dòng 2580 và 2584);
- "Đường dẫn (slug)" → "Đường dẫn";
- heading và `metadata.title` của `/seller/profile`: "Hồ sơ cửa hàng" → "Cài đặt cửa hàng";
- "Tag" → "Nhãn", "Xóa tag vip" → "Xóa nhãn vip", "Lọc theo tag" → "Lọc theo nhãn" (`journey.mjs` 2614, 2621, 2690, 2757, 2900; `seller.mjs` khoảng dòng 84 và 427);
- tab đơn hàng thành "Tất cả / Chờ xác nhận… / Chờ thanh toán / Đã hủy / Trả hàng"; `?status=` vẫn nhận giá trị cũ;
- "In nhãn gộp PDF" → "In vận đơn gộp PDF", và nút bỏ chữ "Ctrl+P".

Phiên 5 (8571c6b8) báo hai assertion e2e sẽ đỏ khi nhánh của họ merge:
- `tests/e2e/33_notification_w2b_test.go:335-358` lấy `order.created` COD làm mốc chờ. Sau sửa, COD chỉ gửi thư ở `order.confirmed`. Đổi mốc sang `order.confirmed`, hoặc dùng `"payment_method": "VIETQR"`.
- `33_notification_w2b_test.go:349-351` assert `Link == "/account?tab=vouchers"`. Sau sửa: link rỗng khi payload không có `shop_id`, và là link tuyệt đối khi có `shop_id` và site đã xuất bản.

Phiên 5 đã rà các cụm chữ e2e khác, giữ nguyên được. Trường payload tuỳ chọn mà notification đã sẵn đọc:
- `VoucherExpiringPayload.shop_id` (promotion);
- `OrderCreatedPayload.payment_expires_at` (order);
- `OrderReturnUpdatedPayload.refund_amount_vnd` và `refund_method` (order);
- `payment.refunded.method`.

## Bước 5: trạng thái sửa (cập nhật 13/12 01:45)

Commit trên nhánh `feat/r2-on-dinh-dong-goi`. "Chờ gate" nghĩa là unit test đã xanh, còn chờ `make test-db`, `make e2e`, `make e2e-web` trên bản chụp nhánh.

**Gate `a3600fbd` (13/12 00:14, `.runs/dem-0812/gate-odg-s6a/`):** `up` đạt, `test-db` 11/11 service xanh, 0 skip; `e2e` 476 PASS, 0 FAIL; `e2e-web` 97/97. Các dòng "Đạt gate" dưới đây có commit nằm trong bản này. Commit sau `a3600fbd` chờ gate kế tiếp.

**Gộp main lần 1 của phiên 6** (chủ dự án duyệt 13/12, gộp sau khi xong T17 đợt 2): ứng viên `3753a56f` (ref `merge/r2-on-dinh-dong-goi-m1`) = `9fe18069` (nhánh tới `f52f00c0` + `origin/main` `0337f1c2`) + `origin/main` `2df2ec31`. Gate đủ (up, test-db, e2e, e2e-web) trên commit này, xanh thì push main (deploy prod). Sau đó phiên 5, rồi phiên 4 gộp và gate lại. T23 (đổi sang phân loại đắt hơn) và T24 (audit sổ cái) để đợt sau.

Kết quả gộp lần 1 (13/12 01:57): gate `odg-m1` trên `3753a56f` xanh đủ (up, test-db `11 passed, 0 failed`, e2e 119 PASS, e2e-web 97/97); `make lint` 0; `make test` xanh (test-py chạy lại trên checkout git vì snapshot không có `.git`). Điều phối đẩy `93538567` (chỉ `.agents/`) lên main nên ứng viên xin push là `2717434b` = `3753a56f` + `origin/main` `93538567`, diff chỉ `COMMON.md`. Đi trình duyệt 1440 và 390 px (VietQR + thử lại, đổi địa chỉ chưa trả và đã trả có phụ phí, COD tạo vận đơn, trả hàng toàn phần + hoàn tiền ngay, chat có ảnh): 0 lỗi console, 0 phản hồi 4xx/5xx. UI chưa có trả một phần (chỉ dữ liệu phase-0b di trú). p95 L-14b chưa kết luận: máy tải 57–64, p95 dao động 16–236 ms.

**Audit sổ cái T24 (13/12):** 6 lỗi nặng (L-29 đến L-32, L-34) và nhóm P2 (L-33). Tất cả có sẵn trên `main` và prod từ trước, đợt gộp này không làm nặng thêm. Prod chạy VietQR và ZaloPay ở chế độ `mock`, nên số sai nằm trong sổ cái, không mất tiền thật. Thứ tự sửa: A = L-32 + L-31 (chỉ `payment`); B = L-30 (proto + `order` + `payment`); C = L-29 + L-34 (cùng một thay đổi). Mỗi đợt viết test tái hiện trước; test không đỏ thì ghi là phát hiện sai.

| Mã | Commit | Trạng thái | Ghi chú |
|---|---|---|---|
| L-14 | `c8a4e6dd` | Đạt gate `a3600fbd` | Lấy site, cấu hình template và trang nội dung theo host không còn qua fetch cache của Next (`cache: "no-store"`). Unit test kiểm `no-store`. Cache host trong middleware: trần 3 s theo TTL (con số chắc chắn); `globalThis` chỉ giúp xoá sớm hơn trong cùng tiến trình. **Phạm vi:** lỗi chỉ hiện trên máy Docker có ngủ (Mac, laptop). Prod chạy trên máy bàn, đã tắt sleep, không bị. Bài e2e-web 04 vòng hai chạy trên tiến trình web mới nên qua cả khi chưa sửa. Bằng chứng nghiệm thu là unit test và thư mục `fetch-cache` không còn mục `site-host:` sau khi dựng lại. **Đo 23:50 trên stack audit dựng từ `a3600fbd`:** sau khi mở `/`, `/products`, `/about` của da-nang, `fetch-cache` có 7 mục, 0 mục `sites/by-host`; 5 mục mang tag `site-host:` là sản phẩm, voucher, giảm giá cửa hàng, flash sale, danh mục (cố ý giữ cache 30 s, thuộc L-14b). p95 `/` của da-nang (150 lượt, tuần tự): trước sửa 134–147 ms (p50 32–37 ms, stack `8571c6b8`), sau sửa 45–52 ms (p50 27 ms). Không chậm hơn |
| L-14b | `3bedb313` | Đạt gate `3753a56f`, lên prod `2717434b` (13/12 02:12). p95 `/` da-nang trên prod (13/12 02:15, 50 GET cách 250 ms, không đăng nhập): trong máy chủ thẳng vào container web p50 29 ms, p95 38 ms (mốc 45–52 ms, đạt); qua Cloudflare p50 432 ms, p95 581 ms (chủ yếu mạng). Trên Mac lúc tải 57–64 số đo dao động 16–236 ms, không dùng | `gw()` chỉ giữ fetch cache của Next cho dữ liệu tham chiếu (`revalidate` từ 3600 s trở lên hoặc `false`: tỉnh, phường). Mọi đọc ngắn hạn (sản phẩm, voucher, danh mục, giảm giá, flash sale, meta cửa hàng) đi `no-store`. Nguyên nhân: Next 15.5 tính tuổi mục cache bằng đồng hồ đơn điệu (`incremental-cache/index.js:361`), lệch sau khi máy ngủ. Build: 0 route đổi từ tĩnh sang động (layout gốc đã động). Còn đo p95 `/` trên stack dựng từ commit này |
| L-15 | `3d190c47` | Đạt gate `a3600fbd` | Cộng tồn ngay khi người bán xác nhận nhận hàng trả, trước khi tạo lệnh hoàn tiền |
| L-18 | `3d190c47` | Đạt gate `a3600fbd` | Web Push vẫn gửi khi email phải thử lại |
| L-21 | `3d190c47` | Đạt gate `a3600fbd` | Một sự kiện `order.return_updated` mang mã vận đơn trả hàng. Nếu tạo vận đơn lỗi mãi thì người mua không nhận thư "chấp nhận trả hàng" cho tới khi hết hạn và chuyển ESCALATED |
| L-26 | `3d190c47` | Đạt gate `a3600fbd` | |
| L-01 | `eadaf8f6` | Đạt gate `a3600fbd` | |
| L-02 | `945843b8` | Đạt gate `a3600fbd` | Cặp đã chốt khớp đúng mã và số tiền ghi theo lô, không khoá từng giao dịch. Đã đối chiếu: nhánh cũ với cặp này cũng chỉ ghi `matched`, không bỏ kiểm tra sổ cái nào |
| L-06 | `945843b8` | Đạt gate `a3600fbd` | |
| D11 | `39ea971b` | Đạt gate `a3600fbd` | Cần phiên 2 merge client của trợ lý mới chạy được đầu cuối |
| L-27 | `c335a656` | Đạt gate `a3600fbd` | `GET /api/v1/flash-sales` trả `user_used_count`, `user_remaining` khi đã đăng nhập. Số lượt lấy max(Redis, PG). Phiên 4 làm UI khi commit này vào main |
| L-03 | `b50f6b79` | Đạt gate `a3600fbd` | Khoá cả lô bằng một truy vấn, lô 500. Bài e2e 47 đổi `batch_size` 500 |
| L-05 | `a3600fbd` | Đạt gate `a3600fbd` | `test-db.sh` chạy hết các service rồi in danh sách đạt và đỏ |
| L-04 | `6333acb8` | Chờ gate | Vòng chờ đợi cả sink NATS |
| L-09 | `6333acb8` | Một phần | Seed tạo một khung Flash Sale đang mở (từ 1 giờ trước tới 30 ngày sau) và hai khung sắp mở. Phần dọn rác e2e trên cửa hàng mẫu chưa làm: để bản demo sạch thì dựng stack mới và chỉ chạy seed, không chạy e2e |
| L-23 | `6333acb8` | Lên prod tàu 1 (`2717434b`, 13/12 02:12) | |
| L-07 | `ff0a2b5e` | Lên prod tàu 1 (`2717434b`, 13/12 02:12) | Chỉ đếm và cho duyệt suất của khung chưa kết thúc. Thêm tab "Đã kết thúc" chỉ xem. Tên sản phẩm lấy qua `GET /api/v1/admin/products?sku_ids=` (staff có `products.read` thấy cả SKU ngừng bán) |
| L-22 | `ff0a2b5e` | Lên prod tàu 1 (`2717434b`, 13/12 02:12) | 429 và 503 báo "Hệ thống đang bận", chỉ 401 và 403 báo lỗi phiên. `/admin` chỉ tra tên cửa hàng đang hiện, ngừng khi gặp lỗi |
| L-20 | `2d68ea6d` (phiên 3) | Phiên 3 xong | |
| L-19 | `713d3fa5` | Lên prod tàu 1 (`2717434b`, 13/12 02:12), chờ phiên 4 | Phiên 6 đã sửa gateway (bóc `FLASH_SALE_QUEUE_FULL`, `REFUND_EXCEEDS_PAID`, `CART_LIMIT_EXCEEDED`, `INVALID_PRICE`, `PROVIDER_UNSUPPORTED`), payment (tiền tố mã trong message gRPC), `error-map.ts`. Phiên 4 sửa route giỏ, Flash Sale, chat và `checkoutErrors.ts` theo bảng mã T15 |
| L-24 | `5fd1f7d5` | Lên prod tàu 1 (`2717434b`, 13/12 02:12) | Tên lấy từ hồ sơ khách của cửa hàng ở `order`. Khách chưa đặt đơn nào vẫn hiện "Khách hàng #id" |
| L-11 | `8996114c` | Đạt (tài liệu) | `docs/DEMO.md` viết lại theo seed hiện tại (cổng, 14 cửa hàng, kịch bản 15 phút), `docs/INSTALL.md` bản nháp, đích `make demo`. Chữ trên nút của người bán sẽ đổi khi phiên 3 merge: đi lại kịch bản trên trình duyệt sau khi gộp |
| L-12, L-13 | `aa2acdff` | Đạt (chỉ unit) | Route có placeholder `{order}`, `{product}`… do `.agents/tools/ui-shots.mjs` thay bằng ID lấy từ BFF; Playwright lấy từ `tests/playwright` (cần `npm --prefix tests/playwright ci`). Chưa chạy quét thật |
| L-28 | `c70531dc` | Lên prod tàu 1 (`2717434b`) | Web phiên 3 `a98acfc0` đọc `unread_conversations_count`; badge bằng số hội thoại ở bộ lọc "Chưa đọc" |
| L-32, L-31 | `359270a7` (T25) | Trên tàu 2 (`release/r2-t2`). Gate tàu 2 đỏ một bài e2e P2_4: bài đó kiểm thứ tự trừ cũ. Đã sửa bài e2e ở `64a885bc`, bằng chứng sổ cái ở dưới | Clawback của allocation `released` lấy `seller_available` trước; rút tiền chặn khi vượt `seller_available - seller_fee_receivable`. UI tài chính người bán (phiên 3) vẫn hiện `available_vnd` thô, nên khi shop đang nợ phí thì số hiện cao hơn số rút được, backend trả 409. Cần thêm trường `withdrawable_vnd` vào `GetSellerBalance` ở đợt sau |
| T23 | `f6b2fd9b` | Trên tàu 2 | Chặn đổi sang phân loại đắt hơn (`EXCHANGE_PRICE_HIGHER`) |
| L-30 | `60d91245` (T26) | Trên tàu 2 | Không tách được khỏi T25: T26 dùng các hàm T25 đã đổi (`prefer_available_first`, phí trả hàng người mua chịu). Gỡ thì phải gỡ cả hai |
| L-29 | `7e4ead88` (T27), test `da0f0989`, L-37 `4c5cd549`, e2e `7742bf7c` | **Lên prod 13/12 21:55** (`7742bf7c`, chuyến riêng sau tàu 4) | Vòng 2–4, kèm 3 re-review độc lập. T27g (vòng 4) ĐẠT, 0 P0/P1/P2. Vòng 5 và T27i chỉ thêm test, gồm replay phụ phí `ABORTED` đã hoàn ở bản cũ. test-db trên nhánh rebase lên tàu 4: 11/0, 0 skip. Pre-flight của điều phối trên `d1681c11`: test-db 11/11, `up` áp `0028`. Release notes `release-notes-t27.md`, runbook `runbook-t27-phu-phi.md` (nhánh T27). Prod 13/12 (chỉ đọc): 0 address change, 0 return `REFUNDING`. Gộp main sau tàu 4 rồi gate đầy đủ |
| L-37 | `4c5cd549` (T27j), e2e `7742bf7c` | **Lên prod 13/12 21:55** cùng T27 | `payment list_refunds` theo `order_id` trả cả leg phụ phí (khớp `order_code` + shop + người mua; giữ Forbidden). Trang đơn người mua hiện đủ leg, một form tài khoản cho mọi leg. Đi trình duyệt lại trên audit (390, 1440): đơn A và C thấy 2 leg, tổng 346.000₫, admin tất toán từng leg không cần ghi chú, `orders.refunded_vnd` 346.000₫. Gate `tau-t27j`: lint/test 0, e2e 481/0, e2eweb 97/97, testdb 11/11 (0 skip). Prod sau deploy (chỉ đọc): `0028` áp lúc 14:55Z, đủ 3 cột, Bước 1 runbook 0 dòng, 0 log `failed to refund prepaid address-change surcharge` | Brief `T27j-surcharge-legs-visible.md` |
| L-10 | — (không sửa code) | **Đóng 13/12**: prod không bị | Kiểm chỉ đọc trên prod: web `TRUST_PROXY_HEADERS=true`, gateway `TRUSTED_PROXIES=172.31.254.0/28,172.31.254.20/32`, web trên mạng `nexusmart-prod_bff` (`172.31.254.0/28`) ở `172.31.254.3`, nên gateway tin XFF và tách hạn mức theo khách (`clientip.go:238`, quét phải sang trái); log gateway 24 giờ có 0 phản hồi 429. Audit không đặt `TRUST_PROXY_HEADERS` nên mọi lời gọi BFF chung bucket `RATE_LIMIT_BFF_PER_MIN`; các phiên Playwright cùng máy vẫn chung một IP, nên đây là đặc điểm của việc chạy nhiều phiên trên một máy. Cần chạy song song nhiều hơn thì nâng `RATE_LIMIT_BFF_PER_MIN` trong `.env` của audit | — |
| L-33 | T32 (triage, đọc trên `7742bf7c`); sửa 3 mục ở T35 (`dc518e70`) | **Lên prod cùng tàu 6** (`f3ffa54d`, 13/12): 3 mục đã sửa; các mục còn lại **để sau v1.0.0** | Báo cáo đầy đủ: `.runs/on-dinh-dong-goi/agy/t32-l33-triage.md`. Kiểm prod chỉ đọc 13/12: ZALOPAY bật (mock), `PAYMENT_SELLER_HOLD_HOURS=72`, phí COD 0 bps và chưa có lịch tăng, 5 payment đều COD STOREFRONT, `reconciliation_queue` rỗng, 0 lệnh hoàn tay. **Đã sửa (`dc518e70`, lên prod `f3ffa54d`)**: REF-03 (ghi phí người mua chịu ngay ở REFUNDING), REF-04(b) (chỉ cho chuyển bù với VIETQR), COD-02 (không ghi đè mã vận đơn đã đối soát); test PG thật đỏ trước → xanh sau (`r2_money_test.go`, `r2_money_pg_test.go`, `r2_money_pg_integration.rs`, `pg_integration.rs`). **Để sau:** PAY-03, COD-03, IDEM-02 (theo điều phối); ESC-03 (chỉ khi hold = 0); REF-04(a), PAY-02 (chỉ kênh MARKETPLACE); COD-01/FEE-02 (chỉ khi phí COD > 0, phải sửa trước khi bật phí); FEE-01 (tràn int64, ngưỡng > 4,6e15₫); FEE-03 (lệch làm tròn < 1₫ mỗi dòng SKU, cần chốt quy ước); IDEM-03 (chỉ khi payment chạy ≥ 2 replica) |
| L-34 | Không sửa | Đóng | T27 vòng 2 giữ `order_id` tổng hợp `address-surcharge:<id>` cho allocation phụ phí. Re-review T27c đã đối chiếu `5989ec86`: không có đường nào tạo hai allocation `held`/`pending_release` trùng `(order_id, shop_id)` (index `0023`, `lock_payment_group_tx`, supersede). Đổi khoá idempotency sẽ làm đổi khoá của bút toán cũ nên bỏ |
| L-17 | `8a42705d`, e2e `9f3002c4` | Trên tàu 4 (`2c0c57a4`) | Điều phối review đạt. Bài e2e `58_l17_staff_notify_test.go` chạy trong pre-flight T27 và gate tàu 4. Unit test xanh; test-db: `user`, `notification` xanh, 0 skip |
| T30 (e2e-web) | `c786dd2a` | Trên tàu 4 (`2c0c57a4`) | `uniquePhone()` chọn đều trên 80 triệu số bằng `crypto.randomInt` (cũ lặp sau khoảng 78 phút). `registerBuyer` và `createAndActivateStaff` thử lại tối đa 3 lần chỉ khi 409 do trùng số điện thoại |
| `withdrawable_vnd` (T31) | `f02097bf` | Trên tàu 4 (`2c0c57a4`) | `GET /api/v1/seller/balance` trả `withdrawable_vnd = max(0, available − nợ phí)`, dùng chung `compute_withdrawable_seller_balance_vnd` với chặn rút tiền. Phiên 3 làm UI "Có thể rút". Test PG `pg_t31` lần đầu agy báo ok nhưng thật ra tự skip; chạy Postgres thật mới lộ assertion sai, đã sửa. e2e P2_4 rút đúng withdrawable thì 201 |
| T36 (thứ tự timeline đơn) | `329c69c3` | **Lên prod cùng tàu 6** (`f3ffa54d`, 13/12) | `InsertTimelineEvent` (`services/order/queries/orders.sql:214`) đổi sang `clock_timestamp()` để các bước bắc cầu `PREPARING → SHIPPING → DELIVERED/RETURNED` trong cùng một transaction giữ đúng thứ tự thời gian. Test PG thật `TestPostgres_T36_TimelineOrderBridgeSameTx` (`services/order/internal/store/t36_timeline_order_pg_test.go:17`) đỏ 20/20 trước khi sửa, xanh 60/60 với `-count=20` sau khi sửa (0 skip) |
| Event cho phiên 5 | `65ba4a7f` | Lên prod tàu 1 (`2717434b`, 13/12 02:12) | `promotion.voucher_expiring` có `shop_id` (voucher cửa hàng), `order.created` có `payment_expires_at` (đơn thanh toán online) |

**P2_4 trên tàu 2 (13/12):** gate tàu 2 trên `338c6dd9` đỏ đúng một bài, `TestE2E_PaymentOps_Review2Independent/P2_4`. Bài này đòi release ord1 ra 0, nhưng nhận 95.000. Lỗi nằm ở bài test: T25 cố ý đổi thứ tự trừ, còn bài test vẫn kiểm thứ tự cũ.

Sổ cái của lần chạy đỏ trên stack audit, `ledger_entries` của shop p24:

| Bước | Bút toán | Số dư sau bước |
|---|---|---|
| ord0 settle | pending +190.000 | pending 190.000 |
| Release ord0 | pending −190.000, available +190.000 | available 190.000, pending 0 |
| ord1 settle | pending +95.000 | pending 95.000 |
| Clawback 95.000 trên ord0 | available nợ 95.000 (T25: trừ `seller_available` trước) | available 95.000, pending 95.000 |
| ord2 settle | pending +95.000 | pending 190.000 |
| Release ord1 | pending −95.000, available +95.000 | pending 95.000, available 190.000 |

Ở cuối, allocation ord2 vẫn `pending_release` (`released_at` rỗng). Số dư cuối giống kỳ vọng cũ, chỉ khác khoản tiền được gắn cho đơn nào. Bài test cũ còn có một vòng chờ bị race: pending đã là 95.000 từ trước, nên vòng chờ "ord2 pending=95k" qua ngay khi ord2 chưa settle.

Commit `64a885bc` sửa bài e2e:
- kiểm số dư ở từng bước;
- release ord1 đúng 95.000;
- release ord1 lần hai không làm gì;
- seller thật xin rút 190.001 thì nhận 409 `INSUFFICIENT_BALANCE` với `available_vnd=190000`, tức không rút được 95.000 đang giữ của ord2.

Kết quả: chạy riêng trên audit (`--no-deps`) PASS, chạy lại 3 lần PASS; `cargo test` payment 312/0. Điều phối đã gộp vào tàu 2 (`3ec51fce`).
