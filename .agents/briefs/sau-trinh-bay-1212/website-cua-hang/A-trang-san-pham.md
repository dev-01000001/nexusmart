# Swarm A: trang sản phẩm (L3, L4, L13)

Đọc `CHUNG.md` cùng thư mục trước.

## File được sửa

- `web/src/features/site/SitePdpView.tsx`
- `web/src/features/site/catalog/CartConfirmSheet.tsx`
- `web/src/features/commerce/cartSelection.ts` và test của nó
- File helper mới và test mới trong `web/src/features/site/`, ví dụ `pdpPurchaseIntent.ts` và `pdpPurchaseIntent.test.mjs`

`web/src/context/StoreContext.tsx` và `web/src/lib/redirect.ts` chỉ được đọc. Nếu thật sự phải sửa thì dừng lại và báo.

## L3: ngăn "Đã thêm vào giỏ" ghi "Tạm tính" nhưng chỉ tính món vừa thêm

- **Hiện tại.**
  - `SitePdpView.tsx:668-672` đặt `subtotalVnd = displayPrice * actualAdded`.
  - `CartConfirmSheet.tsx:87-88` ghi nhãn "Tạm tính".
  - Ví dụ: giỏ có 4 món, thêm món thứ 5 giá 179.000₫ → ngăn hiện "Tạm tính 179.000₫", còn `/cart` tổng 724.000₫.
- **Cần.**
  - Phần món vừa thêm giữ giá của món đó (đơn giá × số lượng vừa thêm).
  - Chân ngăn hiện **tạm tính và số sản phẩm của cả giỏ** ở cửa hàng này, lấy từ giỏ trả về sau khi thêm (`res.cart`).
  - Nhãn ví dụ "Tạm tính giỏ hàng (5 sản phẩm)".
  - Cách tính phải giống trang `/cart` khi chọn tất cả. Dùng lại helper mà `app/(site)/s/[host]/cart/CartClient.tsx` hoặc `features/commerce/` đang dùng; không viết công thức giá mới.
- **Test.** Hàm thuần tóm tắt giỏ: với giỏ 4 món + 1 món, tổng phải bằng tổng của 5 dòng.

## L4: khách bấm mua, đăng nhập xong thì mất món đã chọn

- **Hiện tại.** `SitePdpView.tsx:643-645`: chưa đăng nhập thì `router.push('/login?next=' + pathname)`. Sau khi đăng nhập hoặc đăng ký (kèm OTP), người mua quay về trang sản phẩm nhưng phân loại, số lượng và lệnh thêm giỏ đều mất.
- **Hợp đồng.**
  1. Chưa đăng nhập mà bấm "Thêm vào giỏ" hoặc "Mua ngay": chuyển tới `/login?next=<encodeURIComponent(path)>`.
     - `path = <pathname>?intent=add|buy&sku=<skuId>&qty=<n>`.
     - Thêm `&fsi=<flashSaleItemId>` nếu có.
  2. Kiểm `sanitizeNextPath` (`lib/redirect.ts`) có giữ query string không. Đọc `AuthForms.tsx` (chỉ đọc) để chắc cả luồng đăng nhập lẫn đăng ký + OTP đều chuyển về `next` kèm query. Nếu có chỗ làm rơi query thì báo, **không sửa** `AuthForms.tsx`.
  3. Khi trang sản phẩm mở với người đã đăng nhập và URL có `intent`:
     - kiểm `sku` thuộc sản phẩm này và còn bán; `qty` là số nguyên 1..giới hạn hiện có (tồn và giới hạn mỗi lần thêm như code đang áp);
     - chọn sẵn đúng phân loại;
     - chạy **đúng một lần** hàm thêm giỏ hoặc mua ngay đang có;
     - xoá các tham số khỏi URL bằng `router.replace` (không thêm lịch sử). Tải lại trang thì không chạy lại.
  4. Tham số sai (SKU lạ, qty không hợp lệ, intent lạ): bỏ qua, xoá tham số, không báo lỗi.
- **Test.** Hàm thuần `parsePdpPurchaseIntent(...)` và `buildPdpPurchaseIntentPath(...)`. Các ca: hợp lệ, sku không thuộc sản phẩm, qty âm, qty không phải số, qty vượt giới hạn (kẹp lại hoặc bỏ qua, tuỳ code hiện tại; ghi rõ chọn cách nào), intent lạ, có hoặc không có fsi.

## L13: "Mua ngay" cộng dồn vào giỏ

- **Hiện tại.**
  - "Mua ngay" gọi thêm vào giỏ (cộng dồn vào dòng cùng SKU), rồi `selectOnlyBuyNowSku` chỉ chọn SKU đó (`SitePdpView.tsx:633-649`, `features/commerce/cartSelection.ts:290`).
  - Tái hiện: Mua ngay SL 2, rời trang thanh toán, Mua ngay SL 2 lần nữa → thanh toán ×4, đơn ×4.
- **Cần.** "Mua ngay" làm cho dòng giỏ của SKU đó có **đúng số lượng vừa chọn**:
  - SKU đã có trong giỏ: đặt lại số lượng bằng hàm cập nhật số lượng sẵn có của giỏ;
  - chưa có: thêm như hiện nay;
  - sau đó chỉ chọn SKU đó như cũ.
  - Flash sale (`flashSaleItemId`) đi cùng đường này.
  - "Thêm vào giỏ" thường **giữ nguyên** cách cộng dồn.
- **Test.** Hàm thuần lập kế hoạch, ví dụ `planBuyNowCartMutation(cart, skuId, qty)` trả `{ kind: "add" | "set", quantity }`. Các ca: SKU chưa có; SKU đã có với số lượng nhỏ hơn, bằng, lớn hơn; giỏ rỗng hoặc null.

## Kịch bản manager sẽ tự kiểm

Trên `bach-dang`, ở 390 và 1440 px:
1. Khách bấm Mua ngay (size M, SL 2) → đăng nhập → vào thẳng trang thanh toán với đúng SKU ×2.
2. Khách bấm Thêm vào giỏ → đăng ký + OTP → giỏ có đúng món, ngăn giỏ mở.
3. Mua ngay SL 2 hai lần liên tiếp → trang thanh toán ×2.
4. Giỏ 4 món + thêm 1 → ngăn hiện tổng bằng `/cart`.
