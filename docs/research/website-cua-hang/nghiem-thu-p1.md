# Phiên 4 – Bước 5, đợt P1: nghiệm thu L2, L3, L4, L5, L13

Ngày 12/12/2026. Nhánh `feat/r2-website-cua-hang`. Chỉ sửa `web/`. Không đổi backend, proto, migration hay `docs/contracts.md`.

## 1. Cách đo

- **Trước:** stack audit `:43000`, chạy main cũ `7d005f2c`.
- **Sau:** bản build của nhánh, chạy `next start` ở `:43901` và nối vào **cùng gateway audit** `:48080`.
- Hai bên dùng chung một backend và dữ liệu, chỉ khác phần web. Riêng lần chạy lại sau làm gọn code: backend là bản phiên 6 vừa dựng lại (khoá `on-dinh-dong-goi`), không còn là `7d005f2c`.
- **Cách đi luồng:** Playwright trên Chrome thật, khổ 390 px (mobile, cảm ứng) và 1440 px.
  - Kịch bản ở `.runs/website-cua-hang/scripts/` (ngoài git): `walk.mjs` đi luồng, `mkdelivered.mjs` tạo đơn DELIVERED, `mkflash.mjs` tạo đợt Flash Sale ngắn, `cancel.mjs` huỷ đơn kiểm thử.
  - Ảnh chụp ở `.runs/website-cua-hang/shots/s5-{truoc,sau}-w{390,1440}-*.png`.
- **Tài khoản:**
  - người mua thử nghiệm `r2web.ha1212@example.com`;
  - `buyer@nexusmart.local`;
  - hai khách mới đăng ký bằng OTP qua Mailpit.
- **Đơn DELIVERED để thử trả hàng** (L5): tạo trên audit theo đúng đường của `tools/seed`, gồm REST, người bán xác nhận và gửi hàng, rồi webhook "delivered" có chữ ký.

## 2. Trước và sau

Đã chạy hai lần: trước và sau đợt làm gọn code. Lần sau dùng bản build mới, đơn DELIVERED mới và đợt Flash Sale còn chạy. Cả hai lần đều đạt.


| Lỗi | Trước (`:43000`) | Sau (`:43901`), 1440 px | Sau, 390 px |
|---|---|---|---|
| L13 Mua ngay cộng dồn | Mua ngay SL 2 hai lần → thanh toán ×2 rồi **×4**, giỏ ×4 | ×2 rồi ×2, giỏ ×2 | ×2 rồi ×2 |
| L3 Ngăn "Đã thêm vào giỏ" | Ngăn ghi "Tạm tính 229.000₫", còn `/cart` là **418.000₫** (2 sản phẩm) | "Tạm tính giỏ hàng (2 sản phẩm) 418.000₫" = `/cart` | Như 1440, không tràn ngang |
| L4 Khách bấm Mua ngay → đăng nhập | Quay về trang sản phẩm, **không** thêm gì, `next` mất món | Về thẳng `/checkout`, đúng SKU ×2, 0 lỗi console | Như 1440 |
| L4 Khách bấm Thêm vào giỏ → đăng ký + OTP | Sau OTP **giỏ rỗng** | Giỏ có đúng SKU ×2; tải lại trang không thêm lần hai | Như 1440 |
| L2 Giỏ đổi ở tab khác | Nút ghi "Đặt hàng 223.000₫", đơn tạo ra **×3, 601.000₫** | Lần bấm 1: hiện "Giỏ hàng vừa thay đổi…", chưa tạo đơn, dòng đổi thành ×3. Lần bấm 2: nút "Đặt hàng 601.000₫" → đơn ×3, 601.000₫ | Như 1440 (xem ghi chú §4) |
| L5 Phiếu trả hàng | Chọn sẵn "Sản phẩm lỗi hoặc hư hỏng", nút "Tiếp theo" mở sẵn. Bước 3 **không có** số tiền hoàn, người chịu phí hay nơi nhận tiền | Ô lý do ghi "Chọn lý do", "Tiếp theo" bị khoá. Bước 3 có đủ 3 dòng. COD 229.000₫ và VietQR 227.000₫ khớp số trên thẻ sau khi gửi | Như 1440, không tràn ngang |

## 3. Hồi quy

