# Luồng A — Header có mega menu, header trong suốt trên `/`, footer nhiều cột

Đọc trước: `.agents/briefs/home-polish/contract.md` (luật chung, quyền sở hữu file, điểm nối). Bạn chỉ sửa file thuộc luồng A.

Mẫu tham khảo (chỉ học cách trình bày): menu "Why Shopify" và "Products" của shopify.com. Panel xổ xuống rộng hết khung, có cột
nhóm chức năng (nhãn nhóm nhỏ màu nhấn, mỗi mục icon + tên), cột phải là thẻ ảnh nổi bật; header đổi nền khi cuộn.

## 1. Primitive `components/ui/navigation-menu.tsx`

Tạo primitive kiểu shadcn new-york trên `NavigationMenu` của gói `radix-ui` (đã có `@radix-ui/react-navigation-menu` trong
`node_modules`). Export `NavigationMenu`, `NavigationMenuList`, `NavigationMenuItem`, `NavigationMenuTrigger`, `NavigationMenuContent`,
`NavigationMenuLink`, `NavigationMenuViewport`, `NavigationMenuIndicator`. Màu qua token, bo góc theo vai trò, `shadow-overlay`.
Hiệu ứng mở/đóng bằng `data-[state=open]`/`data-[motion=*]` của Radix + `tw-animate-css`, có `motion-reduce:animate-none`.

## 2. Header desktop (`PlatformHeader.tsx`, ≥ `md`)

Thứ tự: logo · **Tính năng ▾** · **Cửa hàng ▾** · Về NexusMart · Trợ giúp … bên phải giữ nguyên (Đăng nhập, Mở cửa hàng, menu tài khoản,
Kênh Người Bán, Trang quản trị). Giữ nguyên chuỗi `{ label: "Cửa hàng", href: "/shops", matchPath: "/shops" }` trong mã (test đọc
nguồn), giữ link bỏ qua tới nội dung chính.

**Panel "Tính năng"** — 4 cột nhóm, cột 5 là thẻ ảnh:

| Nhóm | Mục (icon lucide + tên + mô tả 1 dòng) | Link |
|---|---|---|
| Thiết kế website | 8 mẫu giao diện · Tên miền riêng · Xem trước và xuất bản | `/#tinh-nang` |
| Bán hàng | Sản phẩm và tồn kho theo SKU · Mã giảm giá và Flash Sale · Trợ lý AI cho khách hàng | `/#tinh-nang` |
| Thanh toán và vận chuyển | Thanh toán khi nhận hàng (COD) · Chuyển khoản VietQR · Phí vận chuyển theo tỉnh, phường | `/#tinh-nang` |
| Vận hành | Đơn hàng và vận đơn · Báo cáo AI bằng tiếng Việt · Tin nhắn với khách hàng | `/#kenh-nguoi-ban` |

Mục nào có câu hỏi tương ứng trong `/help` thì có thể link `/help` thay vì anchor trang chủ (chỉ link anchor đang có thật trong
`help/page.tsx`, kiểm bằng `rg`). Thẻ ảnh cột phải: ảnh `/banners/vietnam-workshop.jpg` (`rounded-xl`, tỉ lệ cố định), tiêu đề
"Kênh Người Bán", một dòng mô tả, link `/register?role=seller`. Mọi năng lực ghi ở đây phải có thật trong sản phẩm (đối chiếu
`docs/contracts.md`, `web/CLAUDE.md`).

**Panel "Cửa hàng"** — 4 thẻ cửa hàng thật (ảnh bìa `coverUrl`, logo, tên, tagline; link `site.origin`) + link
`<Link href="/shops">Xem tất cả cửa hàng</Link>`. Thứ tự: cửa hàng ghim (`HOME_PINNED_SUBDOMAINS`) trước nếu có, rồi các cửa hàng mới
nhất. Thêm hàm thuần vào `directoryModel.ts` (ví dụ `pickHeaderShops(sites, n)`) và test nó trong `header.test.mjs`.

Dữ liệu: `(shop)/layout.tsx` truyền vào header một **slot server component** bọc `<Suspense fallback={...}>`, slot gọi
`loadSiteDirectory(1, undefined, await directoryContext())`. Header không được chặn render trang khi gateway chậm hoặc lỗi; lỗi thì
panel chỉ còn link "Xem tất cả cửa hàng". Ảnh trong panel `loading="lazy"`.

Hành vi panel: mở khi rê chuột hoặc bấm/Enter, đóng bằng Esc và khi rời; panel rộng hết khung (`PLATFORM_CONTAINER` bên trong),
nằm ngay dưới header. Trên `/` panel nền `bg-foreground text-background`; trang khác `bg-card text-foreground` + `border-b`.
Đóng panel khi đổi route.

## 3. Header trong suốt trên `/` (điểm nối 1 trong contract)

Khi `pathname === "/"`: `scrollY < 16` thì nền trong suốt, cuộn xuống thì `bg-foreground` + `border-background/15`. Khi panel mega menu
đang mở thì header luôn nền đặc. Lắng nghe `scroll` với `{ passive: true }`, chỉ setState khi trạng thái đổi. Chưa có JS (SSR) header
ở trạng thái trong suốt, hero của luồng B nằm dưới nên chữ vẫn đọc được. Trang khác giữ header sáng như cũ.

## 4. Mobile (< `md`)

Giữ `Sheet` hiện có. Trong drawer: nhóm "Tính năng" và "Cửa hàng" là `Accordion` (`components/ui/accordion`) mở ra danh sách mục như
desktop (cửa hàng hiện ảnh nhỏ + tên); Về NexusMart, Trợ giúp là link thường; nút "Mở cửa hàng" và "Đăng nhập" ở đáy drawer.
Vùng chạm ≥ 40 px.

## 5. Footer (`PlatformFooter.tsx`)

Footer nhiều cột kiểu Shopify, nền sáng (`bg-card` hoặc `bg-muted`, theo design-system): cột thương hiệu (logo, một câu giới thiệu,
email hỗ trợ dùng `PLATFORM_SUPPORT_EMAIL`/`PLATFORM_SUPPORT_MAILTO`) + 3 cột link (Tính năng, Cửa hàng, Hỗ trợ: Trợ giúp, Về
NexusMart, Đăng nhập, Mở cửa hàng) + dải dưới cùng (©, link). Chỉ link tới trang có thật. Giữ các chuỗi test đòi trong contract §2.

## 6. Test

`web/src/features/platform/header.test.mjs` (Node test như `platform.test.mjs`): `pickHeaderShops` (ghim lên đầu, bỏ trùng, cắt n,
danh sách rỗng); đọc nguồn header: có `NavigationMenu`, có `/shops`, không link `/#shop-directory`.

## Lệnh phải xanh

Trong `web/`: `npm run lint`, `npm run format:check`, `npm run test:unit`, `npm run check:data`,
`NEXT_DIST_DIR=.next-hpA npm run build` (hoàn nguyên `tsconfig.json`, `next-env.d.ts`, xoá `.next-hpA`). Dán dòng First Load JS của
`/`, `/about`, `/login`.

## Báo cáo

File sửa/tạo; cấu trúc mega menu thực tế (nhóm, mục, link đích); cách header lấy dữ liệu cửa hàng; kết quả từng lệnh; chỗ lệch brief.
