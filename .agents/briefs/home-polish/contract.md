# Đợt `home-polish` — hợp đồng chung cho 3 luồng chạy song song

Nhánh `feat/home-polish` (tách từ `main` 2256d4f1). Chủ dự án duyệt 16/12/2026: chỉ cải thiện **UI/UX và hiệu ứng** của trang chủ `/`
và các trang liên quan trên host gốc, học **cách trình bày** của shopify.com/vn/free-trial và shopify.com/vn/enterprise. Không thêm
backend, không form liên hệ. `/about`, `/shops`, `/help`, trang xác thực **giữ nền sáng**.

Ba luồng: **A** = header + mega menu + footer, **B** = trang chủ `/`, **C** = `/about`, `/shops`, `/help`, trang xác thực.

## 1. Luật chung (mọi luồng)

- Đọc `web/CLAUDE.md`, `.claude/rules/frontend.md`, skill `design-system`, `frontend-design`. Ngoại lệ trang chủ (contract ui-unify §5) chỉ
  áp cho file của luồng B và header khi `pathname === "/"`.
- Không thêm gói npm. Chỉ dùng 10 gói đã duyệt (`radix-ui` có sẵn `NavigationMenu`, `Accordion`…). Hiệu ứng bằng CSS, `data-reveal`
  sẵn có (`RevealObserver` ở `src/components/Reveal.tsx`, công thức trong `src/styles/ui.css`: `lines`, `clip`, `rows`, `scale`,
  `count` + `data-count-to`, `data-rise` với `--i`), Tailwind transition, `tw-animate-css`, `IntersectionObserver` khi thật cần.
- Cấm: gradient, `radial-gradient`, `mask-image` trang trí, hex trong TSX, biến `:root` ngoài `--ui-*`, `text-[..]`, `leading-[..]`,
  `tracking-[..]`, `font-[..]`, `rounded-[..]`, `rounded-none`.
- **Chỉ dùng dữ liệu thật.** Không bịa lời chứng thực, logo thương hiệu, số liệu tăng trưởng, giải thưởng. Không lấy ảnh, logo hay câu chữ
  của Shopify. Mảnh UI minh hoạ (đơn hàng mẫu, biểu đồ mẫu trong khung giao diện) được phép vì là hình minh hoạ sản phẩm.
- Chữ tiếng Việt theo `.agents/briefs/thuat-ngu-chuan/glossary.md`; không thuật ngữ kỹ thuật nội bộ; không hứa "miễn phí".
- **Giảm chuyển động**: mọi animation tắt dưới `prefers-reduced-motion: reduce` và trang vẫn đủ nội dung ở trạng thái cuối khi chưa
  có JS (SSR). Nội dung nhân đôi để chạy vòng (marquee) phải `aria-hidden="true"` **và** `inert`, ẩn hẳn khi giảm chuyển động.
- A11y: đúng một `h1` mỗi trang, vòng focus rõ trên nền sáng lẫn tối, vùng chạm ≥ 40×40 px, nút chỉ có icon có `aria-label` tiếng
  Việt, menu dùng được bằng bàn phím (Tab, Enter, Esc, mũi tên), không bẫy focus.
- Không tràn ngang ở 390 px. Ảnh `next/image` có `sizes` đúng; ảnh dưới màn hình đầu `loading="lazy"`.
- Không chạy dev server, docker, `make`, không commit. Build bằng `NEXT_DIST_DIR` riêng của luồng, xong hoàn nguyên
  `web/tsconfig.json` và `web/next-env.d.ts` rồi xoá thư mục build đó.
- `npm run lint` và `format:check` quét cả repo: chỉ sửa lỗi trong file của luồng mình; lỗi ở file luồng khác thì ghi vào báo cáo.

## 2. Quyền sở hữu file (không sửa file của luồng khác)

