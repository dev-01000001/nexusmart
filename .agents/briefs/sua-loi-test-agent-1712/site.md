# Swarm `site`: M2, M3, M4, M8, U20, U17, U19, U18

Đọc trước `.agents/briefs/sua-loi-test-agent-1712/common.md`, `web/CLAUDE.md` và skill `design-system`.
Trên site gian hàng, import thẳng từng file (không qua barrel) để giữ ngân sách First Load JS.

**Được sửa**
- `web/src/features/{site,search,platform,assistant,commerce,account,checkout,chat,product}/**`
- `web/src/app/(shop)/**`
- `web/src/app/(site)/**`
- `web/src/app/api/**`, TRỪ `api/admin/**` và `api/seller/**`
- `web/src/lib/**`
- `web/src/styles/ui.css`

**Cấm sửa**
- `web/src/features/{seller,admin}/**`
- `web/src/app/{(seller),(admin)}/**`
- `web/src/app/api/{seller,admin}/**`
- `web/src/components/**`: nếu cần sửa ở đây thì ghi vào báo cáo.
- `web/src/middleware.ts`
- `services/**`

## 1. M2: `/help#bao-mat` không chọn thẻ «Bảo mật»

- Hiện trạng:
  - `web/src/app/(shop)/(public)/help/page.tsx:34` có thẻ chủ đề `{ id: "bao-mat" }`.
  - `web/src/lib/legacyPaths.ts:110` ánh xạ neo cũ `"bao-mat": "security"`.
  - `openTargetFromHash` (`help/page.tsx:154-177`) gọi `normalizeLegacyHash` TRƯỚC khi xét thẻ chủ đề. Vì thế `#bao-mat` khớp neo câu hỏi `security` (dòng 97), rồi gọi `setActiveTab("all")` (dòng 160).
  - `#thanh-toan-doi-soat` cũng bị đưa về «Tất cả».
- Cần:
  - Hash trùng id thẻ chủ đề thì chọn thẻ đó.
  - Hash là neo câu hỏi thì mở câu hỏi đó VÀ chọn thẻ chủ đề của chính câu hỏi (không ép «Tất cả»).
  - Bốn thẻ khác vẫn chạy như cũ.
- Test: tách hàm thuần `hash → { tab, faqId }` rồi viết `node --test`, gồm các ca:
  - `#bao-mat` ⇒ thẻ «Bảo mật».
  - `#thanh-toan-doi-soat` ⇒ mở câu đó, thẻ là chủ đề của câu.
  - `#mua-hang` ⇒ thẻ «Mua hàng».

## 2. M3: `/track-order` nhận số điện thoại 8–9 chữ số

- Hiện trạng:
  - Trình duyệt `web/src/lib/a8-types.ts:208-210` và BFF `web/src/lib/server/storefront.ts:397` chỉ chặn khi dưới 8 chữ số.
  - Backend `services/order/internal/service/lookup.go:107-109` đòi số Việt Nam 10–11 chữ số bắt đầu bằng 0, sai thì trả 404 «Không tìm thấy đơn hàng…».
- Cần:
  - Dùng `isValidVietnamesePhone` có sẵn ở `web/src/lib/phone.ts:18`, cả ở trình duyệt lẫn BFF.
  - Câu lỗi nói rõ sai định dạng, theo glossary, không còn «tối thiểu 8 chữ số».
  - Đọc `lookup.go` để chắc dạng `84…`, `+84…` cũng khớp backend.
- Test `node --test`:
  - 9 chữ số ⇒ lỗi định dạng.
  - `0912345678` ⇒ hợp lệ.
  - `+84912345678` ⇒ hợp lệ nếu backend nhận.

## 3. M4: ô kiểm tên miền phụ trên `/` báo hợp lệ cho tên bị cấm

- Hiện trạng:
  - `web/src/features/platform/subdomain.ts:22-27` dùng `RESERVED_SUBDOMAINS.has(label)` thay vì `isReservedSubdomain(label)`. Hàm này ở `web/src/lib/site/host.ts:178-184`, chặn thêm `xn--` và tiền tố thương hiệu `FORBIDDEN_BRAND_PREFIXES`, ví dụ `vietcombank-uudai`.
  - `web/src/features/platform/SubdomainPreview.tsx:26-27` truyền chuỗi đã làm sạch, nên nhập `---` rơi về `"empty"` mà không báo lỗi.
- Cần:
  - Dùng `isReservedSubdomain`.
  - Đầu vào sau `trim()` không rỗng mà `suggestSubdomain` trả rỗng ⇒ báo lỗi (`"short"`), không im lặng.
