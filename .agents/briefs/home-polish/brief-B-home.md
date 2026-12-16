# Luồng B — Trang chủ `/` xịn hơn: chuyển động, bento, accordion đổi ảnh, danh sách cửa hàng rê chuột

Đọc trước: `.agents/briefs/home-polish/contract.md` (luật chung, quyền sở hữu, điểm nối) và các brief cũ trong
`.agents/briefs/home-redesign/` (đặc biệt `brief-v2-A-luot2.md`: ảnh thật, mảnh UI nổi, không ảnh nào dùng hai lần trên `/`).
Ngoại lệ trang chủ (contract ui-unify §5) áp dụng cho file của bạn.

Mẫu tham khảo (chỉ học cách trình bày): shopify.com/vn/enterprise (dải logo chạy, dải số liệu lớn có vạch dọc, lưới thẻ tối có giao
diện mẫu chuyển động, accordion bên phải đổi ảnh bên trái, danh sách ngành hàng chữ lớn rê chuột đổi ảnh) và
shopify.com/vn/free-trial (thanh "Start for free" nổi dính đáy, FAQ có nút tròn +).

## Thứ tự trang mới

| # | Section | File |
|---|---|---|
| 1 | Hero video (giữ) | `HomeHero.tsx` |
| 2 | Dải "Đang bán trên NexusMart" chạy vô tận | `HomeHero.tsx` hoặc `HomeBrandMarquee.tsx` |
| 3 | Dải số liệu thật, đếm lên | `HomeStats.tsx` (mới) |
| 4 | Cửa hàng ghim (giữ, thêm hover) | `HomePinnedShop.tsx` |
| 5 | Tính năng: accordion đổi ảnh, `id="tinh-nang"` | `HomeFeatures.tsx` (viết lại) |
| 6 | Kênh Người Bán: lưới bento tối có mini UI chuyển động, `id="kenh-nguoi-ban"` | `HomeSellerBento.tsx` (mới, thay section 4 trong `PlatformHome.tsx`) |
| 7 | Cửa hàng đang bán: tên chữ lớn, rê chuột đổi ảnh bìa, giữ `id="shop-directory"` | `HomeShopsSection.tsx` (viết lại) |
| 8 | FAQ nút tròn +, `id="cau-hoi"` | `PlatformHome.tsx` hoặc `HomeFaq.tsx` |
| 9 | CTA cuối "Mở cửa hàng trong ba bước" (giữ) | `PlatformHome.tsx` |
| — | Thanh "Mở cửa hàng" nổi dính đáy | `HomeStickyCta.tsx` (mới, client) |

Section có anchor đặt `scroll-mt-16`. Giữ `href="#shop-directory"` ở nút "Xem các cửa hàng" của hero.

## 1. Hero

- Kéo hero lên dưới header (contract §3.1): `-mt-16`, `min-h-svh`, thêm `pt-16` vào đệm trên. Giữ video, poster, nút tạm dừng.
- Tiêu đề vào bằng công thức `lines` có sẵn: `h1` bọc `.lines`, mỗi dòng `<span class="line"><span data-line style="--i:n">`
  ("Cửa hàng" / "mang tên bạn"); đoạn mô tả và cụm nút dùng `data-rise` với `--i` tăng dần.

## 2. Dải thương hiệu chạy vô tận

- Giữ chữ "Đang bán trên NexusMart" và 8 cửa hàng hiện có (`filterHomeDirectorySites(…, 8)`), mỗi mục logo tròn + tên, link
  `site.origin`. Bản đầu đầy đủ ngữ nghĩa; bản nhân đôi `aria-hidden="true"` + `inert` + `motion-reduce:hidden`.
- Thêm vào `ui.css` các class `.nm-marquee-x`, `.nm-marquee-y`, `.nm-marquee-reverse`, `.nm-marquee-pause` đúng như contract §3.3
  (C cũng dùng). Track `flex w-max`, cha `overflow-hidden`. Dừng khi rê chuột/focus. Giảm chuyển động: một hàng tĩnh `flex-wrap`.
- Cỡ lớn hơn hiện nay: tên `text-lg md:text-xl`, logo `size-9`, khoảng cách rộng, nhìn như dải logo của Shopify.

## 3. Dải số liệu (`HomeStats.tsx`, server component)

