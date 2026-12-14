# W1–W4: sửa web theo review-1412

## Luật chung cho mọi việc W

- **Nhánh:** `fix/review-1412`.
- **Worktree:** `/Users/Apple/Document/nexusmart-rv1412-fix`, `web/node_modules` đã symlink sẵn.
- **Đọc trước:** `AGENTS.md`, `web/CLAUDE.md`, skill `design-system`.
- **Báo cáo gốc của reviewer:**
  - `/Users/Apple/Document/nexusmart/.runs/review-1412/R5-bff.md`
  - `/Users/Apple/Document/nexusmart/.runs/review-1412/R6-ui.md`
  - Đọc đúng mã lỗi được giao. Manager đã tự kiểm, các mã đó là lỗi thật.
- **Nhiều agy cùng sửa worktree này**, mỗi agy giữ một tập file riêng:
  - F1 giữ: `SitePdpView.tsx`, `pdpFlashHelpers.ts`, `features/checkout/helpers.ts`, `lib/server/shopSearch.ts`, `lib/gateway-types.ts`, `app/(site)/s/[host]/{cart,checkout}/page.tsx`, `FlashSaleClient.tsx`, `app/api/checkout/flash-sales/usage/**`, `sellerApiTypes.ts`.
  - F2 giữ: `tests/ui-flows/**`.
  - Chỉ sửa file trong danh sách của việc mình, cùng file test mới cùng thư mục. Cần sửa file khác thì ghi vào báo cáo, không tự sửa.
- **Cấm:**
  - `git commit`, `git stash`, `git checkout`;
  - docker, `make *`, `npm run build`.
- **Test viết trước:** chạy đỏ, chép output đỏ; rồi sửa; rồi chạy xanh. Logic đặt trong hàm thuần có unit test, không nhét điều kiện vào JSX.
- **Kiểm tra trước khi báo xong:**

  ```bash
  cd web && npm run lint && npm run format:check && npx tsc --noEmit && npm run test:unit
  ```

  Test của agy khác đang sửa dở có thể đỏ. Nếu đỏ ở file không phải của mình thì ghi tên test, không sửa.
- **Chữ:** theo `.agents/briefs/thuat-ngu-chuan/glossary.md`. Với người mua thì xưng "bạn"; với người bán và nhân viên quản trị thì không dùng "bạn" (`docs/research/cau-chu/giong-van.md` 1a, 1b). Comment trong code viết tiếng Anh. Tiền là số nguyên VND.
- **Báo cáo:** `/Users/Apple/Document/nexusmart/.runs/review-1412/<W?>-report.md`, gồm file:dòng đã đổi, test, output đỏ/xanh, lệnh kiểm tra, phần bỏ qua.

## W1: trang chủ website cửa hàng và cache Flash Sale (R6-ui-02, R5-bff-04, R5-bff-05, R6-ui-04)

**File được sửa:**
- `web/src/lib/server/sites.ts`;
- `web/src/features/site/siteContext.server.ts`;
- `web/src/app/(site)/s/[host]/page.tsx`;
- `web/src/features/site/sections/SiteHeroSection.tsx`;
- `web/src/features/site/DenseGridHeroSearch.tsx`;
- `web/src/lib/catalog-map.ts`, chỉ khi bắt buộc.

**Việc:**

1. **R6-ui-02.** Trên trang chủ, sản phẩm có giảm giá cửa hàng mất giá giảm khi nằm trong khung Flash Sale đã hết suất, không hợp lệ, hoặc **chưa mở**. Nguyên nhân: `markFlashProducts` gắn `isFlashSale` cho mọi khung chưa kết thúc. `loadShopSiteRenderData` (`sites.ts:530`) gọi nó trước `applyActiveShopDiscountsToProducts`.
   - Sửa cho `loadShopSiteRenderData` theo đúng thứ tự của `loadShopCatalogPage` (`sites.ts:1018-1032`): làm giàu theo Flash Sale đang chạy, rồi mới áp giảm giá cửa hàng.
   - Trước khi bỏ `markFlashProducts`, rà mọi nơi đọc `isFlashSale` trên trang chủ.
   - **Test:**
     - sản phẩm trong khung sắp mở + giảm giá cửa hàng → còn giá giảm;
     - khung đang chạy và còn suất → giá Flash Sale thắng;
     - khung đang chạy nhưng hết suất → còn giá giảm.
