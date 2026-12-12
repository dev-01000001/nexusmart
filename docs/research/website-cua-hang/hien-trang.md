# Website cửa hàng, luồng người mua: hiện trạng (12/12/2026)

Phiên 4 (`website-cua-hang`), bước 1. Đi tay trên trình duyệt thật (Playwright, Chromium) ở 390 px (di động, có touch) và 1440 px.

| | |
|---|---|
| Stack audit chạy | `7d005f2c` (snapshot `g-r4`), `http://nexusmart.localhost:43000` |
| `main` lúc viết | `677f6181`. Phần `web/` và `services/` giống hệt `2670ec54`. |
| Chênh giữa stack và main | Stack chậm 9 commit. Hai commit chạm luồng người mua: `b84650e2` (mua ngay chỉ chọn món đang mua, hộp thoại xác nhận "Đã nhận được hàng", chỉ mở chat khi khách chào trước) và `ece3af9c` (sắp xếp và lọc giá theo giá trên thẻ, kể cả flash sale). |
| Không nạp lại stack | Các phiên khác đang đi luồng trên stack này. Lỗi nào có thể đã được sửa trên main được ghi là **cần kiểm lại**. |
| Prod | `*.nexusmartai.store` (web ≈ `ece3af9c`). Chỉ xem, không đăng nhập, không đặt đơn. |
| Tài khoản | `buyer@nexusmart.local` (bị phiên khác ghi đè giỏ cùng lúc, xem §7). Người mua mới tạo trong phiên: `r2web.ha1212@example.com` (chỉ có trên stack audit). Người bán `seller@nexusmart.local` (bach-dang). |
| Ảnh | `.runs/website-cua-hang/shots/` trong repo chính (gitignore). Tên ảnh ghi trong ngoặc vuông, ví dụ [w390-02-pdp]. |

## 1. Tóm tắt

- Luồng mua chạy đúng từ đầu đến cuối ở cả hai cách thanh toán, VietQR và COD. Trạng thái đơn, sổ cái, vận đơn, outbox và email đều khớp. Trả hàng và hoàn tiền COD đi được tới bước chờ admin chi tiền.
- Có **1 lỗi P0**: thẻ sản phẩm hiện nhãn "Flash Sale một số phân loại" khi không có đợt flash sale nào. Lỗi này **còn trên main** và sẽ lộ trên prod sau 00:00 ngày 13/12, lúc đợt "Flash Sale 12.12" kết thúc.
- Có **4 lỗi P1**:
  - trang thanh toán hiển thị dòng hàng của giỏ lúc tải trang, nhưng đặt đơn bằng giỏ trên server;
  - ngăn "Đã thêm vào giỏ" ghi "Tạm tính" nhưng chỉ là tiền của món vừa thêm;
  - khách chưa đăng nhập bấm mua thì bị đưa đi đăng nhập, quay lại thì mất món đã chọn;
  - phiếu trả hàng chọn sẵn lý do "Sản phẩm lỗi hoặc hư hỏng".
- Điểm vướng lớn nhất không phải lỗi: muốn trả COD, người mua mới phải rời trang thanh toán để xác minh số điện thoại.
- Số bước tới lúc đặt xong đơn (bước 1 là bấm vào sản phẩm):

| Người mua | Màn | Số bước |
|---|---|---|
| Người mua cũ đã có địa chỉ | 1440 px | 4 click |
| Khách chưa đăng nhập | 1440 px | 7 click, phải thêm vào giỏ hai lần |
| Người mua mới | 390 px | 11 bước, VietQR |

  COD với người mua mới thêm khoảng 4 bước nữa (§3).

## 2. Bản đồ route và quét rộng

Quét bằng `.agents/tools/ui-shots.mjs` trên `bach-dang`, ở 390 và 1440 px:

| Lượt | Số route | Kết quả |
|---|---|---|
| Đã đăng nhập | 25 | Đều trả 200, trừ trang 404 cố ý. 0 lỗi console, không tràn ngang, mỗi trang 1 `h1`. |
| Khách | 12 | 0 vấn đề. `/orders` và `/account` chuyển sang đăng nhập. |

Log ở `.runs/website-cua-hang/breadth-{buyer,guest}.log`. Danh sách route ở `routes-bach-dang.txt` và `routes-guest.txt`.

Script quét có `PLAYWRIGHT_MODULE` ghi cứng đường dẫn Linux `/home/tai/...`, nên phải truyền biến môi trường mới chạy được trên Mac. Việc này chuyển phiên 6.

| Route (`/s/[host]/…`) | Việc của người mua | Ghi chú |
|---|---|---|
| `/` | Xem cửa hàng, vào danh mục, xem flash sale | Mỗi template một bố cục, xem §6 |
| `/products`, `/collections/[slug]` | Duyệt, lọc, sắp xếp | Bộ lọc luôn nằm trong sheet. Có danh mục, khoảng giá, đánh giá, từ khoá. Không có size, màu, còn hàng. Sắp xếp có Mới nhất, Giá tăng, Giá giảm, Đánh giá cao, không có Bán chạy. |
| `/products/[slug]` | Chọn phân loại, thêm giỏ, mua ngay, xem phí ship | Ở 390 px có thanh mua dính đáy (giá, phân loại, icon giỏ, Mua ngay) [w390-02-pdp] |
| `/search` | Tìm, xem gợi ý | Gợi ý trống vì bị 429 (giới hạn tần suất của stack audit dùng chung) |
| `/cart` | Sửa số lượng, chọn món, nhập mã | Lý do không dùng được mã giảm giá rất rõ: "Mua thêm 61.000₫ để dùng mã này" [w390-30-voucher-error] |
| `/checkout` | Địa chỉ, cách thanh toán, mã, đặt hàng | Một trang. Ở 390 px phần tóm tắt thu gọn được. |
| `/checkout/pending/[id]` (VietQR) | Quét QR, chờ xác nhận | Nhận SSE, tự chuyển sang trang đơn khi tiền về |
| `/orders`, `/orders/[id]` | Theo dõi, nhận hàng, đánh giá, trả hàng | Xem lỗi L6, L7, L13, L15 |
| `/track-order` | Tra đơn không cần đăng nhập | Che thông tin cá nhân. Sai số điện thoại thì báo "Không tìm thấy đơn hàng" [w1440-07-track-order] |
| `/account`, `/vouchers`, `/flash-sale`, `/login`, `/register` | Tài khoản, ví mã, săn flash sale | Trạng thái trống có hướng dẫn |

## 3. Luồng đã đi và số bước

### 3.1 Khách chưa đăng nhập, 1440 px, bach-dang

1. Bấm vào trang sản phẩm.
2. Bấm "Thêm vào giỏ". `POST /api/cart/items` trả 401 rồi chuyển sang `/login?next=/products/...`. Món đã chọn mất.
3. Đăng nhập, quay về trang sản phẩm, bấm thêm vào giỏ lần nữa.
4. Bấm "Thanh toán" trong ngăn giỏ.
5. Chọn COD.
6. Áp mã giảm giá.
7. Bấm "Đặt hàng".

Tổng 7 click, chưa tính ô đăng nhập. Ảnh: [w1440-03-guest-addcart], [w1440-04-added], [w1440-05-checkout], [w1440-06-checkout-cod-voucher].

- Người mua đã đăng nhập, có địa chỉ, dùng VietQR mặc định: **4 click** (sản phẩm → thêm → Thanh toán → Đặt hàng). Qua "Mua ngay" thì khoảng 3 click.
- Ước tính phí ship trên trang sản phẩm là tuỳ chọn: mở accordion, rồi chọn 2 combobox và 2 option, thêm 4 click.

### 3.2 Người mua mới, 390 px, VietQR