- Test `node --test`:
  - `vietcombank-uudai` ⇒ `reserved`.
  - `xn--abc` ⇒ `reserved`.
  - `---` ⇒ có lỗi.
  - `thoi-trang-an` ⇒ `ok`.

## 4. M8: nhãn lệch giữa các màn website cửa hàng

Chuẩn hoá theo nhãn đang dùng ở nhiều chỗ hơn và theo glossary:
- Sắp xếp theo đánh giá dùng «Đánh giá cao» ở mọi màn. Hiện `web/src/features/site/SiteCollectionView.tsx:68` đang ghi «Đánh giá cao nhất».
- Lọc sao viết liền «5★», «Từ 4★»: `SitePdpView.tsx:1347` đang có dấu cách.
- Nút lưu mã giảm giá ghi «Lưu mã» ở trang sản phẩm: `SitePdpView.tsx:1864`.

Không cần test, chỉ đổi chữ.

## 5. U20: header dính che đích cuộn

- Header host gốc là `PlatformHeader.tsx:159` `sticky h-16`. Header Kênh Người Bán là `AppShell.tsx:206` `sticky h-14`.
- Các chỗ bị che dùng `scrollIntoView` hoặc focus:
  - Tiêu đề câu hỏi ở `/help#…`.
  - Ô «Họ và tên» ở `/register` khi focus ô lỗi.
- Cần: thêm MỘT quy tắc toàn cục trong `web/src/styles/ui.css`: `html { scroll-padding-top: 5rem; }`, hoặc giá trị đủ cho header 64px cộng khoảng thở.
- Swarm `seller-a` và `seller-b` dựa vào quy tắc này cho các chỗ cuộn ở Kênh Người Bán, nên KHÔNG đặt quy tắc theo route.
- Không thêm `scroll-mt` rải rác khi quy tắc chung đã đủ.

## 6. U17: chữ bị cắt trên website cửa hàng và trang giới thiệu

- Ô «Lọc từ khóa» ở danh mục (`web/src/features/site/catalog/CatalogFilterControls.tsx`):
  - Chữ gợi ý «Tên sản phẩm, danh mục...» hiện «Tên sản phẩm, danh mụ».
  - Cột bộ lọc dính cắt mất ô này ở đáy màn. Cột dính dài hơn màn thì phải cuộn được bên trong, ví dụ `max-h` theo màn cộng `overflow-y-auto`, hoặc thôi dính.
- Ô tỉnh ở «Ước tính phí vận chuyển» trên trang sản phẩm (`web/src/features/site/catalog/PdpShippingSelects.tsx`) hiện «Chọn tỉnh/thành p».
- Thẻ «Xưởng dệt» ở `/about` hiện «Áo Thun Cotto»: dữ liệu ở `web/src/features/platform/showcaseTemplates.ts`, cần tìm chỗ render thẻ.
- Cách sửa: ưu tiên rút gọn chữ gợi ý cho vừa ô; nếu là tên riêng thì cho xuống dòng thay vì cắt.
- Yêu cầu: không chữ nào bị cắt ở 390px và 1440px.

## 7. U19: khung Trợ lý AI trên website cửa hàng

File: `web/src/features/assistant/SiteAssistantWidget.tsx`.
- Tên cửa hàng ở đầu khung bị cắt thành «Cửa hàng Thử ...» mà không có cách xem đủ: thêm `title` với tên đầy đủ, hoặc cho xuống 2 dòng.
- Liên kết «Đăng nhập» (khoảng dòng 1298) chỉ 65×16. Tăng vùng bấm lên tối thiểu 24×24 (WCAG 2.5.8); trên mobile thì theo `web/CLAUDE.md`, tối thiểu 40×40.

## 8. U18: khối «Mở cửa hàng» trên `/` che chữ (kiểm trước)

- Lượt chạy báo khối «Mở cửa hàng» che câu hỏi cuối của «Câu hỏi thường gặp» và chữ thẻ «Kho Basic Sài Gòn».
- Đọc `web/src/features/platform/PlatformHome.tsx` và các `Home*.tsx`, tìm margin âm, `absolute`, `sticky` hay `z-index` gây chồng lấn. Có nguyên nhân trong mã thì sửa tối thiểu.
- Không tìm thấy (ví dụ chỉ là ảnh chụp giữa lúc chuyển động `data-reveal`) thì KHÔNG sửa. Ghi vào báo cáo những gì đã đọc.
- Giữ ngoại lệ trang chủ ở contract §5.

## Kiểm trước khi báo xong

Chạy trong `web/`:
```
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test <các tệp test mới>
npx eslint <các tệp đã sửa>
npx prettier --check <các tệp đã sửa>
npx tsc --noEmit -p .
```
