# Nghiệm thu P2: website cửa hàng, luồng người mua (L6–L10, L12)

Phiên 4, bước 5, đợt 2. Nhánh `feat/r2-website-cua-hang-p2`, commit sửa `11279c1a`, nối tiếp P1 (`027281c9`). Brief ở `.agents/briefs/sau-trinh-bay-1212/website-cua-hang/` (`P2-CHUNG.md`, `D-trang-don.md`, `E-pdp-thanh-toan.md`, `F-dang-tai.md`).

## 1. Cách làm

- Ba swarm agy chạy song song, mỗi swarm một nhóm file riêng:
  - D: trang đơn, L6, L7, L10;
  - E: trang sản phẩm và thanh toán, L8, L9;
  - F: trạng thái đang tải, L12.
- Manager review bằng `code-review`, `ponytail-review` và `security-review` (rà tại chỗ). Sau đó yêu cầu từng swarm gọn lại code.
- Đi luồng bằng Playwright, trình duyệt Chrome thật, ở 390 và 1440 px:
  - "Trước": web của stack audit `:43000`, dựng 12/12 17:54 UTC, gate `r2-g1`.
  - "Sau": bản build nhánh P2 chạy ở `:43901`.
  - Cả hai dùng chung gateway audit.
- Kịch bản: `.runs/website-cua-hang/scripts/p2walk.mjs` (gồm `l9`, `l8`, `l6`, `l10`, `l12`).
- Ảnh: `.runs/website-cua-hang/shots/p2-{p2truoc,p2sau}-w{390,1440}-*.png`.
- Dữ liệu dựng trên stack audit (đơn thử của `r2web`):
  - đơn COD `2345251c` có khoản hoàn chờ tài khoản (cửa hàng chọn `ACCEPT_REFUND`);
  - đơn COD `7693068c` chờ gửi trả (`ACCEPT_RETURN`);
  - tài khoản thử `r2s5.sau2.w1440…` chưa xác minh số điện thoại, đã thêm một địa chỉ.

## 2. Trước và sau

Cột "Sau" đi trên bản build ngay trước lần sửa cuối của E. Lần sửa đó chỉ bỏ dòng xám cạnh ô số lượng. Bản `11279c1a` chưa được đi lại, xem mục 8.


| Lỗi | Trước (`:43000`) | Sau (`:43901`) |
|---|---|---|
| L6 | Đơn hoàn tiền: có link "Xem phiếu vận đơn", 1 chuỗi "Ctrl+P". Đơn chờ gửi trả: 2 chuỗi "Ctrl+P" (phiếu chiều đi và phiếu hoàn hàng). | 0 "Ctrl+P", không còn phiếu chiều đi. Đơn chờ gửi trả có nút "In / Lưu PDF" mở `/api/shipping/labels/<mã>?order_id=…` ở tab mới, HTTP 200. Đạt ở 390 và 1440. |
| L7 | Thẻ "Vận đơn giao hàng" có dòng thời gian riêng (2 mốc), trùng "Nhật ký hành trình". | Thẻ vận đơn chỉ còn hãng và mã vận đơn (0 mốc). Trang chỉ còn một dòng thời gian. |
| L8 | 3 dòng cùng ý: câu đỏ "Vui lòng xác minh số điện thoại…", dòng xám "Cần xác minh số điện thoại trước khi đặt hàng COD.", link "Xác minh số điện thoại để bật COD". | Còn câu đỏ và link. |
| L9 | Chọn Trắng tinh + 2XL, đổi sang Xanh than (2XL hết hàng): không còn size nào được chọn, nút "Hết hàng", không có câu giải thích. | Size bị bỏ chọn, 2XL bị gạch. Có câu "Xanh than đã hết kích cỡ 2XL. Bạn chọn kích cỡ khác." Nút mua khoá với chữ "Chọn kích cỡ", cả trên thanh mua ở 390. Chọn L thì mua được ("Mua ngay (179.000₫)"). |
| L10 | Lưu tài khoản xong form vẫn mở, kèm dòng "Tài khoản nhận hoàn: VCB · ****6789". | Form đóng, hiện "Đã nhận thông tin: Vietcombank (VCB) ****6789" và nút "Sửa". "Sửa" mở form với ô số tài khoản trống. "Hủy" quay về trạng thái đã nhận. Lưu số mới thì hiện ****4321 (390). |
| L12 | Slow 4G: bấm link xong không có dấu hiệu gì, URL đổi sau 0,7–1,5 giây. | Thanh đang tải (`role="status"`, "Đang tải trang") vào DOM 0–1 ms sau sự kiện click, ở 6 lần chuyển trang × 2 khổ. Tắt khi trang mới hiện. |

