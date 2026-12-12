# Báo cáo Vòng 4 – Swarm B: neo bảng trợ lý góc trái dưới ở `/cart` trên desktop

## 1. Đã làm

Thực hiện đúng hướng đơn giản nhất theo brief `.agents/briefs/tro-ly-chat/r4-b-cart-panel.md` (chỉ sửa trong phạm vi được phép của Swarm B, không commit):

- `web/src/features/assistant/pageContext.ts:215-228`: thêm kiểu `SupportDockDesktopSide = "left" | "right"` và hàm thuần không phụ thuộc ngoài `getSupportDockDesktopSide(rawPathname)` (cùng kiểu với `shouldShowSupportLauncher` và `isAboveMobileStickyBar`): trả `"left"` cho `/cart` (gồm dấu `/` cuối, query/hash, tiền tố `/s/[host]`, nhánh `/cart/*`) và `"right"` cho mọi đường dẫn khác (kể cả `/checkout`, `/cart-items`, `/products/cart`, rỗng/nullish).
- `web/src/features/site/SiteSupportDock.tsx:9,92,190,197`: gọi `getSupportDockDesktopSide(pathname)`, áp class `lg:right-auto lg:left-5 lg:items-start` chỉ khi `dockDesktopSide === "left"`, đồng thời gắn `data-desktop-side={dockDesktopSide}` lên `[data-ui="site-support-dock"]`.
- `web/src/features/assistant/assistant.test.mjs:17,22,2543-2625`: thêm unit test `Review round 4: getSupportDockDesktopSide anchors dock left on /cart at lg+ without altering mobile/tablet or other routes` kiểm tra đủ nhánh đường dẫn, wiring trong `SiteSupportDock.tsx`, và xác nhận `cn()` (`tailwind-merge`) giữ nguyên toàn bộ override responsive (`right-3`, `md:right-5`, `lg:right-auto`, `lg:left-5`, `items-end`, `lg:items-start`, `bottom-22`, `md:bottom-22`, `lg:bottom-5`, `sm:top-16`).

### Kiểm tra hình học & bất biến bố cục

- **Desktop `lg+` trên `/cart`** (`#site-assistant-panel` rộng `sm:w-96` = 384 px, cao tối đa `sm:h-140` = 560 px, neo `lg:left-5 lg:bottom-5` với `sm:top-16`):
  - `#site-assistant-panel` nằm ở `x = 20–404 px`, `y = 170–730 px` (ở `1280×800`) và `y = 270–830 px` (ở `1440×900`) — nằm trọn trong viewport.
  - Cột `<aside>` "Tóm tắt đơn hàng" (chứa ô mã giảm giá, dòng "Tổng tạm tính", nút "Tiến hành thanh toán") trong `CartClient.tsx` trên cả 6 mẫu bố cục giỏ hàng bắt đầu từ `x ≥ 626 px` (1024 px), `x ≥ 780 px` (1280 px) và `x ≥ 860 px` (1440 px) → cách bảng trợ lý tối thiểu **376 px** ở `1280×800` và **456 px** ở `1440×900`, không giao nhau.
  - Kiểm tra trực tiếp file CSS biên dịch trong `.next-r4b/static/css/826d964b1bfeac49.css`: `.lg\:right-auto`, `.lg\:bottom-5`, `.lg\:left-5`, `.lg\:items-start` nằm sau `.md\:right-5` và `.items-end` trong stylesheet.
- **Dưới `lg` (390×844 và 768×1024)**: toàn bộ override mới đều mang tiền tố `lg:`, không đụng `bottom-22`, `isCartPage && "md:bottom-22 lg:bottom-5"`, `max-sm:inset-0` hay `max-sm:hidden` → bố cục giữ nguyên.
- **Trang khác ngoài `/cart` và `/checkout`**: `getSupportDockDesktopSide` trả `"right"` nên không thêm class nào; `shouldShowSupportLauncher` giữ nguyên luật ẩn nút khi đóng trên `/checkout`.

## 2. Chưa xong

- Chưa chạy kiểm tra trực quan bằng trình duyệt / Playwright trên stack chạy thật (`1280×800`, `1440×900`, `390×844`, `768×1024`) do luật chung không chạy `make up|seed|e2e|e2e-web` hay đụng container; manager sẽ đo lại bằng trình duyệt khi nghiệm thu.

## 3. Kết quả từng lệnh kiểm tra (trong `web/`)

| Lệnh | Kết quả | Chi tiết |
|---|---|---|
| `npm run lint` | PASS (exit 0) | 0 lỗi, 0 cảnh báo |
| `npm run format:check` | PASS (exit 0) | `All matched files use Prettier code style!` |
| `npm run test:unit` | PASS (exit 0) | `tests 1204`, `suites 55`, `pass 1204`, `fail 0` (`8399.7 ms`) |
| `npm run check:data` | PASS (exit 0) | `ALL 12 DATA INTEGRITY CHECKS PASSED.` |
| `NEXT_DIST_DIR=.next-r4b npm run build` | PASS (exit 0) | `Compiled successfully in 20.3s`, `Generating static pages (108/108)`. Đã hoàn nguyên `web/tsconfig.json`, `web/next-env.d.ts` và xóa `web/.next-r4b`. |