1. Bấm vào trang sản phẩm [w390-02-pdp].
2. Bấm "Mua ngay" trên thanh dính đáy. Bị chuyển sang đăng nhập, có toast báo [w390-03-guest-buynow].
3. Bấm "Tạo tài khoản" [w390-04-register]. Form có 5 ô.
4. Bấm gửi.
5. Nhập OTP xác minh. Quay về trang sản phẩm, món đã chọn mất [w390-05-after-register].
6. Bấm "Mua ngay" lần nữa.
7. Ở trang thanh toán, nhập địa chỉ ngay trên trang. Tỉnh mặc định là TP HCM. Chọn phường/xã (combobox).
8. Chọn option phường/xã [w390-06-checkout-noaddr].
9. Bấm "Lưu và giao tới địa chỉ này" [w390-07-checkout-filled].
10. Mở tóm tắt đơn (không bắt buộc).
11. Bấm "Đặt hàng" [w390-08-vietqr-pending].

Tổng **11 bước**, chưa tính ô gõ chữ.

### 3.3 Người mua có tài khoản, 390 px, COD

1. Chọn size.
2. Chọn số lượng.
3. Bấm icon giỏ trên thanh dính đáy.
4. Bấm "Xem giỏ hàng" [w390-16-added-sheet].
5. Bấm "Dùng" để áp mã [w390-17-cart].
6. Bấm "Tiến hành thanh toán".
7. Chọn COD.
8. Bấm "Đặt hàng" [w390-18-checkout-cod], [w390-19-cod-placed].

Tổng **8 bước**.

Người mua mới muốn trả COD phải xác minh số điện thoại trước. OTP gửi qua **email**. Họ phải rời trang thanh toán, sang `/account#verify-phone`, nhập số (số đã gõ trong địa chỉ giao hàng không được điền sẵn), nhận mã, nhập mã, rồi quay lại trang thanh toán. Tổng thêm khoảng **4 bước và một lần quay lại**. Lời nhắc COD hiện hai lần, một dòng đỏ và một dòng xám (`CheckoutClient.tsx:1850`, `:2506-2523`).

### 3.4 Sau khi mua (390 px)

| Bước | Kết quả | Ảnh |
|---|---|---|
| Người bán giao hàng | Đơn chuyển "Đang chuẩn bị". Có vận đơn mock_express. | [w390-09-order-paid] |
| Webhook "đang giao", rồi "đã giao" | Trang đơn cập nhật. | [w390-10-order-delivering], [w390-11-order-delivered] |
| Bấm "Đã nhận được hàng" | Đơn chuyển COMPLETED **ngay, không có hộp thoại hỏi lại** trên stack. Main đã có hộp thoại. | [w390-12-confirm-received], [w390-13-completed] |
| Đánh giá 5 sao | PUBLISHED. | |
| Trả hàng (đơn COD) | Wizard 3 bước. Lý do chọn sẵn "Sản phẩm lỗi hoặc hư hỏng". Bước xác nhận không cho thấy số tiền được hoàn, ai trả phí gửi trả, tiền COD hoàn về đâu. Chỉ sau khi gửi mới thấy "Số tiền hoàn dự kiến 473.500₫". | [w390-20…23] |
| Người bán ACCEPT_RETURN | Chờ gửi trả, có vận đơn trả, phí trả 34.000₫ do người bán chịu. | [w390-24-return-approved] |
| Webhook trả hàng RECEIVED, người bán xác nhận đã nhận | Hoàn tiền REFUNDING, đơn RETURNED. | [w390-25-refunding] |
| Người mua nhập tài khoản ngân hàng | Lệnh hoàn tiền `pending` 473.500₫ tới `****6789`. Lưu xong form "Cung cấp tài khoản…" **vẫn hiện**. Bước chi tiền là việc của admin (phiên 6). | |

### 3.5 Các luồng khác