Ghi chú về số đo L12:
- Lúc đo, máy tải rất cao (load 51–87 trên 10 nhân).
- Tính từ lúc gọi lệnh click của Playwright thì là 93–332 ms. Phần chênh là thời gian Playwright kiểm phần tử trước khi bấm, không phải độ trễ của trang.

## 3. Chỗ khác với đề xuất đã duyệt

- **L12 không dùng `loading.tsx`.**
  - `loading.tsx` làm trang stream. Khi đó `notFound()` và `redirect()` trong page trả 200 thay vì 404/307.
  - `loading.tsx` ở `products/` và `orders/` còn bọc luôn route con.
  - e2e-web đang kiểm 404 ở:
    - PDP của shop khác (`03_isolation_and_security.test.mjs:220-224`);
    - `/products/khong-ton-tai` và `/collections/khong-ton-tai` (`04_site_lifecycle_and_seo.test.mjs:448`);
    - đơn của site khác (`03_isolation_and_security.test.mjs:377`).
  - Thay vào đó là thanh đang tải phía trình duyệt, `features/site/SiteNavigationPending.tsx`, gắn ở `template.tsx`.
  - Trên Slow 4G, mỗi lượt gọi máy chủ đã quá 200 ms, nên chỉ phản hồi phía trình duyệt mới đạt mục tiêu ≤ 200 ms.
  - Kiểm lại trên bản P2: `/products/khong-ton-tai` 404, `/collections/khong-ton-tai` 404, `/orders/<id>` khi chưa đăng nhập 307. Giống hệt bản cũ.
- **L7 không gộp sự kiện vận chuyển vào nhật ký.**
  - Bằng chứng: trên DB audit, `order_timeline_events` đã ghi mọi sự kiện của hãng vận chuyển. Ví dụ đơn `9fd3b051`: `SHIPPING→SHIPPING` với ghi chú "[failed] Không liên lạc được với người nhận…" và "[delivering] Bưu tá đang giao lại…".
  - Vì vậy chỉ cần bỏ dòng thời gian trong thẻ vận đơn. Bản đầu của swarm D có helper gộp 377 dòng; đã xoá.
- **L9:** template của `bach-dang` không có ô "Sẵn kho". Phần "Hết hàng thay cho 0" ở template `sport-telemetry` có unit test, nhưng chưa đi trên trình duyệt.

## 4. Test tái hiện

| Lỗi | Test |
|---|---|
| L6 | `web/scripts/w2a-web.test.mjs` test 7: trang đơn của người mua phải có "In / Lưu PDF" và không có "Ctrl+P". Trước đây test này bắt buộc phải có "Ctrl+P". Thêm Playwright `l6`. |
| L7 | Playwright `l6`: số mốc trong thẻ vận đơn, 2 trước và 0 sau. Đây là thay đổi chỉ bỏ phần hiển thị nên không có unit test. |
| L8 | Playwright `l8`: đếm dòng nhắc, 3 trước và 2 sau. |
| L9 | `features/site/pdpOptionHelpers.test.mjs` (`selectPdpOptionValue`, `resolveMissingPdpOptionGroup`, ô Sẵn kho) và `features/product/pdpFlashHelpers.test.mjs`. Đã chạy test mới với `resolveSelectedPdpSku` cũ: 1 fail, đúng như mong đợi. Thêm Playwright `l9`. |
| L10 | `features/account/refundBankAccountView.test.mjs`: 4 chế độ hiển thị, tên ngân hàng, bản nháp để trống số tài khoản. Thêm Playwright `l10`. |
| L12 | `features/site/siteNavigationPendingHelpers.test.mjs`: các trường hợp bỏ qua (phím bổ trợ, chuột giữa, `target`, `download`, khác origin, chỉ đổi `#hash`, cùng URL) và test `template.tsx` có gắn component, không có `loading.tsx`. Thêm Playwright `l12`. |

