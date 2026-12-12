# Swarm E: trang sản phẩm và trang thanh toán (L8, L9)

Đọc `P2-CHUNG.md` và `CHUNG.md` cùng thư mục trước.

## File được sửa

- `web/src/app/(site)/s/[host]/checkout/CheckoutClient.tsx`: chỉ phần phương thức thanh toán COD (L8).
- `web/src/features/site/SitePdpView.tsx`: chỉ phần chọn phân loại, ô "Sẵn kho" và khu nút mua (cả thanh mua trên điện thoại `[data-mobile-buybar]`). Không đụng luồng mua khi chưa đăng nhập (`pdpPurchaseIntent`, đã sửa ở P1).
- `web/src/features/site/pdpOptionHelpers.ts` và `pdpOptionHelpers.test.mjs`.
- `web/src/features/product/pdpFlashHelpers.ts` và test của nó: **phải sửa** `resolveSelectedPdpSku` (`:116`). Chỉ `SitePdpView.tsx:367` gọi hàm này.
  - Hiện tại, khi không có SKU khớp đủ các nhóm, hàm lùi về SKU đầu tiên khớp **một** nhóm (`partialMatch`, `:142-147`).
  - Hệ quả: bỏ chọn size xong thì hàm tự chọn lại một size, có khi chính size 2XL hết hàng. `effectiveSelectedOptions` lấy theo SKU đó.
  - Sửa sao cho trạng thái "đã chọn màu, chưa chọn size" không bị tự lấp, nhưng vẫn giữ hai việc mà phần lùi đang phục vụ: SKU mặc định khi mở trang (`defaultSkuMeta`) và link `?sku=`. Thêm test cho cả ba.

## L8: lời nhắc COD hiện hai lần

- **Hiện tại.** Khi số điện thoại chưa xác minh, ô COD (`CheckoutClient.tsx:2701-2708`) hiện cùng lúc:
  - dòng đỏ `reason`: "Vui lòng xác minh số điện thoại trong mục Tài khoản...";
  - dòng xám "Cần xác minh số điện thoại trước khi đặt hàng COD.".

  Bên dưới còn link "Xác minh số điện thoại để bật COD".
- **Cần.** Chỉ còn một lời nhắc: bỏ dòng xám, giữ dòng đỏ và link. Không đổi chữ của dòng đỏ (phiên 5 lo phần chữ).

## L9: đổi màu vẫn giữ size đã hết hàng; ô "Sẵn kho 0"

- **Hiện tại.** Ví dụ trên stack: `ao-thun-cotton-compact-trang`, màu "Xanh than" size "2XL" hết hàng, các tổ hợp khác còn.
  - Chọn "Trắng tinh" + "2XL", rồi đổi sang "Xanh than": `handleSelectOption` (`SitePdpView.tsx:628`) chọn SKU khớp đúng màu và size dù SKU đó hết hàng.
  - Kết quả: nhóm size không còn ô nào được chọn (ô 2XL bị gạch), nút mua đổi thành "Hết hàng". Ô thông số hiện "Sẵn kho 0" (`:1544`). Không có câu giải thích.
- **Cần.**
  1. Đổi giá trị một nhóm mà tổ hợp mới hết hàng, nhưng giá trị mới vẫn còn hàng ở tổ hợp khác: giữ giá trị mới và bỏ chọn giá trị của nhóm làm tổ hợp hết hàng (thường là size). Khi đó không có SKU nào được chọn để mua.
  2. Ngay dưới nhóm vừa bị bỏ chọn, hiện một câu: "<Màu> đã hết size <2XL>. Bạn chọn size khác." Dùng tên nhóm thật (`group.label`). Câu mất khi người mua chọn lại.
  3. Chưa chọn đủ phân loại thì nút "Thêm vào giỏ" và "Mua ngay" bị khoá, có chữ "Chọn <tên nhóm còn thiếu>". Áp dụng cả trên máy tính lẫn thanh mua trên điện thoại. Không được tự chọn size thay người mua.
  4. Ô thông số: SKU đã chọn còn 0 thì hiện "Hết hàng" thay "0". Chưa chọn SKU thì không hiện ô.
  5. Không làm hỏng:
     - SKU mặc định khi mở trang;
     - link có `?sku=`;
     - Flash Sale (`liveTargetFlashId`, biểu tượng tia sét);
     - luồng mua khi chưa đăng nhập của P1;
     - sản phẩm một nhóm phân loại và sản phẩm không có phân loại;
     - ảnh đổi theo màu.
- **Test.** Hàm thuần quyết định kết quả khi đổi một giá trị phân loại (SKU được chọn hoặc không, các giá trị còn giữ, câu giải thích nếu có). Các ca:
  - tổ hợp mới còn hàng;
  - tổ hợp mới hết hàng nhưng màu mới còn size khác (ca lỗi, phải fail trên code cũ);
  - màu mới hết toàn bộ;
  - sản phẩm một nhóm.

  Cùng test hiển thị ô "Sẵn kho" nếu đưa ra hàm thuần.

## Kịch bản manager sẽ tự kiểm (390 và 1440 px, site `bach-dang`)

- `/products/ao-thun-cotton-compact-trang`: chọn "Trắng tinh" + "2XL", đổi sang "Xanh than" → size bị bỏ chọn, có câu giải thích, nút mua khoá với chữ "Chọn ...". Chọn "L" → mua được. Không còn "Sẵn kho 0".
- Tài khoản mới chưa xác minh số điện thoại, vào thanh toán: ô COD chỉ có một lời nhắc và link xác minh.