Nền sáng, 4 cột (2 cột ở mobile), mỗi cột có vạch dọc trái `border-l border-border pl-6`, số `text-5xl md:text-6xl font-light
tabular-nums` đếm lên bằng `data-reveal="count"` + `data-count-to` (dấu chấm hàng nghìn kiểu Việt), nhãn `text-sm text-muted-foreground`.
Chỉ số thật, lấy từ code thay vì gõ tay khi có thể:
- số cửa hàng đang bán = `directory.total` (ẩn ô này nếu `!directory.ok` hoặc 0);
- số mẫu giao diện (đếm từ nguồn mẫu template trong `src/lib/site/` hoặc `showcaseTemplates.ts`);
- số tỉnh thành có bảng phí vận chuyển và số phường (đếm từ `src/lib/provinces.ts`; chỉ import ở server component).
Ghi trong báo cáo mỗi số lấy từ đâu. Tiêu đề h2 ngắn, ví dụ "Sẵn sàng bán hàng trên toàn quốc".

## 4. Cửa hàng ghim

Giữ bố cục; ảnh bìa `data-reveal="clip"`, rê chuột phóng nhẹ ảnh (`group-hover:scale-105 transition-transform duration-700
motion-reduce:transition-none`), nút có mũi tên trượt nhẹ khi hover.

## 5. Tính năng: accordion đổi ảnh (`HomeFeatures.tsx`, client, `id="tinh-nang"`)

- Giữ `h2` hiện có và nội dung 4 hàng hiện có (thiết kế + tên miền; COD + VietQR; phí vận chuyển; trợ lý AI), giữ đủ chữ test C5 đòi
  ("Phường Hoàn Kiếm", "Cỡ L", "Cỡ 31", "vải cá sấu"…; xem test "C5" trong `platform.test.mjs`).
- `lg`: cột trái là khung ảnh `sticky top-24` `rounded-2xl` `aspect-[4/5]`, xếp chồng 4 ảnh + mảnh UI nổi của từng mục; mục đang mở
  `opacity-100`, mục khác `opacity-0` + `aria-hidden` (`transition-opacity duration-500`). Cột phải là `Accordion` (`type="single"`,
  `collapsible={false}`, mặc định mục 1): tiêu đề `text-2xl font-normal`, nút tròn bên phải (`rounded-full`, icon `Plus` xoay thành `X`
  hoặc đổi `Minus` khi mở), nội dung gồm đoạn mô tả + 2–3 dòng `Check` + link "Xem hướng dẫn" tới `/help`.
- Mobile/tablet: không sticky; ảnh + mảnh UI của mục nằm trong nội dung mục đó (chỉ render một nơi theo breakpoint hoặc dùng cùng
  node, không trùng `alt` đọc hai lần).
- Có thể tự chuyển mục sau mỗi ~6 giây khi section trong màn hình và người dùng chưa tương tác; dừng hẳn khi rê chuột, focus hoặc giảm
  chuyển động. Nếu làm, có thanh tiến độ mảnh dưới tiêu đề mục đang mở.

## 6. Kênh Người Bán: lưới bento tối (`HomeSellerBento.tsx`, `id="kenh-nguoi-ban"`)

Dải `bg-foreground text-background`, `h2` "Vận hành gọn trong Kênh Người Bán", lưới `lg:grid-cols-3` (thẻ lớn chiếm 2 cột, 4–5 thẻ),
thẻ `rounded-2xl border border-background/10 bg-background/5 p-6 md:p-8`, mỗi thẻ: tiêu đề + 1 dòng mô tả + **mini UI chuyển động khi
cuộn tới** (bắt đầu khi có `data-shown` từ `RevealObserver`; chưa JS hoặc giảm chuyển động thì hiện trạng thái cuối):
- **Báo cáo AI bằng tiếng Việt** (thẻ lớn): bong bóng câu hỏi "Doanh thu tuần này so với tuần trước thế nào?", câu trả lời ngắn, biểu
  đồ đường SVG tự vẽ (`stroke-dasharray` + `stroke-dashoffset` chuyển về 0), điểm cuối nhấp nháy nhẹ. Tô vùng dưới đường bằng màu
  đặc có độ mờ, không gradient.
- **Đơn hàng, tồn kho và khuyến mãi**: 3 dòng đơn hiện lần lượt (`data-reveal="rows"`) với nhãn trạng thái; thanh tồn kho theo SKU
  dài dần (scaleX từ 0).