2. **R5-bff-05.** `loadShopSiteRenderData` bỏ `extraProducts` của `buildShopFlashSlots`. Mang `flashProducts` qua `ShopSiteRenderData` và `SiteTemplateBundle`, rồi dùng ở nhánh dự phòng của `page.tsx:66`. Không trộn sản phẩm này vào lưới sản phẩm chung.
3. **R5-bff-04.** Khoá cache của `buildShopFlashSlots` (`sites.ts:395`) dựng từ toàn bộ `flashSkuIds`. Đổi sang khoá theo các SKU **còn thiếu** so với `products`. Thiếu 0 SKU thì không đụng cache, không gọi gateway. Có test.
4. **R6-ui-04.** `SiteHeroSection.tsx:189` truyền `productCount={products.length}`, tối đa 500. Đổi sang `productTotal ?? products.length`. Trong `DenseGridHeroSearch.tsx`, số hiện ra phải qua `formatInt`.

## W2: người mua, trả hàng và đổi hàng (R6-ui-01, R6-ui-06)

**File được sửa:**
- `web/src/features/account/returnRequestSummary.ts`;
- `web/src/features/account/orderMeta.ts`, chỉ hàm `resolveBuyerReturnRefundSummary` và helper mới;
- `web/src/features/account/orderReturnExchangeB09.ts`;
- `web/src/features/account/OrderDetailClientView.tsx`, chỉ phần chọn phân loại đổi hàng.

**Việc:**

1. **R6-ui-01.** Từ T27j, `list_refunds` trả cả leg hoàn phụ phí đổi địa chỉ. `sumSettledRefundsVnd` (`returnRequestSummary.ts:48`) và nhánh dự phòng ở `orderMeta.ts:1416-1437` cộng cả các leg này vào "đã hoàn", nên tiền hoàn dự kiến bị trừ sai.
   - Nguyên tắc: "đã hoàn" chỉ tính tiền thuộc `order.total`.
   - Leg hoàn phụ phí của lần đổi địa chỉ bị huỷ (`idempotency_key` bắt đầu bằng `address-surcharge-refund:`) không thuộc `order.total`. Leg hoàn thanh toán muộn (`is_late_payment`) cũng không.
   - Đọc `services/order/internal/service/t27j_surcharge_list_refunds_test.go` và brief `.agents/briefs/r2-on-dinh-dong-goi/T27j-surcharge-legs-visible.md` để biết đủ các loại leg và field.
   - Viết **một** helper dùng chung cho cả hai nơi.
   - `refund_amount_vnd === 0` hợp lệ (return `REFUNDED`, khách chịu phí ≥ giá trị) phải ra 0, không được rơi vào nhánh cộng leg. Chỉ dùng nhánh cộng khi field thật sự thiếu.
   - **Test:**
     - leg phụ phí bị huỷ đã hoàn → tiền hoàn dự kiến = tổng đơn;
     - đã có lệnh hoàn thật một phần → vẫn trừ đúng phần đó;
     - `refund_amount_vnd = 0` → 0.
2. **R6-ui-06.** Bộ chọn phân loại đổi hàng (`buildExchangeSkuOptionsForOrder`, `orderReturnExchangeB09.ts:325-389`) đang liệt kê, và tự chọn sẵn, SKU mà backend sẽ từ chối.
   - Áp cùng luật với backend (`services/order/internal/service/returns.go:2511-2538`):
     - giá trần = trung bình theo số lượng của `max(đơn giá đã trả, giá hiện tại của SKU gốc)` trên các dòng cùng sản phẩm;
     - `available_stock` phải ≥ tổng số lượng cần đổi.
   - SKU không hợp lệ: bỏ khỏi danh sách, hoặc hiện ở trạng thái tắt kèm lý do ngắn. Không bao giờ tự chọn sẵn.
   - Mỗi lựa chọn hiện giá.
   - Không còn lựa chọn hợp lệ nào thì giữ hành vi rỗng hiện có: gợi ý chuyển sang trả hàng/hoàn tiền.
   - **Test:**
     - SKU giá cao hơn → không chọn được;
     - tồn kho < số lượng → không chọn được;
     - SKU cùng giá còn hàng → chọn được;
     - SKU hiện tại (đổi do lỗi) vẫn còn trong danh sách nếu hợp lệ.

## W3: L-19 phần web, mã lỗi tới tay người mua (R5-bff-01, 02, 03)

