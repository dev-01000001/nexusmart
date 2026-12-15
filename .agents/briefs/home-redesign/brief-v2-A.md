# Trang chủ `/` – vòng 2: hướng A "ảnh và video thật làm chủ đạo" (lượt 1/2: hero + dải cửa hàng ghim)

Nhánh `feat/home-redesign` (đã có bản vòng 1, commit `1ec2e9b1`). Đọc lại `brief.md` cùng thư mục: mọi ràng buộc, test ghim,
chất lượng và lệnh kiểm tra ở đó vẫn áp dụng, trừ chỗ brief này ghi đè.

## Vì sao

Chủ dự án xem bản vòng 1 và nói "thiết kế trông chán lắm". Chẩn đoán của manager: cả trang chỉ có xám than + trắng, toàn chữ và
mảnh UI nhỏ, gần như không có ảnh thật, không có gì chuyển động. Chủ dự án chọn **hướng A**: video và ảnh thật lớn làm chủ đạo
(giống nhịp shopify.com bản Mỹ, không chép chữ/ảnh/logo của Shopify), và **ghim cửa hàng Kho Basic Sài Gòn** (`sai-gon`) thay vì tự
lấy cửa hàng mới xuất bản.

Làm hai lượt. **Lượt này chỉ làm hero và dải cửa hàng ghim** (+ loại trùng ảnh); phần còn lại của trang giữ nguyên như vòng 1. Manager
chụp ảnh cho chủ dự án duyệt rồi mới giao lượt 2.

## Ràng buộc mới về ảnh (bắt buộc)

Tài sản có độ phân giải thấp, đặt sai chỗ sẽ mờ trên màn hình Retina:
- `atmosphere/jacquard-loom-loop.webm`: 854×480, 6,6 s, 1,3 MB. Chỉ dùng làm **nền tràn màn hình dưới lớp phủ tối**.
- `atmosphere/jacquard-loom-poster.jpg`: 1920×1080 (khung tĩnh của video).
- `banners/*.jpg`: 1365×768 → chỉ đặt trong khung không rộng hơn `PLATFORM_CONTAINER` (`max-w-7xl`), bo `rounded-2xl`, không tràn mép.
- `models/*.jpg`: 896×1200 (dọc) → chỉ dùng ở khung rộng tối đa nửa container.
- Ảnh trong `/public` dùng `next/image` có `sizes` đúng; ảnh từ dữ liệu cửa hàng (URL ngoài) giữ `<img>` như `SiteDirectoryShared`.

## 1. Hero video tràn màn hình (viết lại `HomeHero.tsx`)

- Section tràn màn hình, cao gần đủ màn hình đầu dưới header: `min-h-[calc(100svh-4rem)]` (ngoại lệ arbitrary duy nhất được phép,
  chỉ ở hero). Nền `bg-foreground`.
- Lớp nền (tuyệt đối, `inset-0`, `aria-hidden`):
  - `next/image` poster `/atmosphere/jacquard-loom-poster.jpg`, `fill`, `priority`, `sizes="100vw"`, `object-cover`.
  - `<video autoPlay muted loop playsInline preload="auto" poster="/atmosphere/jacquard-loom-poster.jpg">` nguồn
    `jacquard-loom-loop.webm` (`type="video/webm"`), `object-cover`, `motion-reduce:hidden` (người bật giảm chuyển động chỉ thấy poster).
  - Lớp phủ đặc `bg-foreground/70` (cấm gradient). Không thấp hơn 70 %: chữ trắng trên vùng sáng nhất của khung dệt phải đạt ≥ 4,5:1.
- Nút **tạm dừng/phát video** (WCAG 2.2.2: chuyển động tự chạy > 5 s phải dừng được): một client component nhỏ duy nhất
  (`HomeHeroVideo.tsx`, `"use client"`) chứa `<video>` + nút icon `Pause`/`Play` (lucide) góc dưới phải, `aria-label` "Tạm dừng video
  nền" / "Phát video nền", `aria-pressed` hoặc đổi nhãn theo trạng thái, vùng chạm ≥ 40×40, `rounded-full`, focus ring sáng
  (`HOME_DARK_FOCUS`). Ẩn nút khi `motion-reduce` (video đã ẩn). Không thư viện mới.