| Luồng | Kết quả | Ảnh |
|---|---|---|
| Tìm kiếm | "ao thun xam" xếp áo Trắng trước áo Xám đá. Gợi ý trống vì bị 429. | [w390-26], [w390-27] |
| Trang sản phẩm, template tối (sport-active) | Đổi màu vẫn giữ size đã hết hàng. Ô thông số hiện "Sẵn kho 0". | [w390-28-dark-pdp], [w390-29-soldout-variant] |
| Chat | Gửi được thẻ sản phẩm. Lời chào tự động gửi hai lần trong một phút. | [w390-31-chat], [w390-32-chat-sent] |
| Tên miền riêng | Subdomain chuyển 308 sang `hanoi-knit.verified.test`. Đăng nhập trên tên miền riêng chạy được. | [w1440-11-custom-domain] |
| Flash sale trên prod, 390 px, chỉ xem | Có đếm ngược, khung giờ, "Còn 10/10 suất". Hai câu giới hạn "tối đa 3 sản phẩm/đơn" và "Tối đa 2 suất/sản phẩm" đặt cạnh nhau khó hiểu. Thẻ ở trang chủ prod khớp với đợt đang chạy. | [prod-w390-flash-sale] |

## 4. Kiểm phía backend

Đọc bằng `docker exec psql` (MCP `pg-*` không kết nối được) và NATS monitor `:48222`.

### Đơn VietQR `NM-20261212-485813D6`

- 223.000₫ = 189.000₫ hàng + 34.000₫ ship. Kênh `STOREFRONT`.
- Đơn: `order.created` → `order.confirmed`, outbox đã publish.
- Thanh toán: SUCCEEDED, outbox `payment.succeeded` đã gửi. `webhook_events` đã xử lý.
- Sổ cái cân: ASSET Nợ 223.000, LIABILITY Có 223.000.
- Vận đơn `MOCK-9BDFB587B7A6`: đang giao → đã giao.
- Email trong Mailpit: OTP, "Đã đặt", "Đã thanh toán", "Xác nhận". Ba email về đơn hàng đến trong 20 giây, đều mang tên **NexusMart** chứ không phải tên cửa hàng.
- Thông báo trong app: "Chào mừng đến với NexusMart" và 3 thông báo đơn hàng.

### Đơn COD `NM-20261212-00264811`

- 473.500₫ = 458.000₫ − 20.000₫ (mã BACHDANG20 áp ở giỏ, mang sang thanh toán) + 34.000₫ ship + 1.500₫ phí COD.
- Promotion: RESERVED. Outbox đã publish.
- Vận đơn `MOCK-D02F0D38F16D`, vận đơn trả `MOCK-B567E2F3F264`.
- Trả hàng đi đủ: AWAITING_SHIPMENT → RECEIVED → REFUNDING. Lệnh hoàn tiền `58ba5916…` ở trạng thái `pending`.

### DLQ

`NEXUSMART_DLQ` có 300 thông điệp. Bảng `dead_letter_events`: payment 90, notification 150, promotion 30, shipping 30, order 0, product 0. Mọi bản ghi đều có thời điểm **≤ 08:05:05 UTC**, tức sinh ra khi chạy gate e2e trước lượt đi này. Kiểm lại lúc 14:43 UTC: **không có thông điệp mới**.

Gate trên `7d005f2c`:
- testdb đỏ 2 bài (DLQ của consumer promotion);
- e2e đỏ 2 bài (đối soát PaymentOps qua nửa đêm; reindex W3B3 và RBAC).

Không bài nào thuộc luồng người mua. Chuyển phiên 6.

## 5. Điểm vướng và câu chữ (chưa tới mức lỗi)

- **Phí ship và ngày giao phải đoán.**
  - Thẻ sản phẩm và giỏ hàng không có phí ship.
  - Trang sản phẩm có ước tính nhưng nằm trong accordion, phải chọn tỉnh và phường mới thấy.
  - Ngày giao dự kiến chỉ là "x–y ngày", không có ngày cụ thể.