**File được sửa:**
- `web/src/app/api/checkout/flash-sales/[id]/queue/route.ts`;
- `web/src/features/commerce/checkoutErrors.ts`;
- `web/src/app/api/cart/items/route.ts`, `web/src/app/api/cart/items/[skuId]/route.ts`;
- `web/src/app/api/vouchers/validate/route.ts`, `web/src/app/api/vouchers/preview/route.ts`, `web/src/app/api/checkout/route.ts`, chỉ khi cần;
- `web/src/features/commerce/cartEnrich.ts`, chỉ phần dịch `ineligible_reason`.

**Việc:**

- Truy theo Phụ lục A của `R5-bff.md`. Ba trường hợp đang sai:
  - `FLASH_SALE_QUEUE_FULL` bị đổi thành `RATE_LIMITED` + câu "thao tác quá nhanh" ở route hàng chờ;
  - `CART_LIMIT_EXCEEDED` và `INVALID_PRICE` rơi về câu chung ở hai route giỏ;
  - `VOUCHER_NEW_USER_ONLY` rơi về câu chung ở `validate`, `preview` và `checkout`.
- **Cách sửa gốc:** `error-map.ts` đã có câu riêng và đặt `safeMessageSpecific=true`. Nơi nào đang tự map lại mà bỏ qua câu này thì ưu tiên `err.safeMessage` khi `err.safeMessageSpecific`. Chỉ thêm nhánh vào `mapCartError`, `mapVoucherError`, `translatePromotionWarning` nếu không làm được như vậy.
- Giữ nguyên mã HTTP và giữ nguyên `code` gốc trong body: `FLASH_SALE_QUEUE_FULL` vẫn 429, nhưng `code` phải là `FLASH_SALE_QUEUE_FULL`.
- Rà `web/src/app/(site)/s/[host]/flash-sale/FlashSaleClient.tsx:309-312` xem client có xử lý riêng `RATE_LIMITED` không. File này F1 đang giữ, nên chỉ ghi vào báo cáo nếu client cần đổi theo.
- **Test:** mỗi mã ở mỗi đường ra đúng câu riêng và đúng `code`.

## W4: Kênh Người Bán và Trang quản trị (R6-ui-05, R6-ui-08, R6-ui-10, R6-ui-11)

**File được sửa:**
- `web/src/features/seller/site/SellerSiteEditorClient.tsx`;
- `web/src/features/seller/SellerFinancePayoutHelpers.ts`;
- `web/src/features/seller/SellerOverviewClient.tsx`;
- `web/src/features/seller/site/navEditorUtils.ts`;
- `web/src/app/(seller)/seller/profile/SellerProfileClient.tsx`;
- `web/src/features/admin/AdminPoliciesClient.tsx`;
- `web/src/features/admin/AdminReconciliationClient.tsx`.

**Việc:**

1. **R6-ui-05.** Hộp "Xuất bản" (và "Khôi phục", nếu cùng đường) đứng im khi `validateTemplateDraftClient` trả lỗi. `saveDraftInternal` chỉ `setFormError`, mà `DialogContent` không render `formError`. Hiện lỗi ngay trong hộp, bằng `Alert` destructive có sẵn.
2. **R6-ui-08.**
   - `formatLedgerAccountLabel` thêm nhánh `seller_fee_receivable` (đúng tên và dạng có tiền tố `:`) → "Công nợ phí trả hàng". Đối chiếu glossary; nếu glossary có thuật ngữ khác thì dùng thuật ngữ đó.
   - `/seller` (`SellerOverviewClient.tsx:506`, thẻ ở `591-596`) đang hiện `available_vnd`. Đổi sang `resolveWithdrawableVnd(initialBalance)`, cùng nhãn và cùng cách ghi chú công nợ như `/seller/finance`. Dùng lại helper có sẵn, không viết lại.
3. **R6-ui-10.** Thêm nhanh trang `about` hoặc `policies` vào menu đầu trang tạo mục trùng với mục `builtin` cùng đích. Trong `navHasHeaderPageTarget` và `navAvailablePagesForHeader` (`navEditorUtils.ts:120-148`), so trùng theo href đã phân giải (`resolveNavigationLinkHref`). Có test.
4. **R6-ui-11.** Bốn chuỗi ở seller và admin còn xưng "bạn". Viết lại không dùng "bạn", theo `giong-van.md` 1b:
   - `SellerProfileClient.tsx:1087`;
   - `SellerProfileClient.tsx:1728`;
   - `AdminPoliciesClient.tsx:319`;
   - `AdminReconciliationClient.tsx:3728`.
   Nếu có test dò đúng chữ cũ thì cập nhật test đó.