| Luồng | 1440 px | 390 px |
|---|---|---|
| SKU giảm giá của shop (-12%) + mã `BACHDANG20` + COD | Lần bấm đầu đặt được. Không có cảnh báo giả. Tổng đơn 348.140₫ = số trên nút | Đặt được, tổng 393.500₫ = số trên nút. Lần này không áp giá giảm của shop, có lẽ vì đã dùng hết giới hạn 2 suất/khách ở lần 1440 (chưa kiểm số đã dùng). **Giá giảm của shop chỉ đã thử ở 1440 px.** |
| Flash Sale (đợt 25 phút tạo trên audit, polo đen M, 199.000₫) | Mua ngay SL 2 hai lần → ×2 | Mua ngay SL 2 hai lần → ×2. Đặt được ngay lần đầu, đơn ×2 giá 199.000₫, có `flash_sale_item_id`, không cảnh báo giả |
| Flash Sale, khách → đăng nhập | `/checkout` ×2 | `/checkout` ×2, tổng 432.000₫ = 2×199.000 + 34.000 |
| Bấm Back sau Mua ngay → đăng nhập → `/checkout` | Back 1 lần → trang sản phẩm sạch, đứng yên sau 3,5 giây, giỏ giữ ×2, không bị đẩy lại sang thanh toán. Back 2 lần → trang đăng nhập, đứng yên | Chỉ chạy ở 1440, logic không phụ thuộc khổ màn hình |
| Bấm Back sau khi đăng nhập theo ý định "thêm vào giỏ" | Back 1 lần → trang đăng nhập. Back 2 lần → trang sản phẩm sạch. Giỏ giữ ×1, **không thêm lần hai** | Như 1440 |
| URL ý định sai (`?intent=invalid&sku=khong-ton-tai&qty=-2`) | — | URL tự gọn về `/products/<slug>`, giỏ không đổi |
| Link `?sku=` thường (không có `intent`) | — | Giữ nguyên `?sku=`, chọn sẵn đúng phân loại |

- Đơn Flash Sale chỉ cho trả trước (VietQR/ZaloPay). Đây là luật có sẵn nên luồng Flash Sale đặt bằng VietQR.
- Mọi đơn kiểm thử của phiên 4 đã huỷ để trả tồn kho.

## 4. Ghi chú trung thực

- **Lần chạy L2 đầu ở 390 px tạo đơn ngay lần bấm đầu, đơn ×1.**
  - Nguyên nhân: các lần chạy trước của chính phiên này đã giữ hết tồn SKU `2b7bb055` (tồn 7, đã giữ 7), chỉ còn 1 suất. Lệnh PATCH lên 3 ở tab B bị dịch vụ giỏ kẹp về 1.
  - Vì vậy giỏ trên server vẫn ×1, khớp màn hình, không có gì lệch để phát hiện. Đơn ×1 là đúng.
  - Chứng cứ: log gateway, gồm PATCH 200 lúc 16:18:30.538, GET giỏ lúc 30.989, POST checkout lúc 31.036; dòng đơn `2b7bb055` ×1; bảng `skus`.
  - Chạy lại với SKU còn hàng thì đạt.
- **`npm run test:unit` 1245/1246.**
  - Ca lỗi là `assistant.test.mjs:954`, kiểm thời gian chạy dưới 500 ms. Lúc đó máy có load average 278 (6 phiên chạy song song): đo được 1110 ms, và 532 ms khi load 42.
  - `git diff origin/main 9bbaecc3 -- web/src/features/assistant web/src/lib` rỗng: code giống hệt main.
  - Cùng file đó trên main ở load ~42 chạy 38/38. Đây là các mẫu đo thời gian đơn lẻ, dao động theo tải.
  - Không tính là xanh. Phải chạy lại khi máy rảnh.
- **Lần chạy lại sau làm gọn, ba kịch bản L2, L5 và hồi quy ở 1440 px fail lúc 16:49–16:50 UTC.**
  - Nguyên nhân: phiên 6 dựng lại stack audit (khoá `on-dinh-dong-goi`). Web báo `ECONNREFUSED` tới gateway.
  - Chạy lại ngay sau đó thì đạt.
- **Sau khi làm gọn, `test:unit` vẫn 1245/1246, cùng ca thời gian ở load 94.**
  - Lint, format, tsc và build sạch.
- **`make lint` trên bản chụp `9bbaecc3`: 0.**
- **`make test` trên bản chụp:**
  - Go: 122 gói ok, 0 FAIL. Rust: tất cả `test result: ok`.
  - `test-py` báo 1 lỗi vì bản chụp `git archive` không có `.git`. Test `f18_f21_deploy_rollback_test` gọi `git log`.
  - Chạy lại `make test-py` trong worktree (checkout git thật, cùng code): 0.
  - Log ở `.runs/website-cua-hang/gate-9bbaecc3/`.