### First Load JS (so với mốc 273 / 279 kB)

- `/s/[host]`: **273 kB** (+0 kB — đạt)
- `/s/[host]/products/[slug]`: **279 kB** (+0 kB — đạt)
- `/s/[host]/cart`: **234 kB**
- Shared by all: **103 kB**

---

## 4. Vòng 4b – Hiển thị giá Flash Sale trên thẻ sản phẩm trong khung chat

### Đã làm

Chỉ sửa trong phạm vi `web/src/features/assistant/**` (giữ nguyên phần dock trái trên `/cart` ở mục 1, không chạm backend, không commit):

- `web/src/features/assistant/assistantTypes.ts:48-49,457-520,577-578`:
  - Thêm `isFlashSale?: boolean` và `flashSaleEndsAt?: string` vào `AssistantProductCard`.
  - Trong `parseProductCard`: lọc SKU đang hoạt động (`is_active !== false && inactive !== true`), quét các SKU còn hàng (`(available_stock ?? stock) > 0`) có `flash_price_vnd > 0` để chọn SKU có giá Flash Sale thấp nhất.
  - Khi tìm thấy SKU Flash Sale còn hàng: đặt `priceVnd` = `flash_price_vnd` thấp nhất, `maxPriceVnd = undefined` (không kéo dải giá sang `max_price_vnd` thường), `originalPriceVnd` = `original_price_vnd` của đúng SKU đó (fallback `price_vnd` của SKU nếu thiếu, chỉ giữ khi `> flash_price_vnd`), gắn `isFlashSale: true` và giữ `flashSaleEndsAt` nếu có.
  - Khi không có SKU sale còn hàng (gồm SKU sale hết hàng hoặc `inactive: true`): giữ nguyên hành vi và khóa đối tượng thẻ như cũ.
- `web/src/features/assistant/SiteAssistantWidget.tsx:1196-1220`:
  - Hiển thị giá gốc gạch ngang (`text-muted-foreground line-through` + `formatVnd(prod.originalPriceVnd)`) khi `prod.originalPriceVnd > (prod.maxPriceVnd ?? prod.priceVnd)`.
  - Hiển thị nhãn nhỏ `<Badge variant="warning" className="px-2 py-0.5">Flash Sale</Badge>` khi `prod.isFlashSale` (dùng token `--ui-badge-warning-bg`/`--ui-badge-warning-ink`, chữ `Flash Sale` đúng `.agents/briefs/thuat-ngu-chuan/glossary.md`, không thêm dependency hay import mới).
- `web/src/features/assistant/assistant.test.mjs:2627-2776`:
  - Thêm unit test `Review round 4b` phủ đủ 4 nhánh: nhiều SKU Flash Sale còn hàng + SKU thường (chọn giá Flash Sale thấp nhất + đúng `original_price_vnd` tương ứng), SKU Flash Sale hết hàng (bỏ qua, giữ nguyên giá thường), SKU Flash Sale rẻ hơn bị hết hàng/`inactive` (chọn SKU Flash Sale còn hàng tiếp theo), sản phẩm không sale (giữ nguyên như cũ), kèm kiểm tra wiring hiển thị `line-through` và `<Badge variant="warning">Flash Sale</Badge>` trong `SiteAssistantWidget.tsx`.

### Kết quả từng lệnh kiểm tra vòng 4b (trong `web/`)

| Lệnh | Kết quả | Chi tiết |
|---|---|---|
| `npm run lint` | PASS (exit 0) | 0 lỗi, 0 cảnh báo |
| `npm run format:check` | PASS (exit 0) | `All matched files use Prettier code style!` |
| `npm run test:unit` | PASS (exit 0) | `tests 1205`, `suites 55`, `pass 1205`, `fail 0` (`10631.3 ms`) |
| `npm run check:data` | PASS (exit 0) | `ALL 12 DATA INTEGRITY CHECKS PASSED.` |
| `NEXT_DIST_DIR=.next-r4b2 npm run build` | PASS (exit 0) | `Compiled successfully in 21.0s`, `Generating static pages (108/108)`. Đã hoàn nguyên `web/tsconfig.json`, `web/next-env.d.ts` và xóa `web/.next-r4b2`. |

### First Load JS vòng 4b (so với mốc 273 / 279 kB)

- `/s/[host]`: **273 kB** (+0 kB — đạt)
- `/s/[host]/products/[slug]`: **279 kB** (+0 kB — đạt)
- `/s/[host]/cart`: **234 kB**
- Shared by all: **103 kB**