- Nội dung (trên lớp phủ, trong `PLATFORM_CONTAINER`, đặt ở nửa dưới bên trái):
  - `h1` "Cửa hàng mang tên bạn": `text-5xl sm:text-6xl lg:text-8xl font-light tracking-tight text-background` (ngoại lệ `8xl`
    chỉ cho h1 này).
  - Đoạn dẫn giữ ý cũ, màu **`text-background`** đầy đủ (không `/75`), `text-lg md:text-xl`, `max-w-xl`.
  - 2 nút viên thuốc như vòng 1 ("Mở cửa hàng" → `/register?role=seller`; "Xem các cửa hàng" → `href="#shop-directory"`, bắt buộc
    giữ).
- Bỏ khung trình duyệt/khung điện thoại xem trước cửa hàng khỏi hero (cửa hàng ghim có dải riêng ở mục 2).
- Dải "Đang bán trên NexusMart" (logo tròn + tên, link `origin`) chuyển xuống ngay dưới hero, nền `bg-foreground`, tối đa 8 cửa hàng,
  **loại** cửa hàng ghim (`sai-gon`) và `ha-noi` (ảnh bìa Dệt Kim Hà Nội chính là poster video → tránh lặp ảnh). Rỗng thì ẩn.

## 2. Dải cửa hàng ghim: Kho Basic Sài Gòn (component mới `HomePinnedShop.tsx`, đặt ngay sau dải tên cửa hàng)

- Thêm trường `subdomain: string` vào `DirectorySite` (lấy từ `raw.subdomain`, rỗng nếu thiếu) trong
  `web/src/features/platform/directoryModel.ts`; cập nhật test của `normalizeDirectoryResponse` nếu có so sánh object.
- Hằng `HOME_PINNED_SUBDOMAIN = "sai-gon"`. Tìm cửa hàng ghim trong `directory.sites` theo `subdomain` (không theo `siteId` hay `host`,
  vì khác nhau giữa local và prod, và host đổi khi gắn tên miền riêng).
- Ảnh luôn là `/banners/campaign-running.jpg` (tĩnh, `next/image`), để dải này không phụ thuộc dữ liệu. Khung trong container,
  `rounded-2xl`, `overflow-hidden`, tỷ lệ `aspect-video` từ `md`, mobile `aspect-[4/5]` (`object-cover`).
- Thẻ nổi đè góc dưới trái ảnh (mobile: nằm dưới ảnh, chồng lên mép): nền `bg-card`, `rounded-xl`, `shadow-overlay`, gồm logo + tên
  cửa hàng, tagline (từ dữ liệu, rỗng thì bỏ), host, và nút viên thuốc "Xem website" (link `origin`). **Chỉ render tên/host/link khi
  tìm thấy cửa hàng**; không tìm thấy thì thẻ chỉ có tiêu đề chung, không link.
- Tiêu đề section (trên ảnh, nền trắng): `HOME_SECTION_H2`, ví dụ "Một thương hiệu, một website riêng"; 1 câu dẫn nói thật: cửa hàng
  bán trên tên miền phụ riêng, giao diện riêng, giỏ hàng và thanh toán riêng.
- **Không bịa**: không trích lời chủ cửa hàng, không số liệu doanh thu/đơn hàng/khách, không đánh giá sao. Chỉ dùng dữ liệu thật
  (tên, tagline, host).

## 3. Loại trùng ảnh ở phần còn lại

- `HomeShopsSection` (lưới 6 cửa hàng): loại `sai-gon` và `ha-noi`.
- Ảnh `campaign-running.jpg` không xuất hiện ở chỗ nào khác trên `/`.

## Phạm vi file lượt này

Được sửa/tạo: `HomeHero.tsx`, `HomeHeroVideo.tsx` (mới), `HomePinnedShop.tsx` (mới), `PlatformHome.tsx` (chèn section),
`HomeShopsSection.tsx`, `directoryModel.ts` (+ test liên quan), `platformStyles.ts`, `platform.test.mjs`. Không đụng các section khác
(features, studio, seller, FAQ, CTA): lượt 2 làm.

## Lệnh phải xanh

Như `brief.md`: `npm run lint`, `npm run format:check`, `npm run test:unit`, `npm run check:data`,
`NEXT_DIST_DIR=.next-home npm run build` (hoàn nguyên `tsconfig.json`/`next-env.d.ts`, xoá `.next-home`). Dán dòng First Load JS của `/`
(vòng 1: 214 kB; client component video được phép tăng nhẹ). Không dev server, docker, make, commit.

## Báo cáo

File đã sửa/tạo; cách tìm cửa hàng ghim; cách loại trùng; kết quả từng lệnh; chỗ lệch brief.