| Luồng | Được sửa / tạo |
|---|---|
| A | `web/src/features/platform/PlatformHeader.tsx`, `PlatformFooter.tsx`, `directoryModel.ts` (chỉ thêm hàm), file mới `web/src/features/platform/Header*.tsx` / `headerNav.ts`, `web/src/components/ui/navigation-menu.tsx` (mới, kiểu shadcn new-york, nối `UiScope` nếu có portal), `web/src/app/(shop)/layout.tsx`, test mới `web/src/features/platform/header.test.mjs` |
| B | `web/src/features/platform/PlatformHome.tsx`, mọi `Home*.tsx` (cũ và mới), `platformStyles.ts` (cả file), `SubdomainPreview.tsx`, `VietQrSvg.tsx`, `StorefrontStageMini.tsx`, `web/src/styles/ui.css`, `web/src/app/(shop)/(public)/page.tsx`, `web/src/features/platform/platform.test.mjs`, `tests/e2e-web/01_root_platform.test.mjs` |
| C | `web/src/app/(shop)/(public)/about/page.tsx`, `shops/page.tsx`, `help/page.tsx`, `help/layout.tsx`, `web/src/app/(shop)/{login,register,forgot-password,reset-password}/page.tsx`, `web/src/features/platform/auth/PlatformAuthFrame.tsx`, `SiteDirectoryShared.tsx`, file mới `web/src/features/platform/Public*.tsx`, test mới `web/src/features/platform/pages.test.mjs` |

Không ai sửa: `web/src/features/account/AuthForms.tsx`, `src/components/ui/*` có sẵn, `Reveal.tsx`, `directory.server.ts`, mọi thứ
ngoài `web/` (trừ file test e2e của B ở trên). Cần thứ thuộc luồng khác thì ghi vào báo cáo, không tự sửa.

`platform.test.mjs` đọc mã nguồn và đòi giữ các chuỗi sau. A và C **không sửa** file test này nên phải giữ nguyên:
- `PlatformHeader.tsx` chứa đúng `{ label: "Cửa hàng", href: "/shops", matchPath: "/shops" }` và `<Link href="/shops">`, không chứa
  `/#shop-directory`.
- `PlatformFooter.tsx` chứa `href="/shops"`, `PLATFORM_SUPPORT_EMAIL`, `PLATFORM_SUPPORT_MAILTO`, không chứa `/#shop-directory`,
  `hotro@nexusmart.vn`.
- `about/page.tsx` chứa `redirect("/shops")`, `href="/shops"`, không chứa `/#shop-directory`.
- `PlatformAuthFrame.tsx` chứa `buyerHref="/"`, `href="/shops"`, không chứa `/#shop-directory`.
- `login/page.tsx` chứa `buyerHref="/"`, `resolvePostLoginPath`, `redirect(`, không chứa `"/shops"`.
- `help/page.tsx` dùng `PLATFORM_SUPPORT_EMAIL` và `PLATFORM_SUPPORT_MAILTO`.

## 3. Điểm nối giữa các luồng (chốt trước, không chờ nhau)

1. **Header trong suốt trên hero `/`** (A + B). Header vẫn `sticky top-0 z-40 h-16`. Khi `pathname === "/"` và `window.scrollY < 16`:
   nền trong suốt, viền trong suốt, chữ `text-background`. Cuộn quá 16 px: `bg-foreground` + `border-background/15` (như hiện nay),
   chuyển màu bằng `transition-colors`. Trang khác giữ header sáng như cũ. B kéo hero lên dưới header bằng `-mt-16` và đổi
   `min-h-[calc(100svh-4rem)]` thành `min-h-svh`, cộng `pt-16` vào phần đệm trên để chữ không nằm dưới header.
2. **Anchor trên `/`** (B tạo, A link tới): `#tinh-nang` (khối tính năng), `#kenh-nguoi-ban` (lưới Kênh Người Bán),
   `#shop-directory` (giữ nguyên), `#cau-hoi` (FAQ). Mỗi section có anchor đặt `scroll-mt-16` để không bị header che.
3. **Keyframes dùng chung trong `ui.css`** (B thêm; C và B dùng; tên cố định):
   - `.nm-marquee-x`: `animation: nm-marquee-x 40s linear infinite` (dịch `translateX(-50%)`), `.nm-marquee-y`:
     `nm-marquee-y 60s linear infinite` (`translateY(-50%)`), `.nm-marquee-reverse` đảo chiều.
   - Cha có `.nm-marquee-pause` thì `:hover` và `:focus-within` dừng (`animation-play-state: paused`).
   - Chỉ chạy trong `@media screen and (prefers-reduced-motion: no-preference)`; ngoài ra không có animation.
   C dùng sẵn các tên này; đến lúc B xong thì tự chạy, không cần chờ.
4. **Link "Mở cửa hàng" kèm tên**: `/register?role=seller&name=<tên>`; trang đăng ký đã đọc `name` vào `suggestedShopName`.