- **Gate cần stack (`snap-gate.sh 9bbaecc3`, 00:14–00:32 ngày 13/12):**

  | Bước | Kết quả | Ghi chú |
  |---|---|---|
  | `up` | 0 | |
  | `e2e` | 0 | |
  | `e2e-web` | 0 | |
  | `test-db` | **2** | Xem bên dưới |

  - test-db: order, product, promotion, shipping, user và notification đều PASS, 0 skip.
  - Chat FAIL ở `TestChatIntegrationPostgresRedisAndTwoInstances` (`chat_integration_test.go:376`, lời chào tự động theo luật 24 giờ). Đây là lỗi có sẵn trên main (L-01), phiên 6 đã sửa ở `eadaf8f6` trên `feat/r2-on-dinh-dong-goi`.
  - `test-db.sh` dừng ở service lỗi đầu tiên, nên các service xếp sau chat chưa chạy trong lượt này.
  - Nhánh này không đổi file nào trong `services/`, `pkg/`, `proto/`, `gen/` (`git diff origin/main 9bbaecc3` rỗng), nên kết quả test-db của nhánh giống hệt main.
  - test-db chỉ xanh được khi sửa của phiên 6 vào main. Khoá stack audit đang thuộc phiên `cau-chu`.

## 5. Bảo mật và kiến trúc

- **`security-review` trên diff: 0 phát hiện mức HIGH/MEDIUM.**
  - Đường dẫn `next` đi qua `sanitizeNextPath`, chỉ cho đường nội bộ.
  - `sku` phải thuộc sản phẩm đang xem. `qty` là số nguyên dương, kẹp theo tồn và 999.
  - `fsi` trên URL không được tin.
  - Server vẫn đặt đơn từ giỏ của server (`from_cart: true`).
- **Kiến trúc:** chỉ sửa web và BFF client.
  - Không đọc DB chéo service, không thêm RPC, không thêm event.
  - Tiền là số nguyên VND.
  - `docs/contracts.md` không cần đổi.

## 6. Test tái hiện

- **Chứng cứ tái hiện chính là bảng §2.** Cùng kịch bản Playwright, cùng backend: bản cũ cho ra lỗi, bản mới thì không.
- **Unit test (`node:test`)** mô tả kịch bản lỗi ở mức hàm thuần.
  - Phần lớn hàm này mới tạo, nên trên code cũ test fail vì chưa có module, không phải vì tái hiện được lỗi.
  - Các test "wiring" chỉ đọc mã nguồn để kiểm chỗ gọi, nên là chứng cứ yếu.

| Lỗi | Ca test mô tả kịch bản lỗi |
|---|---|
| L13 | `buyNowSelection.test.mjs`: "L13: executeBuyNowCartMutation sets exact qty on existing SKU (including Flash Sale)…". SKU đã có ×2 trong giỏ, Mua ngay SL 2 → gọi `updateCartItemQty(sku, 2)`, không gọi `addToCart` |
| L3 | `buyNowSelection.test.mjs`: "L3: computeFullCartSummary sums all 5 available lines matching /cart…". Giỏ 4 món, thêm món thứ 5 → tổng ngăn = tổng `/cart` |
| L4 | `pdpPurchaseIntent.test.mjs`: "L4: build…LoginHref encode intent, sku, and qty safely" và "parsePdpPurchaseIntent accepts valid… / rejects invalid…". `next` mang đủ ý định, đọc lại đúng SKU và SL, từ chối SKU lạ và SL âm |
| L2 | `checkoutCartDrift.test.mjs`: "evaluateCheckoutCartBeforeSubmit blocks submit on drift…" (dòng hiển thị ×1, giỏ server ×3 → không cho gửi) và "preview subtotal drift reproduces audit jump (736.000 -> 915.000)" (đúng con số thấy trên audit ở bước 1) |
| L5 | `orderReturnExchangeB09.test.mjs`: "L5: buyer return reason starts empty and gates step 1 advancement". `returnRequestSummary.test.mjs`: "L5: COD order… matches post-submit refund amount, fee rule, and bank destination" |

## 7. Gộp

- `git merge-tree` của nhánh này với `origin/main`, với `origin/feat/r2-cau-chu` (phiên 5) và với `origin/feat/r2-on-dinh-dong-goi` (phiên 6): 0 xung đột, 0 file sửa chung.

## 8. Còn lại

- **L14:** chờ API `user_used_count` / `user_remaining` của phiên 6 (`c335a656`) vào main.
- **P2 L6–L12** và các câu chữ bàn giao từ phiên 5 và phiên 6: làm sau.
