# Website cửa hàng, luồng người mua: đề xuất (bước 3)

- **Căn cứ.**
  - `hien-trang.md`: stack `7d005f2c`, main `677f6181`.
  - Bốn báo cáo agy: `shopify.md`, `shopee.md`, `baymard.md`, `haravan-sapo.md`.
  - Hai ghi chép xem tận mắt: `shopify-tan-mat.md`, `shopee-tan-mat.md`.
- **Mục tiêu của phiên 4.** Luồng mua trên `/s/[host]` đạt mức theme Shopify và quen tay với người mua Shopee.
- **Ràng buộc.**
  - Không có sàn chung.
  - Giá theo `web/src/features/site/cardPricing.ts`.
  - Giữ hợp đồng UI (`.agents/briefs/ui-unify/contract.md`).
  - Đặc tả bắt đăng nhập khi mua (UC-B05/B06).

## 0. Kiểm chéo nghiên cứu

| Điểm dùng làm căn cứ | Kết quả kiểm | Nguồn |
|---|---|---|
| Shopify mặc định cho khách mua không cần đăng nhập, thanh toán một trang | **Đúng.** Ô "Yêu cầu khách hàng đăng nhập…" mặc định không tích. Trình biên tập checkout là một trang. | Store dùng thử [shopify-tanmat-01], [shopify-tanmat-04] |
| Horizon có thanh mua dính đáy, mặc định bật | **Đúng.** `enable_sticky_add_to_cart`, `default: true`. | `Shopify/horizon` `sections/product-information.liquid` |
| Horizon: giỏ dạng ngăn kéo, có ô mã giảm giá trong giỏ | **Đúng.** Mặc định Drawer; "Allow discounts in cart" bật; không tự mở ngăn khi thêm giỏ. | [shopify-tanmat-03] |
| Shopify báo "shipping calculated at checkout" thay vì cho thấy phí ship trong giỏ | **Đúng.** | `locales/en.default.json` của Horizon |
| Baymard: "chi phí phát sinh quá cao" là lý do bỏ giỏ số 1 | **Đúng, nhưng con số khác nhau theo năm.** Trang hiện tại ghi ~40%. Trang cũ ghi 48%. Báo cáo agy ghi "~40%". | [baymard.com/blog/cart-abandonment-rate](https://baymard.com/blog/cart-abandonment-rate) |
| Baymard: bắt tạo tài khoản khiến khoảng 18–24% bỏ giỏ | **Đúng.** Trang hiện tại ghi 18%. | Như trên |
| Shopee: bấm "Đã nhận hàng" là hết quyền trả hàng | **Có thể không còn đúng.** Trang sản phẩm ghi "15-Day Change Of Mind", tính từ khi nhận hàng. Câu "vẫn trả được sau khi đã bấm Đã nhận hàng" chỉ có ở nguồn bên thứ ba. Trên help.shopee.vn chưa thấy văn bản chính thức. | [shopee-tanmat-04]; [viettelstore.vn](https://viettelstore.vn/tin-tuc/cach-hoan-tien-tren-shopee-khi-da-nhan-hang-chi-tiet-tu-a-z-cho-nguoi-mua) |
| Shopee chỉ gắn nhãn flash sale khi có khung giờ, và báo giờ bắt đầu | **Đúng.** Thấy "FLASH SALE Starts at 22:00, 12 Dec". | [shopee-tanmat-02] |
| Shopee: bộ lọc ở cột trái, sắp xếp có "Bán chạy", đơn mua chia tab theo trạng thái | **Đúng.** | [shopee-tanmat-01], [shopee-tanmat-05] |
| Haravan/Sapo: phí GHN/GHTK tính thời gian thực, có ngày giao, VietQR động | **Chưa kiểm tận mắt.** Chỉ có trong báo cáo agy. | `haravan-sapo.md` |

## 1. Lỗi (sửa trước mọi cải tiến)

| # | Ưu tiên | Lỗi | Chỗ sửa | Công sức | Rủi ro hồi quy | Tiêu chí nghiệm thu |
|---|---|---|---|---|---|---|
| L1 | **P0, đã sửa `0337f1c2`** | Thẻ sản phẩm hiện nhãn "Flash Sale một số phân loại" khi không có đợt flash sale. Cờ tĩnh này còn **chặn giá giảm của shop** trên thẻ (`features/site/cardPricing.ts:32`, `homeDiscovery.ts:563`). Prod: dự đoán theo code, chưa thấy tận mắt. 22:00 ngày 12/12 (giờ VN), `bach-dang.nexusmartai.store` có hai sản phẩm mang cờ tĩnh (`ao-thun-cotton-compact-trang`, `combo-3-quan-lot-boxer-modal`) đang hiện nhãn đúng theo đợt 12.12. Sau 00:00 ngày 13/12, theo code, nhãn chuyển sang nhãn sai. | Gốc ở `lib/server/sites.ts:431-436`, `:921-926` và `lib/catalog-map.ts:1465`: luôn tính lại cờ từ khung giờ thật, bỏ chép cờ tĩnh. **Hai file này không thuộc danh sách file của phiên 4** (xem câu hỏi 1). Nếu chỉ được sửa file của mình thì phải chặn ở 4 nơi đọc cờ (`SiteProductCard.tsx:73,125`, `SiteSearchResults.tsx:142`, `cardPricing.ts:32`, `homeDiscovery.ts:563`). Cách này chỉ chữa triệu chứng, và mọi nơi khác đọc `isFlashSale` vẫn thấy cờ cũ. **Không** xoá dữ liệu `data/products.ts`. | S | Thấp. Chú ý trang flash sale và thẻ trong đợt đang chạy. | Unit test: không có khung giờ → 0 thẻ mang nhãn và giá giảm của shop vẫn hiện; có khung → chỉ sản phẩm trong khung mang nhãn. Playwright trên `bach-dang` khi không có đợt: 0 chuỗi "Flash Sale" trên trang chủ, trang tìm 0 kết quả, gợi ý ở giỏ và ở trang đơn. |
| L2 | **P1, đã sửa trên `feat/r2-website-cua-hang`, chờ gate đủ** | Trang thanh toán hiện dòng hàng của giỏ ở client nhưng đặt đơn bằng giỏ trên server | `checkout/CheckoutClient.tsx:1500`, `:719`, `:1144`: vẽ dòng hàng từ cùng giỏ server dùng để tính tiền. Khi giỏ đổi thì báo "Giỏ hàng vừa thay đổi" và tải lại trước khi cho đặt. | M | Trung bình: chạm mua ngay (chỉ chọn món đang mua) và flash sale. | Test hai tab: tab B thêm món, tab A bấm "Đặt hàng" → thấy thông báo và danh sách mới, không đặt ngay. Dòng hàng cộng lại đúng bằng "Tạm tính". |
| L3 | **P1, đã sửa trên `feat/r2-website-cua-hang`, chờ gate đủ** | Ngăn "Đã thêm vào giỏ" ghi "Tạm tính" nhưng chỉ là tiền món vừa thêm | `SitePdpView.tsx:672`, `catalog/CartConfirmSheet.tsx:87`: hiện tạm tính và số món của **cả giỏ**, lấy từ giỏ trả về sau khi thêm | S | Thấp | Giỏ có 4 món, thêm món thứ 5 → ngăn hiện tổng bằng tổng ở `/cart`. |
| L4 | **P1, đã sửa trên `feat/r2-website-cua-hang`, chờ gate đủ** | Khách bấm mua, đăng nhập xong thì mất món đã chọn | `SitePdpView.tsx:643-645`: đưa SKU, số lượng và kiểu (thêm giỏ hay mua ngay) vào `next`. Sau khi đăng nhập hoặc đăng ký thì làm tiếp. Chỉ nhận đường dẫn nội bộ. | M | Trung bình: chạm chuyển hướng sau đăng nhập. Phải giữ chặn open redirect. | Khách 390 px bấm "Mua ngay" → đăng ký → OTP → thẳng tới `/checkout` với đúng SKU và số lượng, không bấm lại. Khách 1440 px bấm "Thêm vào giỏ" → đăng nhập → giỏ có đúng món, ngăn giỏ mở. |
| L5 | **P1, đã sửa trên `feat/r2-website-cua-hang`, chờ gate đủ** | Phiếu trả hàng chọn sẵn "Sản phẩm lỗi hoặc hư hỏng"; bước xác nhận không cho thấy tiền hoàn | `OrderDetailClientView.tsx:252` và luồng trả hàng: không chọn sẵn lý do. Bước xác nhận hiện số tiền hoàn dự kiến, người chịu phí gửi trả và nơi nhận tiền. | S–M | Thấp, đã có test `orderReturnSync`. | Mở phiếu thì không lý do nào được chọn, nút "Tiếp" bị khoá. Bước xác nhận có đủ ba thông tin. Đơn COD ghi rõ "hoàn qua tài khoản ngân hàng bạn cung cấp". |
| L6 | **P2, đã sửa trên `feat/r2-website-cua-hang-p2` (`11279c1a`), chờ gate đủ** | Người mua thấy link "Xem phiếu vận đơn (Ctrl+P để in)" | `OrderDetailClientView.tsx:1593`: bỏ phiếu vận đơn chiều đi ở trang người mua. Phiếu hoàn hàng (`:1899`) dùng nút "In / Lưu PDF" thay câu "Ctrl+P". | S | Thấp | Trang đơn người mua không còn phiếu chiều đi. Không còn chuỗi "Ctrl+P". |
| L7 | **P2, đã sửa trên `feat/r2-website-cua-hang-p2` (`11279c1a`), chờ gate đủ** | Hai dòng thời gian trùng | `OrderDetailClientView.tsx:1570` và `:2731`: gộp làm một | S | Thấp | Mỗi trang đơn chỉ có một dòng thời gian giao hàng |
| L8 | **P2, đã sửa trên `feat/r2-website-cua-hang-p2` (`11279c1a`), chờ gate đủ** | Lời nhắc COD hiện hai lần | `CheckoutClient.tsx:1850`, `:2506-2523` | S | Thấp | Một lời nhắc duy nhất |
| L9 | **P2, đã sửa trên `feat/r2-website-cua-hang-p2` (`11279c1a`), chờ gate đủ** | Đổi màu vẫn giữ size đã hết hàng; ô "Sẵn kho 0" | `SitePdpView.tsx` (chọn phân loại), `:1334`: gạch chéo phân loại hết hàng; đổi màu mà size đang chọn hết hàng thì bỏ chọn và báo; hiện "Hết hàng" thay "0" | S–M | Trung bình: chọn phân loại dùng chung với mua ngay và flash sale | Playwright: chọn size hết hàng ở màu A, đổi sang màu B cũng hết size đó → size bị bỏ chọn, nút mua khoá, có câu giải thích. Không còn "Sẵn kho 0". |
| L10 | **P2, đã sửa trên `feat/r2-website-cua-hang-p2` (`11279c1a`), chờ gate đủ** | Form tài khoản nhận hoàn tiền vẫn hiện sau khi đã lưu | `OrderDetailClientView.tsx:2078`: lưu xong thì hiện "Đã nhận thông tin: ****6789", có nút sửa | S | Thấp | Lưu xong thì form đóng, thấy số tài khoản đã che |
| L12 | **P2, đã sửa trên `feat/r2-website-cua-hang-p2` (`11279c1a`), chờ gate đủ** | `(site)` không có trạng thái đang tải | Thêm `loading.tsx` cho `products`, `collections`, `products/[slug]`, `orders`, `orders/[id]`, `search` | S | Thấp | Throttle "Slow 4G" trong Playwright: mỗi lần chuyển trang thấy khung đang tải trong ≤ 200 ms |
| L13 | **P1, đã sửa trên `feat/r2-website-cua-hang`, chờ gate đủ** | "Mua ngay" cộng dồn vào giỏ. Phiên 3 chuyển sang, đã được chủ dự án duyệt 12/12. Tái hiện: Mua ngay SL 2, rời trang thanh toán, Mua ngay SL 2 lần nữa → trang thanh toán ra ×4, đơn ×4 (`NM-20261212-ECD4FF3D`, stack audit). Trên main còn nguyên cơ chế: Mua ngay = thêm vào giỏ, cộng dồn vào dòng cùng SKU, rồi chỉ chọn SKU đó (`SitePdpView.tsx:633-649`, `commerce/cartSelection.ts:290`). | Mua ngay đặt **đúng số lượng vừa chọn** cho SKU đó, không cộng thêm. Cách 1: đặt lại số lượng dòng giỏ. Cách 2: thanh toán thẳng món đó mà không qua giỏ, như Buy it now của Shopify. Chọn cách ở bước 5, ưu tiên cách ít chạm saga. | M | Trung bình: chạm giỏ, mua ngay và flash sale | Mua ngay SL 2 hai lần liên tiếp → trang thanh toán và đơn đều ×2. Giỏ không bị cộng dồn. |
| L14 | **P1, chờ API của phiên 6 (`c335a656`, chưa vào main)** | Trang sản phẩm vẫn hiện giá Flash Sale và "Còn 2/3 suất" khi người mua đã dùng hết lượt (giới hạn 1 suất mỗi khách). Tới trang thanh toán người mua mới biết. Phiên 3 chuyển sang, đã duyệt 12/12. Ca có sẵn trên audit: đợt "R2 kiểm thử Flash Sale 22h" (đã kết thúc), SKU `NM-7340-DEN-M` của shop Sài Gòn. | Khi đã đăng nhập, trang sản phẩm đọc số lượt còn lại của chính người mua. Hết lượt thì hiện giá thường, kèm dòng "Bạn đã dùng hết lượt Flash Sale cho sản phẩm này". | S–M (cần xem API promotion có trả lượt đã dùng theo người mua không) | Thấp | Người mua đã dùng hết lượt mở trang sản phẩm → thấy giá thường và câu báo. Người khác vẫn thấy giá Flash Sale. |

L1 **đã sửa** ở `0337f1c2` (main, 12/12), xem mục 8, câu 0.

L11 (menu "Flash Sale" khi không có đợt) thuộc `SiteChrome` của phiên 1, xem mục 7.

### Chữ do phiên 5 (`cau-chu`) đề xuất cho file của phiên 4

Glossary và giọng văn đã được duyệt ngày 12/12. Nguồn: `feat/r2-cau-chu`:
- `.agents/briefs/thuat-ngu-chuan/glossary.md`, mục "Bổ sung đã duyệt 12/12";
- `docs/research/cau-chu/giong-van.md`;
- danh sách đủ ở `docs/research/cau-chu/kiem-ke-chu.md` §B.2 và §C.3.

Cột đề xuất trong kiem-ke-chu.md chỉ là bản nháp; chỗ nào trái giong-van.md thì theo giong-van.md. Làm ở bước 5, cùng lượt với các lỗi P2.

| Chỗ | Hiện tại | Đổi thành |
|---|---|---|
| `app/(site)/s/[host]/register/page.tsx:57` | "Xác thực email một lần tại …" | "Nhập mã xác thực đã gửi tới email của bạn." |
| `features/account/orderMeta.ts:73` | "Cảm ơn bạn đã mua sắm tại NexusMart" | Dùng tên cửa hàng |
| `features/account/orderMeta.ts:580` | "Khách hàng đã cập nhật địa chỉ…" (người mua đang đọc) | "Bạn đã cập nhật…" |
| Placeholder địa chỉ ở trang thanh toán | Trông như dữ liệu thật | "Ví dụ: …" |
| `SitePdpView.tsx:1662`, `OrderDetailClientView.tsx:3027` | "Chat với cửa hàng" | "Nhắn tin cho cửa hàng" |

`features/account/AuthForms.tsx` do phiên 5 đang sửa chữ, phiên 4 không đụng.

**Route BFF che mất câu báo lỗi mới.** Phiên 5 chuyển sang ngày 12/12, chi tiết ở `feat/r2-cau-chu:docs/research/cau-chu/de-xuat.md` §7.
- **Bối cảnh:** phiên 5 đã thêm câu riêng trong `lib/server/error-map.ts` (nhánh `feat/r2-cau-chu`, chưa merge) cho CART_LIMIT_EXCEEDED, INVALID_PRICE, VOUCHER_NEW_USER_ONLY và FLASH_SALE_QUEUE_FULL. Các route của phiên 4 tự che lỗi trước khi lỗi tới error-map, nên người mua chưa thấy các câu này.
- **Cần làm** (làm sau khi `feat/r2-cau-chu` merge, để test của error-map khớp):

| Chỗ | Việc |
|---|---|
| `features/commerce/checkoutErrors.ts` `mapCartError` (dùng ở `api/cart/items/route.ts`, `api/cart/items/[skuId]/route.ts`) | Thêm CART_LIMIT_EXCEEDED, INVALID_PRICE, hoặc để lỗi rơi xuống `sanitizeGatewayError` |
| `mapVoucherError` (dùng ở `api/checkout/route.ts`) | Thêm VOUCHER_NEW_USER_ONLY |
| `api/checkout/flash-sales/[id]/queue/route.ts` | Tách FLASH_SALE_QUEUE_FULL ra trước khi gộp mọi lỗi 429 |
| `(site)/s/[host]/register/page.tsx:56-57` | Khi `step=otp`: tiêu đề "Xác thực email", phụ đề "Nhập mã xác thực đã gửi tới email của bạn." |
| `features/account/AccountClientView.tsx:1578` | "≥ 8" đổi thành "ít nhất 8 ký tự" |

- **Không sửa:** phiên 5 đã đổi giá trị mong đợi ở `app/api/auth/me/route.test.mjs:156` và `app/api/auth/password/route.test.mjs:255`. Phiên 4 không sửa hai dòng này.

## 2. Cải tiến

| # | Ưu tiên | Hạng mục | Shopify | Shopee / nền tảng khác | NexusMart hiện tại | Đề xuất | Công sức | Rủi ro hồi quy | Tiêu chí nghiệm thu |
|---|---|---|---|---|---|---|---|---|---|
| C1 | P1 | Xác minh số điện thoại cho COD ngay trong trang thanh toán | Không bắt xác minh, số điện thoại tuỳ chọn [shopify-tanmat-01] | Haravan/Sapo bắt nhập số điện thoại, không OTP (báo cáo agy) | Bắt rời trang sang `/account#verify-phone`. Số trong địa chỉ không điền sẵn. Mã gửi qua email. `CheckoutClient.tsx:1850`, `:2506-2523` [w390-18-checkout-cod] | Chọn COD mà chưa xác minh → mở hộp thoại OTP **ngay tại trang thanh toán**, điền sẵn số của địa chỉ giao. Vẫn giữ UC-PAY02. | M | Trung bình: chạm BFF xác minh số điện thoại của người mua | Người mua mới đặt được đơn COD **mà không rời `/checkout`**. Phần COD chỉ thêm ≤ 3 thao tác (gửi mã, nhập mã, xác nhận). |
| C2 | P1 | Phí ship và ngày giao không phải đoán | Chỉ ghi "tính ở bước thanh toán" | Trang sản phẩm Shopee có dòng "Shipping" theo địa chỉ tài khoản. Với tài khoản đã xem, dòng này hiện "Unserviceable Area", **chưa thấy số tiền**. Haravan/Sapo tính phí GHN/GHTK và ngày giao: chỉ có trong báo cáo agy, chưa kiểm. Căn cứ chắc chắn duy nhất là Baymard: chi phí phát sinh là lý do bỏ giỏ số 1. | Trang sản phẩm có ước tính nhưng phải mở accordion và chọn tỉnh, phường (+4 click). Giỏ không có dòng phí ship. Hạn giao ghi "x–y ngày". | Người mua có địa chỉ mặc định: trang sản phẩm và giỏ **tự hiện** phí và ngày nhận dự kiến (ví dụ "Nhận 15–17/12"). Khách hoặc người chưa có địa chỉ: một dòng "Phí ship từ …₫, tính chính xác ở bước thanh toán". | M | Thấp–trung bình: thêm một lần gọi ước tính phí, cần cache | Người mua có địa chỉ thấy phí và ngày ở trang sản phẩm **0 click**. Giỏ có dòng "Phí vận chuyển dự kiến". Hạn giao hiện ngày cụ thể. |
| C3 | P2 | Bộ lọc và sắp xếp danh sách | Dawn/Horizon có lọc theo còn hàng, giá, loại và tuỳ chọn phân loại (báo cáo agy) | Shopee: bộ lọc cột trái; sắp xếp Liên quan, Mới nhất, **Bán chạy**, Giá [shopee-tanmat-01] | Bộ lọc luôn trong sheet. Có danh mục, giá, đánh giá, từ khoá. Không có size, màu, còn hàng, Bán chạy. `features/site/catalog/CatalogFilterControls.tsx` [w1440-09-filter-sheet] | Thêm "Còn hàng" và "Bán chạy" trước (gateway đã có số đã bán và tồn). Lọc size/màu cần API product (phiên 6). | M (+ backend) | Trung bình: query catalog dùng chung với tìm kiếm | Ở 390 px, lọc "Còn hàng" và sắp "Bán chạy" ≤ 3 thao tác. URL giữ bộ lọc khi quay lại. |
| C4 | P2 | Trang chờ VietQR | Không áp dụng | Haravan/Sapo: VietQR động (báo cáo agy) | Có chuỗi EMV thô và nút sao chép. Không có tên chủ tài khoản. Không có nút lưu ảnh QR. `commerce/VietQrPreview.tsx:286` [w390-08-vietqr-pending] | Hiện ngân hàng, tên chủ tài khoản, số tiền, nội dung chuyển khoản, nút **"Lưu ảnh QR"** trên di động. Chuỗi EMV ẩn sau "Chi tiết". | S | Thấp | 390 px: thấy tên chủ tài khoản. Nút lưu ảnh tải về PNG. Không còn chuỗi EMV ở lớp hiển thị đầu. |
| C5 | P2 | Nhãn và giới hạn flash sale dễ hiểu | — | Shopee báo giờ bắt đầu ngay dưới giá [shopee-tanmat-02] | Prod: "tối đa 3 sản phẩm/đơn" và "Tối đa 2 suất/sản phẩm" đặt cạnh nhau [prod-w390-flash-sale] | Gộp làm một câu: "Mỗi sản phẩm tối đa 2 suất, mỗi đơn tối đa 3 sản phẩm flash sale". Đợt sắp diễn ra thì báo giờ bắt đầu ở trang sản phẩm. | S | Thấp | Một câu giới hạn duy nhất. Trang sản phẩm có đợt sắp tới hiện "Bắt đầu hh:mm dd/mm". |
| C6 | P2 | Danh sách tải thêm khi cuộn (UC-B20) | Dawn/Horizon phân trang | Shopee phân trang "1/15" | Nút "Xem thêm" | Tự tải khi cuộn gần cuối, giữ nút "Xem thêm" làm dự phòng. Baymard khuyên "Load more" hơn cuộn vô hạn thuần. | S | Thấp | Cuộn tới cuối thì tự tải trang sau. Tắt JS vẫn còn nút. |
| C7 | P2 | Đồng bộ tên tỉnh/thành | — | — | Form địa chỉ ở trang tài khoản dùng `lib/provinces.ts` ("Tỉnh Quảng Ninh"). Trang thanh toán dùng API shipping ("Thành phố Quảng Ninh", Cục Thống kê bản 24/11/2026). `features/account/AccountAddressForm.tsx` | Form tài khoản dùng cùng `/api/checkout/locations` như trang thanh toán | S | Thấp | Hai form hiện cùng một danh sách 34 tên |
| C8 | P2 | Câu chữ trong form địa chỉ | — | — | "Phường/xã (168/168)", "Tỉnh/thành phố (34 tỉnh/thành)" | Bỏ con số. Ô tìm phường có placeholder "Gõ tên phường/xã". | S | Thấp | Không còn chuỗi đếm "(n/n)" |

## 3. Số bước từ trang chủ tới lúc đặt xong đơn

"Bước" là một lần bấm hoặc chọn, không tính gõ chữ. Bước 1 là bấm thẻ sản phẩm ở trang chủ, giống cách đếm trong `hien-trang.md` §3.

| Kịch bản | 390 hiện tại | 390 sau | 1440 hiện tại | 1440 sau | Nhờ |
|---|---|---|---|---|---|
| Người mua cũ, có địa chỉ, thêm giỏ rồi thanh toán VietQR | chưa đo | — | 4 | 4 | Giữ nguyên |
| Người mua cũ, "Mua ngay", VietQR | chưa đo | — | khoảng 3 | khoảng 3 | Giữ nguyên |
| Người mua cũ, chọn size và số lượng, qua trang giỏ, COD và mã giảm giá | 9 | 9 | chưa đo | — | Giữ nguyên. Lời nhắc COD còn một (L8). |
| Khách → đăng nhập → COD và mã giảm giá | chưa đo | — | 7, phải thêm giỏ và chọn phân loại lại | 6, không chọn lại | L4 |
| Người mua mới → đăng ký → VietQR | 11 | 10 | chưa đo | — | L4 (đăng ký xong vào thẳng trang thanh toán) |
| Người mua mới → đăng ký → COD | khoảng 15, rời trang thanh toán một lần | khoảng 13, không rời trang | chưa đo | — | L4 và C1 |

Ở bước 5 sẽ đo đủ các ô "chưa đo" trước và sau khi sửa.

## 4. Trạng thái trống, lỗi, đang tải còn thiếu hướng dẫn

| Chỗ | Hiện tại | Cần |
|---|---|---|
| Mọi lần chuyển trang trong `(site)` | Không có `loading.tsx`. Bấm link không thấy phản hồi. | Khung đang tải (L12) |
| Trang thanh toán khi giỏ vừa đổi | Không báo gì, tổng tiền tự nhảy | "Giỏ hàng vừa thay đổi" và danh sách mới (L2) |
| Gợi ý tìm kiếm bị 429 hoặc lỗi mạng | Ô gợi ý trống, không có chữ | Ẩn hộp gợi ý, vẫn cho tìm khi bấm Enter. Không im lặng như đang không có kết quả. |
| Khách bấm mua | Toast rồi chuyển trang. Không nói món sẽ được giữ. | "Đăng nhập để mua, món bạn chọn sẽ được giữ" (L4) |
| COD chưa xác minh số điện thoại | Bảo sang trang Tài khoản | Hộp thoại OTP ngay tại chỗ (C1) |
| Lưu tài khoản nhận hoàn tiền | Form vẫn mở, không báo thành công | Trạng thái "đã nhận" (L10) |
| Bước xác nhận trả hàng | Không có số tiền hoàn | Số tiền, người chịu phí, nơi nhận (L5) |
| Size hết hàng sau khi đổi màu | Vẫn giữ chọn, không giải thích | Bỏ chọn và báo (L9) |
| Menu "Flash Sale" khi không có đợt | Trang trống có hướng dẫn | Ẩn menu (phiên 1) |
| Trang chờ VietQR khi hết hạn thanh toán | **Không thấy được**: lượt đi không đợi tới lúc hết hạn | Kiểm ở bước 5 |

Những chỗ đã tốt, giữ nguyên: giỏ trống, đơn hàng trống, wishlist trống, ví mã trống, tìm 0 kết quả (sau khi sửa L1), flash sale chưa có đợt, tra đơn sai số điện thoại.

## 5. Chỗ người mua phải đoán

1. **Phí ship.** Thẻ và giỏ không có. Trang sản phẩm phải bấm 4 lần mới thấy. Phí COD 1.500₫ chỉ xuất hiện ở trang thanh toán. → C2, và ghi phí COD ngay dưới lựa chọn COD.
2. **Ngày nhận hàng.** Chỉ có "x–y ngày". → C2, hiện ngày cụ thể.
3. **Mã giảm giá không dùng được.** **Không phải đoán**: lý do đã rõ ("Mua thêm 61.000₫…"), rõ hơn Shopify. Giữ nguyên.
4. **Giá trên thẻ có đúng không.** Nhãn flash sale giả (L1). Cùng sản phẩm, hai khối ở trang chủ hiện hai giá (K3, phiên 1).
5. **Trả hàng được bao nhiêu tiền, ai trả phí gửi.** Gửi xong mới biết (L5).
6. **Bấm "Đã nhận được hàng" thì mất gì.** Main đã có hộp thoại báo hết quyền trả hàng (K1).
7. **Giới hạn flash sale.** Hai câu giới hạn đặt cạnh nhau (C5).

## 6. Không làm, và lý do

- **Cho mua không cần đăng nhập.** UC-B05/B06 bắt đăng nhập. Thay vào đó giữ món đang mua qua bước đăng nhập (L4).
- **Trả hàng trong 15 ngày kể từ khi nhận, như Shopee.** UC-B17 quy định xác nhận đã nhận là hết quyền trả. Đổi hay không là quyết định nghiệp vụ, xem câu hỏi 5.
- **Nút thanh toán nhanh kiểu Shop Pay hay Apple Pay.** Ngoài phạm vi đặc tả. Ở Việt Nam chưa có ví tương đương được tích hợp.
- **Cuộn vô hạn thuần.** Baymard khuyên "Load more". Chỉ tự tải khi cuộn và giữ nút dự phòng (C6).
- **Gợi ý size, đặt trước hàng hết, so sánh sản phẩm.** Không có trong đặc tả. Cũng không hợp người bán nhỏ.
- **Thêm package UI mới.** Hợp đồng UI cấm.

## 7. Đề xuất cho phần dùng chung

| Phiên | File hoặc khu | Đề xuất | Căn cứ |
|---|---|---|---|
| 1 | `features/site/SiteChrome.tsx` | Chỉ hiện menu "Flash Sale" khi shop có đợt đang chạy hoặc sắp tới (L11) | `hien-trang.md` L11 |
| 1 | `features/site/SiteContentBlocks.tsx` | Giá trong khối danh mục ở trang chủ dùng cùng `cardPricing.ts` như thẻ ở trang `/products` (K3). Kiểm lại sau khi nạp `ece3af9c`. | K3 |
| 1 | Hero trên di động | Thẻ chữ của hero che ảnh ở 390 px | [w390-01-home] |
| 1 + hợp đồng UI | Cấu hình template | 4 template (one-page-launch, editorial, minimal-fashion, luxury-maison) chỉ có 1–2 thẻ một hàng ở 1440 px. Đề nghị tối thiểu 3 thẻ (Shopify mặc định 4). Chờ chủ dự án quyết. | `hien-trang.md` §6 |
| 6 | Service chat | Lời chào tự động gửi hai lần trong một phút (K2). Nội dung lời chào là cấu hình của shop (`greeting_message`), do backend gửi chứ không phải client `features/chat`. Kiểm lại sau khi nạp `b84650e2`. | K2 |
| 3 hoặc 4 | Nhãn trợ năng | Listbox "Suggestions" không có trong `web/src`, có thể là mặc định của thư viện, cần tìm nguồn ở bước 5. Ô tải file mặc định "Choose File" nên có nút tiếng Việt. | `hien-trang.md` §5 |
| 5 | Mẫu email và thông báo | Email đơn hàng và thông báo chào mừng ghi tên **cửa hàng**, không ghi "NexusMart". Đơn VietQR nhận 3 email trong 20 giây: gộp "Đã đặt" và "Đã thanh toán". | `hien-trang.md` §4 |
| 6 | API product/search | Lọc theo size, màu, còn hàng; sắp theo bán chạy (C3). Thứ hạng "ao thun xam" (K4). | C3, K4 |
| 6 | Wishlist | API lưu wishlist theo tài khoản (UC-B13). Phiên 4 sẽ nối UI. | UC-B13 |
| 6 | Stack audit và seed | Mỗi phiên dùng một tài khoản người mua riêng (giỏ `buyer@` bị ghi cùng lúc). Giới hạn tần suất của stack audit đang dùng chung, làm gợi ý tìm kiếm bị 429. | `hien-trang.md` §9 |
| 6 | `.agents/tools/ui-shots.mjs` | `PLAYWRIGHT_MODULE` ghi cứng đường dẫn Linux | `hien-trang.md` §2 |
| 6 | Gate trên `7d005f2c` | testdb đỏ 2 bài (DLQ của consumer promotion). e2e đỏ 2 bài (đối soát PaymentOps qua nửa đêm; W3B3 reindex và RBAC). 300 thông điệp trong DLQ sinh từ gate. | `hien-trang.md` §4 |

## 8. Câu hỏi cho chủ dự án

0. ~~L1 trước nửa đêm 12/12?~~ **Đã quyết 12/12:** chủ dự án duyệt sửa L1 ngay và cho phiên 4 sửa file gốc.
   - **Commit:** `0337f1c2`, đã lên main lúc 22:20 (giờ VN).
   - **Cách sửa:** chỉ sửa `fromContent()` trong `lib/catalog-map.ts`, đặt `isFlashSale: false`. Mọi nơi gọi `mergeProducts()` đều đi qua hàm này, nên không phải sửa `lib/server/sites.ts`. Kèm một test ở `lib/catalog-map.test.mjs`.
   - **Kiểm:** lint, format, `test:unit` 1223/1223, `check:data`, build đều xanh. Playwright 390 px trên `bach-dang`, cùng gateway audit: `/products` và trang tìm kiếm không có kết quả từ 2 nhãn giả còn 0, 0 lỗi console. Ảnh `.runs/website-cua-hang/shots/l1-{truoc,sau}-w390-*.png`.
1. ~~Ai sửa file gốc của L1?~~ Phiên 4 (đã quyết, xem trên).
2. **Nạp main lên stack audit?** Nạp bằng snap-gate, có giữ khoá. Mục đích là kiểm lại K1–K4 và L9 trước bước 5. Việc này làm gián đoạn các phiên đang đi luồng trên stack.
2. **COD:** đồng ý cho xác minh số điện thoại ngay trong trang thanh toán không (C1)? Mã vẫn gửi qua email vì chưa có nhà cung cấp SMS.
3. **Đăng nhập:** giữ đúng đặc tả, bắt đăng nhập và chỉ giữ món đang mua (L4)? Hay muốn cân nhắc cho mua không cần tài khoản như Shopify mặc định?
4. **Bố cục danh sách:** đổi 4 template đang có 1–2 thẻ một hàng lên tối thiểu 3 không? Việc này chạm cấu hình template của phiên 1.
5. **Trả hàng:** giữ UC-B17 (xác nhận đã nhận là hết quyền trả), hay theo Shopee cho trả trong một số ngày kể từ khi nhận?
6. **Bộ lọc size/màu/còn hàng (C3)** cần API của phiên 6. Có đưa vào vòng này không?