## 5. Lệnh kiểm (trong worktree, `web/`)

- `npx eslint` và `npx prettier --check` trên 14 file đã đổi: sạch.
- `npx tsc --noEmit -p .`: 0 lỗi.
- `npm run test:unit`: 1265/1265 pass, chạy lại trên `11279c1a`.
- `NEXT_DIST_DIR=.next-p2 npm run build`: rc 0.
- Gate đầy đủ: chạy trên đầu tàu `release/r2-t1` @ `f1b7e1f8` (có P2 qua merge `082f9c61`), do phiên điều phối chạy. Kết quả: testdb PASS(11), e2e 0 FAIL, e2e-web 97/97, lint/test/web unit 0.

## 6. Bảo mật và kiến trúc

- Chỉ sửa `web/`. Diff của `services/`, `pkg/`, `proto/`, `gen/` trống. Không thêm package, không đổi API.
- `security-review` (tại chỗ, rà lại trên diff cuối `027281c9..11279c1a`): không có phát hiện HIGH hay MEDIUM.
  - Link phiếu hoàn hàng vẫn đi qua BFF cùng origin, `rel="noopener noreferrer"`.
  - Không dùng `dangerouslySetInnerHTML`.
  - Số tài khoản chỉ hiện bản đã che. Ô số tài khoản để trống khi sửa.
  - Thanh đang tải chỉ đọc `href` để so origin và đường dẫn.

## 7. Gộp nhánh

`git merge-tree` của nhánh P2 với các nhánh khác:
- `main`, `feat/r2-on-dinh-dong-goi`, `feat/r2-cau-chu`, `feat/r2-trinh-sua-website`, `feat/r2-tro-ly-ai`: 0 xung đột.
- `feat/r2-kenh-nguoi-ban`: 1 xung đột ở `web/scripts/w2a-web.test.mjs`, test 7, vì cả hai cùng sửa phần kiểm chữ phiếu vận đơn. Đã báo phiên 3 cách gộp: giữ nhánh `OrderDetailClientView` của P2 đứng trước nhánh `else` của họ.

## 8. Đi lại trên đầu tàu và lên prod

- Lượt trình duyệt trên `f1b7e1f8` (bản build chạy với stack audit), khổ 390 và 1440: **đạt**.
  - P2: L6–L10 và L12.
  - Hồi quy P1: L13, L3, L4 (mua ngay và đăng ký có OTP), L2, Back, tham số sai, `?sku=`, flash sale. Đơn flash ghi `flash_sale_item_id` trong `order_items`.
  - Console: 0 lỗi. Mạng: 0 lỗi 4xx/5xx.
  - Lần đầu, kịch bản Back rồi mua lại ở khổ 390 bị timeout. Nguyên nhân là hai đơn thử L2 giữ 6/7 tồn của SKU nên không tăng được số lượng. Huỷ hai đơn rồi chạy lại thì đạt.
  - Đã huỷ đơn thử và kết thúc khung flash. Ảnh: `.runs/website-cua-hang/shots/{p2,s5}-t1-*`.
- Phiên điều phối nghiệm thu và push `main` lúc 02:37 ngày 13/12. Phiên điều phối báo chủ dự án đã nhắn họ cho gộp tất cả và tự deploy.

## 9. Còn lại

- **Dọn code thừa:** prop `initialShipmentEvents` của `OrderDetailClientView` không còn dùng, nhưng `orders/[id]/page.tsx` vẫn truyền vào và vẫn tải sự kiện vận chuyển. Bỏ được trong một đợt sau.
- **Tàu 2:** nhánh `feat/r2-website-cua-hang-t2` sửa chữ bị tách dòng trong `AlertDescription` ở 3 chỗ phía người mua, trong đó có hộp phụ phí khi đổi địa chỉ đơn trả trước. Lượt trình duyệt cho hộp này làm sau gate tàu 2.