- **Không nhớ món đang mua sau khi đăng nhập.** Đặc tả UC-B05/B06 bắt đăng nhập, nên không đề xuất cho mua không cần tài khoản. Nhưng phải giữ được ý định mua của khách.
- **Wishlist chỉ lưu trên thiết bị.** UC-B13 yêu cầu lưu theo tài khoản.
- **Thời gian tải.** `(site)` không có `loading.tsx`. TTFB đo được 0,1–2,2 giây. Trong lúc chờ, bấm link không thấy phản hồi gì.
- **Bộ lọc** thiếu size, màu và "còn hàng". Sắp xếp thiếu "Bán chạy". Đặc tả UC-B20 nói cuộn vô hạn, site đang dùng nút "Xem thêm".
- **Câu chữ:**
  - "Phường/xã (168/168)", "Tỉnh/thành phố (34 tỉnh/thành)": con số không giúp người mua;
  - nhãn trợ năng bằng tiếng Anh: listbox "Suggestions", ô tải file "Choose File";
  - "Xem phiếu vận đơn (Ctrl+P để in)": hướng dẫn chỉ dùng được trên máy tính.
- **Tên tỉnh lệch.** Form địa chỉ ở trang tài khoản dùng danh sách tĩnh `web/src/lib/provinces.ts` ("Tỉnh Quảng Ninh"). Trang thanh toán dùng danh mục của shipping ("Thành phố Quảng Ninh"), lấy từ Cục Thống kê bản 24/11/2026 (`services/shipping/internal/address/data/SOURCES.md`). Danh mục shipping là nguồn chính thức, chỉ cần thống nhất.
- **Trang chờ VietQR** có chuỗi EMV thô kèm nút sao chép. Không có tên chủ tài khoản. Không có nút lưu ảnh QR trên di động.

## 6. Bố cục danh sách sản phẩm theo template (1440 px)

Ảnh `tpl-1440-<site>-products.png`.

| Template | Site | Số thẻ mỗi hàng |
|---|---|---|
| one-page-launch | nha-co-be, tra-ca-phe-cao-nguyen | 1 thẻ dạng danh sách, rộng 1216 px |
| editorial | giay-do-so-tay-hue, gom-men-lam | 2 thẻ, mỗi thẻ ~590 px, mô tả dài |
| minimal-fashion | da-nang, may-tre-phu-vinh, moc-lan-thao-moc | 2 |
| luxury-maison | do-go-dong-ky, ha-noi | 2 |
| craft-atelier | bach-dang | 3, có sidebar |
| sport-active (tối) | sai-gon, linh-kien-so-pho-hue | 4 |
| dense-grid | dac-san-miet-vuon | 5 |

Bố cục 1–2 thẻ một hàng làm người mua phải cuộn nhiều để so sánh. Shopify Dawn và Horizon mặc định 4 thẻ một hàng trên máy tính. Có nên đổi hay không là câu hỏi cho chủ dự án, vì nó chạm hợp đồng UI.

## 7. Lỗi

Mức độ:
- **P0**: thông tin sai về tiền hoặc khuyến mãi mà mọi người mua đều thấy.
- **P1**: làm sai tiền, mất thao tác, hoặc dồn chi phí sai người.
- **P2**: gây khó hiểu.

Trạng thái trên main:
- **còn trên main**: đã đọc code main và thấy nguyên nhân vẫn còn;
- **đã sửa trên main**: có commit sửa sau `7d005f2c`;
- **cần kiểm lại**: phải nạp main lên stack mới chắc.

### L1 (P0, còn trên main): nhãn "Flash Sale một số phân loại" khi không có đợt flash sale