- **In vận đơn**: thẻ vận đơn A6 thu nhỏ trượt lên.
- **Tin nhắn với khách hàng**: bong bóng chat hiện lần lượt, dấu "đang nhập…" 3 chấm.
- (tuỳ chọn) **Flash Sale**: thanh suất đã bán + đồng hồ đếm ngược tĩnh.
Thêm công thức CSS mới vào `ui.css` trong khối `@media screen and (prefers-reduced-motion: no-preference)` theo kiểu `html.js
[data-reveal="draw"]…` nếu cần (đặt tên `data-reveal` mới, ghi chú như các công thức cũ). Giữ chữ "In vận đơn" và nội dung
`SELLER_CAPABILITIES`.
Tuỳ chọn: 1–2 ảnh sản phẩm thật (`/models/…`) trôi nhẹ ở mép dải theo cuộn bằng `animation-timeline: view()` trong
`@supports (animation-timeline: view())` (trình duyệt không hỗ trợ thì đứng yên), ẩn ở mobile.

## 7. Cửa hàng đang bán (`HomeShopsSection.tsx`, client, giữ `id="shop-directory"`)

Kiểu "For category leaders" của Shopify, trên dải tối:
- `lg`: cột trái danh sách 6–8 tên cửa hàng (cùng bộ lọc hiện nay), `text-3xl xl:text-5xl font-light`, mỗi tên là link `site.origin`;
  tên đang chọn `text-background` gạch chân, tên khác `text-background/50 hover:text-background`. Rê chuột hoặc focus vào tên nào thì
  cột phải (`sticky`) hiện ảnh bìa `coverUrl` của cửa hàng đó (chồng ảnh, crossfade), kèm logo, tagline và host.
- Mobile/tablet: dải thẻ cuộn ngang `snap-x snap-mandatory` (ảnh bìa + tên + tagline), không phụ thuộc hover.
- Dưới cùng: link "Xem tất cả cửa hàng" → `/shops`. Rỗng/lỗi thư mục: giữ cách xử lý hiện có.

## 8. FAQ

Giữ 5 câu hỏi và `<details name="platform-faq">`. Nút tròn bên phải `size-9 rounded-full bg-foreground text-background` icon `Plus`
xoay 45° khi mở (`group-open:rotate-45`). Nội dung mở ra mượt bằng `interpolate-size`/`::details-content` nếu hỗ trợ, không thì mở
thẳng.

## 9. Thanh "Mở cửa hàng" nổi dính đáy (`HomeStickyCta.tsx`, client)

- `fixed bottom-4` giữa màn hình (mobile: `inset-x-4`, tôn trọng `env(safe-area-inset-bottom)` bằng class Tailwind chuẩn hoặc
  `pb-[env(...)]` nếu buộc phải), thẻ `bg-foreground text-background rounded-2xl shadow-overlay`, dòng chữ "Mở cửa hàng" + một dòng
  phụ, form `GET` tới `/register` gồm `<input type="hidden" name="role" value="seller">` và ô `name` (nhãn ẩn "Tên cửa hàng",
  placeholder "Tên cửa hàng của bạn", `maxLength={64}`) + nút tròn mũi tên `aria-label="Mở cửa hàng"`. Gửi form không cần JS.
- Chỉ hiện khi hero đã ra khỏi màn hình **và** CTA cuối/footer chưa vào màn hình (`IntersectionObserver`). Ẩn thì `inert` +
  `aria-hidden`, trượt xuống + mờ (`transition`, `motion-reduce:transition-none`). Không che nút "Mở cửa hàng" khác trên trang.

## 10. Test và dọn dẹp

- `platform.test.mjs`: cập nhật `HOME_SOURCE_FILES` theo file mới; giữ nguyên danh sách chữ cấm/chữ bắt buộc (chỉ sửa nếu buộc phải,
  ghi lý do). Thêm test thuần cho logic mới có nhánh (ví dụ hàm chọn số liệu, hàm định dạng).
- `tests/e2e-web/01_root_platform.test.mjs`: chỉ sửa nếu thay đổi của bạn làm test sai ý (dải 8 cửa hàng vẫn phải link và hiện tên).
  Chạy `node --check`.
- Xoá file/hằng không còn dùng. Không ảnh nào dùng hai lần trên `/`.

## Lệnh phải xanh

Trong `web/`: `npm run lint`, `npm run format:check`, `npm run test:unit`, `npm run check:data`,
`NEXT_DIST_DIR=.next-hpB npm run build` (hoàn nguyên `tsconfig.json`, `next-env.d.ts`, xoá `.next-hpB`). Dán dòng First Load JS của `/`.

## Báo cáo

File sửa/tạo/xoá; thứ tự section thực tế; nguồn từng số liệu; công thức CSS đã thêm vào `ui.css`; kết quả từng lệnh; chỗ lệch brief.