- **Tái hiện.** Stack audit, `bach-dang`, không có đợt flash sale đang chạy. Xem các chỗ:
  - lưới gợi ý khi tìm không ra kết quả;
  - gợi ý ở trang chi tiết đơn và ở giỏ;
  - trang chủ.

  Thẻ "Áo thun cotton compact trắng" và "Combo 3 quần lót boxer modal" mang nhãn flash sale. Bấm vào thì trang sản phẩm hiện giá thường. Ở 390 px nhãn còn bị cắt chữ.
- **Mong đợi.** Chỉ gắn nhãn khi sản phẩm nằm trong một khung flash sale chưa kết thúc.
- **Thực tế.**
  - `catalog-map.ts:1465` chép `isFlashSale` từ dữ liệu tĩnh `web/src/data/products.ts`. Có 7 sản phẩm ghi cứng `isFlashSale: true` ở các dòng 589, 960, 1195, 1515, 1829, 2044, 2237.
  - `markFlashProducts` (`catalog-map.ts:1128-1133`) chỉ xoá cờ này khi có khung flash sale (`lib/server/sites.ts:431-436`). Đường thứ hai ở `sites.ts:921-926` có cùng điều kiện.
  - Nhãn được vẽ ở `features/site/SiteProductCard.tsx:125-127` và `features/search/SiteSearchResults.tsx:142-146`.
- **Hệ quả.**
  - Quảng cáo khuyến mãi không có thật.
  - Cờ cũ còn **chặn giá giảm của shop** trên thẻ (`features/site/cardPricing.ts:32`, `homeDiscovery.ts:563`).
  - Trên prod, đợt "Flash Sale 12.12" kết thúc lúc 00:00 ngày 13/12. Lúc 22:00 ngày 12/12, `bach-dang.nexusmartai.store` có hai sản phẩm mang cờ tĩnh, đang hiện nhãn đúng theo đợt đang chạy (xem bằng GET, không đăng nhập). Theo code, sau 00:00 hai thẻ này sẽ hiện nhãn sai. Điều này mới là dự đoán, chưa thấy tận mắt.
- **Hướng sửa.** Luôn tính lại cờ từ khung giờ thật: gọi `markFlashProducts` cả khi danh sách khung rỗng, hoặc bỏ chép cờ tĩnh ở dòng 1465. Chỉ cần sửa một chỗ dùng chung. Hai file này không thuộc danh sách file của phiên 4, cần chủ dự án giao (`de-xuat.md` câu hỏi 1).

### L2 (P1, còn trên main theo code; hiện tượng cần kiểm lại): dòng hàng hiển thị và đơn đặt có thể khác nhau

- **Tái hiện.** Mở `/checkout`. Trong lúc đó giỏ trên server đổi, ví dụ thêm hàng ở tab khác. Trên stack, phiên khác cùng ghi vào giỏ của `buyer@`; log gateway thấy ghi giỏ từ nhiều IP lúc 14:23–14:26 UTC. Kết quả: "Tạm tính" nhảy từ 736.000₫ lên 915.000₫, nhưng các dòng hàng vẫn hiện ×1.
- **Mong đợi.** Dòng hàng, tổng tiền và đơn được đặt phải cùng một nguồn. Nếu giỏ đổi thì báo cho người mua và tải lại.
- **Thực tế.**
  - Dòng hàng lấy từ state giỏ ở client, nạp lúc mở trang (`CheckoutClient.tsx:1500`).
  - Xem trước mã giảm giá (`:719`) và lệnh đặt hàng (`from_cart: true`, `:1144`) dùng giỏ trên server.
  - Bấm "Đặt hàng" sẽ đặt cả những món người mua không thấy trên màn hình.
- **Ghi chú.** Mới thấy một lần, khi có người ghi cùng lúc. Chưa tái hiện riêng bằng hai tab.

### L3 (P1, còn trên main): ngăn "Đã thêm vào giỏ" ghi "Tạm tính" nhưng chỉ tính món vừa thêm

- **Tái hiện.** Giỏ đang có 4 món. Thêm 1 món giá 179.000₫. Ngăn hiện "Tạm tính 179.000₫", trong khi badge giỏ là 4 và trang thanh toán tổng 724.000₫.
- **Thực tế.** `SitePdpView.tsx:672` đặt `subtotalVnd = displayPrice * actualAdded`. `CartConfirmSheet.tsx:87-88` ghi nhãn "Tạm tính".
- **Mong đợi.** Ghi đúng là tiền của món vừa thêm, hoặc hiện tạm tính của cả giỏ. Ngăn giỏ của Horizon hiện cả giỏ.

### L4 (P1, còn trên main): khách bấm mua, đăng nhập xong thì mất món đã chọn

- **Tái hiện.** Chưa đăng nhập, chọn phân loại và số lượng, bấm "Thêm vào giỏ" hoặc "Mua ngay".
  - Bị chuyển sang `/login?next=<trang sản phẩm>`.
  - Đăng nhập hay đăng ký xong thì quay về trang sản phẩm, nhưng phân loại, số lượng và lệnh thêm giỏ đều mất.
  - Console có lỗi 401 ở `/api/cart/items` và `/api/auth/refresh`.
- **Thực tế.** `SitePdpView.tsx:643-645` chỉ truyền `pathname`.
- **Mong đợi.** Sau khi đăng nhập, tự thêm đúng SKU và số lượng vào giỏ, hoặc mở thẳng trang thanh toán nếu khách đã bấm "Mua ngay".

### L5 (P1, còn trên main): phiếu trả hàng chọn sẵn "Sản phẩm lỗi hoặc hư hỏng"

- **Tái hiện.** Trên đơn đã giao, bấm yêu cầu trả hàng. Lý do đầu tiên đã được chọn sẵn.
- **Thực tế.**
  - Danh sách lý do ở `OrderDetailClientView.tsx:252` và `orderReturnExchangeB09.ts:14`.
  - Trong lượt đi, người bán duyệt và phí trả 34.000₫ ghi cho người bán chịu.
  - Bước xác nhận không cho thấy số tiền được hoàn, ai trả phí gửi trả, tiền COD hoàn về đâu.
- **Mong đợi.**
  - Không chọn sẵn lý do, vì lý do quyết định ai chịu phí.
  - Bước xác nhận phải cho thấy số tiền hoàn dự kiến, người chịu phí và nơi nhận tiền.

### L6 (P2, còn trên main): người mua thấy phiếu vận đơn của người bán

- **Thực tế.** `OrderDetailClientView.tsx:1593` hiện "Xem phiếu vận đơn (Ctrl+P để in)". Đây là giấy dán lên kiện hàng, việc của người bán.
- **Ghi chú.** Phiếu hoàn hàng ở dòng 1899 thì hợp lý vì người mua dán lên kiện gửi trả. Nhưng câu "Ctrl+P" vô nghĩa trên điện thoại.

### L7 (P2, còn trên main): hai dòng thời gian trùng nhau trên trang đơn

"Vận đơn giao hàng" (`OrderDetailClientView.tsx:1570`) và "Nhật ký hành trình" (`:2731`) cùng liệt kê hành trình giao hàng.

### L8 (P2, còn trên main): lời nhắc COD hiện hai lần

Một dòng đỏ và một dòng xám cùng ý (`CheckoutClient.tsx:1850` và `:2506-2523`).

### L9 (P2, cần kiểm lại): đổi màu vẫn giữ size đã hết hàng; "Sẵn kho 0"

- **Thực tế.**
  - Template sport-active: đổi màu xong, size đang chọn đã hết hàng nhưng không tự bỏ chọn và không có gợi ý.
  - Ô thông số hiện "Sẵn kho 0" (`SitePdpView.tsx:1334`).
- **So sánh.** Horizon gạch chéo phân loại hết hàng (`snippets/strikethrough-variant.liquid`).

### L10 (P2, còn trên main): form tài khoản nhận hoàn tiền vẫn hiện sau khi đã lưu

`OrderDetailClientView.tsx:2078`. Người mua không biết đã lưu thành công hay chưa.

### L11 (P2): menu "Flash Sale" hiện khi không có đợt nào

Bấm vào là trang trống, dù trang trống có hướng dẫn. Menu thuộc `SiteChrome` (phiên 1), xem "Đề xuất cho phần dùng chung" trong `de-xuat.md`.

### L12 (P2): `(site)` không có `loading.tsx`

Xem §5.

### Đã sửa trên main hoặc cần kiểm lại sau khi nạp main

| # | Hiện tượng trên stack `7d005f2c` | Trạng thái |
|---|---|---|
| K1 | "Đã nhận được hàng" chuyển COMPLETED ngay, không hỏi lại | **Đã sửa trên main.** Hộp thoại ở `features/account/orderConfirmReceived.ts` báo rằng sau khi xác nhận thì không yêu cầu trả hàng được nữa, khớp UC-B17. |
| K2 | Lời chào tự động trong chat gửi hai lần trong một phút | Cần kiểm lại. Có thể đã sửa ở `b84650e2`. |
| K3 | Trang chủ: cùng sản phẩm Xám đá, khối này hiện "từ 166.320₫", khối danh mục hiện "189.000₫" | **Tái hiện được, phiên 1 đang sửa (W2, nhánh `feat/r2-trinh-sua-website`).** Lỗi ở khối collection (split), không ở `SiteContentBlocks`: `loadPublicCollectionProductsBySlug` (`lib/server/collections.ts:291`) không áp `applyActiveShopDiscountsToProducts`. |
| K4 | Tìm "ao thun xam" xếp áo Trắng trước áo Xám đá. Gợi ý trống vì 429. | Cần kiểm lại khi không có phiên khác chạy cùng. Thuộc service search (phiên 6). |

### Không thuộc phiên 4, đã chuyển sang `de-xuat.md`

- Email và thông báo chào mừng ghi "NexusMart" thay vì tên cửa hàng; ba email cho một đơn (phiên 5).
- Thẻ hero che ảnh ở 390 px (phiên 1).
- Wishlist chỉ lưu trên thiết bị, cần API (phiên 6).

## 8. Đang làm tốt, giữ nguyên

- Trang sản phẩm trên di động có thanh mua dính đáy, ngăn xác nhận đã thêm giỏ và nút "Mua ngay".
- Lý do không dùng được mã giảm giá rõ hơn Shopify:
  - "Mua thêm 61.000₫ để dùng mã này";
  - "Mã giảm giá X không tồn tại hoặc không áp dụng tại cửa hàng này."
- Mã áp ở giỏ được mang sang trang thanh toán.
- Thanh toán một trang. Ở di động, tóm tắt đơn thu gọn được.
- Trang chờ VietQR tự chuyển khi tiền về, nhờ SSE.
- Tra đơn không cần đăng nhập, thông tin cá nhân được che.
- Trạng thái trống có hướng dẫn ở giỏ, đơn hàng, wishlist, ví mã, tìm không ra kết quả và flash sale chưa có đợt.
- Chat gửi được thẻ sản phẩm.
- Tên miền riêng chuyển 308 đúng và đăng nhập được.

## 9. Ghi chú môi trường

- Dữ liệu thử còn sót trên stack audit: mã WALK, sản phẩm "thử nghiệm", collection e2e, sản phẩm QA4 không có ảnh. Prod không có.
- `buyer@` bị nhiều phiên dùng cùng lúc, nên lượt đi chính dùng người mua mới. Lần sau mỗi phiên nên dùng một tài khoản người mua riêng.
- Giới hạn tần suất của stack audit bị các phiên dùng chung, nên gợi ý tìm kiếm trả 429.
- Không đụng dữ liệu demo trên prod. Prod chỉ xem khi chưa đăng nhập.
