# Web Frontend (`web/`)

Next.js 15 (`^15.5.29`) App Router, React 19 (`^19.1.0`), TypeScript 5.8 (`^5.8.3`, `strict: true`, alias `@/*` → `src/*`), runtime Node 24. Mô hình **đa cửa hàng độc lập theo tên miền phụ & tên miền riêng** (đã **bỏ sàn chung**): gồm **4 route group** với **71 `page.tsx`**, **2 chuyển hướng `308` (`route.ts`)** và **289 BFF API route handler tường minh (`src/app/api/**`)**:

- **`(shop)` — Host gốc nền tảng (`<SITE_ROOT_DOMAIN>`, mặc định `nexusmart.localhost`, hoặc `localhost`):** **9 trang** chia 2 nhóm layout và **2 chuyển hướng `308`**:
  - `(shop)/layout.tsx` bọc mọi trang host gốc bằng `PlatformHeader` / `PlatformFooter` trên nền sáng (`PLATFORM_PUBLIC_VARS` trong `src/features/platform/platformStyles.ts`).
  - `(shop)/(public)`: `/`, `/about`, `/help`, `/privacy`, `/shops`, cùng 2 route chuyển hướng `308` cũ → mới sang website cửa hàng đã xuất bản (`/gian-hang/[slug]` → trang chủ website cửa hàng, `/san-pham/[slug]` → `/products/[slug]`).
  - Trang xác thực trong `PlatformAuthFrame` (thẻ trắng trên nền `muted`): `/login`, `/register`, `/forgot-password`, `/reset-password`.
  - Mọi Buyer API trả `404` trên host gốc.
- **`(site)/s/[host]` — Website cửa hàng độc lập (`<subdomain>.<SITE_ROOT_DOMAIN>` hoặc tên miền riêng đã xác minh):** **23 trang** (gồm trang bắt mọi đường dẫn `[...rest]`) khép kín toàn bộ hành trình mua sắm (`/`, `/products`, `/products/[slug]`, `/collections/[slug]`, `/pages/[slug]`, `/search`, `/flash-sale`, `/vouchers`, `/cart`, `/checkout`, `/checkout/pending/[id]`, `/checkout/mock-zalopay`, `/orders`, `/orders/[id]`, `/track-order`, `/account`, `/about`, `/policies`, `/login`, `/register`, `/forgot-password`, `/reset-password`). `src/middleware.ts` tự rewrite theo `Host` và chuyển hướng `308` URL cũ sang URL mới qua `src/lib/legacyPaths.ts`; truy cập trực tiếp `/s/*`, `/seller/*`, `/admin/*` trên host website cửa hàng trả `404`.
- **`(seller)` — Kênh Người Bán (chỉ trên host gốc):** **25 trang** (`/seller`, mở cửa hàng ngay khi chưa có cửa hàng, sản phẩm `/seller/products`, `/seller/products/new`, `/seller/products/[id]`, bộ sưu tập `/seller/products/collections`, `/new`, `/[id]`, đơn hàng `/seller/orders`, `/seller/orders/[id]`, trả hàng/hoàn tiền `/seller/returns`, khuyến mãi `/seller/promotions`, tài chính `/seller/finance`, khách hàng CRM `/seller/customers`, `/[buyerId]`, thiết kế website `/seller/site`, xem trước `/seller/site/preview`, tên miền `/seller/site/domains`, trang nội dung CMS `/seller/site/pages`, `/new`, `/[id]`, tin nhắn `/seller/chat`, trợ lý AI `/seller/assistant`, báo cáo AI `/seller/ai-reports`, hồ sơ cửa hàng `/seller/profile`, thông báo & đánh giá `/seller/engagement`).
- **`(admin)` — Trang quản trị (chỉ trên host gốc):** **14 trang** (`/admin`, `/admin/shops`, `/admin/moderation`, `/admin/policies`, `/admin/sites`, hàng đợi duyệt nội dung website `/admin/sites/reviews`, `/admin/sites/reviews/[id]`, quy tắc duyệt `/admin/sites/rules`, `/admin/flash-sale`, `/admin/reconciliation`, `/admin/disputes`, `/admin/support`, `/admin/settings`, `/admin/audit-log`) phân quyền theo 6 vai trò nội bộ (`src/lib/admin-rbac.ts`). Mã giảm giá của nền tảng và Xu ở Trang quản trị giữ chế độ chỉ-đọc.

## Giao diện và Style

- Nguồn tham chiếu: skill `design-system` (`.claude/skills/design-system/SKILL.md`), đặc tả `.agents/briefs/shadcn-redesign/design.md` và `docs/adr/0011-shadcn-ui-tailwind-v4.md`.
- **Một thư viện UI duy nhất**: **shadcn/ui** (`web/components.json`: style `new-york`, gói hợp nhất `radix-ui`, icon `lucide-react`) trong `src/components/ui/` (36 primitive) và bộ pattern ứng dụng trong `src/components/app/` (15 component + 3 helper).
- **Tailwind CSS v4 + preflight toàn cục**: CSS toàn cục duy nhất nằm ở `src/styles/ui.css`, bật `@import "tailwindcss/preflight.css" layer(base);`, nạp ở `src/app/layout.tsx`, đồng thời chứa rule nền `html`/`body`, nền site tối (`html:has([data-site-root][data-site-theme-mode="dark"])`), `:focus-visible` và CSS Reveal/PageTransition. Không còn CSS riêng cho trang chủ (`home-tokens.css`, `home-keyframes.css` và biến `--home-*` đã bỏ; `src/styles/ui-vars.test.mjs` chặn chúng quay lại).
- **Biến `--ui-*` và `@theme inline`**: toàn bộ màu, bo góc, bóng và font định nghĩa qua biến `--ui-*` trong `src/styles/ui.css` và ánh xạ sang tên Tailwind chuẩn (`bg-background`, `text-foreground`, `text-muted-foreground`, `bg-primary`, `text-brand`, `border-border`, 6 tông nhãn `bg-badge-*-bg` / `text-badge-*-ink`…) qua `@theme inline`. Không hard-code mã hex rời trong component, không dùng `var(--site-*)`/`var(--stage-*)` trong TSX.
- **Thang chữ, bo góc, khung trang (thống nhất 12/12/2026, `.agents/briefs/ui-unify/contract.md`)**:
  - Cỡ chữ chỉ dùng thang mặc định của Tailwind (`text-xs` … `text-5xl`; riêng hero trang chủ tới `text-8xl`, xem ngoại lệ bên dưới), không có bậc 13 px, không `text-[..]`, `leading-[..]`, `tracking-[..]`, `font-[..]`.
  - Bo góc theo vai trò: thẻ và hộp thoại `rounded-xl`; nút, ô nhập, chip `rounded-md`; nhãn trạng thái, avatar, nút chỉ có icon `rounded-full`. Không `rounded-none`, không `rounded-[..]`.
  - Khung nội dung: `mx-auto w-full max-w-7xl px-4 md:px-6 lg:px-8`, padding ngang nằm trong khung (section ngoài chỉ lo nền và padding dọc), để mép nội dung thẳng mép header ở mọi khổ. Form `max-w-3xl`, văn bản dài `max-w-prose`.
  - Trong `AppShell` (seller, admin) mọi trang bắt đầu cùng một mép trái; trang hẹp (form, chi tiết, cài đặt) giới hạn max-width trên một wrapper chứa cả `PageHeader` lẫn thân trang, không căn giữa.
- **Font chữ**:
  - Phần ứng dụng (`(shop)`, `(seller)`, `(admin)`): **Inter** (`--font-inter`, `subsets: ["latin", "vietnamese"]`, `preload: false` trong `src/lib/fonts.ts`). Mọi số liệu và tiền VND (`Money` / `formatVnd`) dùng `tabular-nums`.
  - Site gian hàng (`(site)`): hỗ trợ **8 mẫu Template JSON v2** (gồm **2 mẫu nền tối**: `sport-active`, `luxury-maison`) và **5 font thật** (`Work Sans`, `Be Vietnam Pro`, `Inter`, `IBM Plex Sans`, `Plus Jakarta Sans` qua `ALLOWED_SITE_FONTS` / `SITE_FONT_LABELS` trong `src/lib/site/types.ts` và `resolveSiteUiFontStack` / `buildSiteUiVars` trong `src/lib/site/theme.ts`). Mẫu chỉ được đổi **màu nhấn + font + sáng/tối**: nền, chữ, viền lấy từ bảng cố định `SITE_LIGHT_PALETTE` / `SITE_DARK_PALETTE`, màu nhấn được `ensureAccentContrast` chỉnh tới ≥ 4.5:1, chữ trên nút do `pickPrimaryForeground` chọn, bo góc cố định `SITE_UI_RADIUS = 0.75rem` (trường `radius` của template bị bỏ qua). `SiteThemeRoot` (`src/features/site/shell/SiteThemeRoot.tsx`) gắn `data-site-root` và `data-site-theme-mode="light"|"dark"` (làm neo cho `@custom-variant dark` và `html:has([data-site-root][data-site-theme-mode="dark"])`).
- **`UiScope` và portal Radix**: giữ `UiScope` (`src/components/ui/ui-scope.tsx`) làm host cung cấp portal container qua `usePortalContainer()` cho mọi `*Portal` của Radix (`Dialog`, `AlertDialog`, `Sheet`, `Popover`, `DropdownMenu`, `Select`, `Tooltip`) để overlay thừa kế đúng `--ui-*` và `[data-site-theme-mode="dark"]` trên site tối. Không còn CSS reset bám `data-ui`.
- **Bề mặt và bóng**:
  - Mọi khu (nền tảng, site, seller, admin) dùng chung 3 bậc bóng nhẹ: `shadow-card` cho thẻ, `shadow-button`, `shadow-overlay` cho menu, hộp thoại, sheet và toast (`SiteToasterInner` thích ứng `data-site-theme-mode` và `--ui-*`).
  - Không gradient, không `radial-gradient`/`mask-image` trang trí, kể cả trang chủ.
- **Ngoại lệ riêng trang chủ `/` (chủ dự án duyệt 16/12/2026, `.agents/briefs/ui-unify/contract.md` §5)**: chỉ `PlatformHome.tsx`, các file `Home*.tsx`, hằng `HOME_*` trong `platformStyles.ts` và header tối khi `pathname === "/"` được dùng h1 tới `lg:text-8xl font-light`, dải nền tối `bg-foreground text-background`, panel ảnh `rounded-2xl`, nút viên thuốc `rounded-full`, hero `-mt-16 min-h-svh` dưới header trong suốt (đặc khi cuộn ≥ 16 px hoặc mở mega menu), lớp phủ đặc `bg-foreground/70`–`/80` và video nền muted có nút tạm dừng + `motion-reduce:hidden`. Vẫn cấm gradient, hex, `--home-*`. Trang khác trên host gốc vẫn nền sáng; đợt thống nhất sau không làm phẳng lại `/`. Đợt `home-polish` (16/12, contract §5 phần bổ sung) thêm mega menu Radix `NavigationMenu` ở header mọi trang host gốc, CSS chuyển động dùng chung `.nm-marquee-*` và `data-reveal="draw|bars|slide-up"` trong `ui.css`; `/about`, `/shops`, `/help`, trang xác thực vẫn nền sáng.
- **Import từng file và ngân sách First Load JS ở site gian hàng**:
  - Trong `src/app/(site)/**` và `src/features/{site,search,commerce,account,chat,assistant}/**`, **import thẳng từng file** (ví dụ `@/components/app/Money`, `@/components/app/EmptyState`, `@/features/site/SitePdpView`), **không** import qua barrel `@/components/app` hoặc `@/features/site` để tránh kéo `AppShell` (`cmdk`, `DropdownMenu`, `Tooltip`, `Sidebar`) hoặc `SiteRenderer` vào mọi trang mua hàng.
  - Các overlay nặng trên site (`SiteMobileDrawer`, `SiteSearchModal`, `SiteToaster`, widget chat/trợ lý trong `SiteSupportDock`) nạp theo nhu cầu bằng `next/dynamic`; `Toaster` đặt ở layout từng khu vực (`(shop)/layout.tsx`, `(admin)/layout.tsx`, `SellerShell`, `SiteHostLayout`), không đặt ở `src/app/layout.tsx` gốc.
  - Ngân sách **First Load JS** của trang chủ website cửa hàng (`/s/[host]`) và PDP (`/s/[host]/products/[slug]`): **≤ 296 kB**.
- **Phụ thuộc UI runtime đã duyệt (ADR-0011, 10 gói)**: `tailwindcss`, `@tailwindcss/postcss`, `tw-animate-css`, `class-variance-authority`, `clsx`, `tailwind-merge`, `radix-ui`, `lucide-react`, `cmdk`, `sonner`. Không tự ý cài thêm `next-themes`, `recharts`, `@tanstack/react-table`, `react-hook-form`, `zod`, `react-day-picker`, `vaul`, `input-otp`.
- **Ngôn ngữ & a11y**: tiếng Việt chuẩn ngành TMĐT theo `.agents/briefs/thuat-ngu-chuan/glossary.md` (thuật ngữ §2, giọng văn §3); URL slug tiếng Anh, URL cũ `308` qua `web/src/lib/legacyPaths.ts`. Không để lộ thuật ngữ kỹ thuật nội bộ (JWT, HMAC, Saga, Redis Lua, sandbox, sổ cái ghi kép, optimistic locking) trên giao diện người mua. Mỗi trang đúng một `h1`, nút icon có `aria-label` tiếng Việt, vùng chạm mobile ≥ 40×40px, vòng focus rõ trên cả nền sáng và nền tối.

## Lệnh kiểm tra

### Cổng tĩnh, unit test & build (chạy trong `web/`)

```bash
cd web
npm run dev           # chạy local Next.js dev server
npm run lint          # eslint .
npm run format:check  # prettier --check "src/**/*.{ts,tsx,css}" (config: web/.prettierrc)
npm run test:unit     # node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test "src/**/*.test.mjs" "scripts/**/*.test.mjs"
npm run check:data    # node scripts/check-data.mjs (kiểm toàn vẹn bộ dữ liệu seed/media & hàm thuần)
npm run build         # next build (kiểm tra TypeScript + SSR/route)
```

### Kiểm tra luồng UI, trạng thái & đối chiếu ảnh (chạy từ gốc repo)

Khi nhiều tiến trình chạy song song, bọc lệnh trình duyệt bằng `lockf /tmp/nm-web-browser.lock` (macOS không có `flock`):

```bash
# Luồng chức năng theo khu vực (platform, admin, seller, site, templates — 8 mẫu × COD)
node tests/ui-flows/run.mjs --port <port> --area platform|admin|seller|site|templates

# Chụp trạng thái overlay mở (⌘K, Dialog, Sheet, Popover, Toast), vòng Tab focus và Reveal
node tests/ui-flows/states.mjs --port <port> --out <dir>

# Chụp ảnh 3 khổ (390/768/1440) + kiểm HTTP, console, hydration, tràn ngang, số h1
node .agents/tools/ui-shots.mjs --port <port> --login none|seller|admin|buyer \
  --routes-file tests/ui-flows/routes/<area>.txt --widths 390,768,1440 --out <dir>

# Chụp cuộn theo viewport cho từng vị trí (dùng đối chiếu pixel trang chủ /)
node .agents/tools/scroll-shots.mjs <out-dir> <port> [path=/] [widths=390,768,1440]

# So pixel hai thư mục ảnh cùng tên (YAVG=0, YMAX=0 là giống hệt)
.agents/tools/ui-diff.sh <base-dir> <cand-dir> [out-dir]

# Dựng bản production snapshot tạm để đo First Load JS và kiểm nghiệm
.agents/tools/snap-build.sh <port> [path...]
```

Lưu ý:

- Build với `NEXT_DIST_DIR` (ví dụ `NEXT_DIST_DIR=.next-dev npm run build`) có thể tự chèn dòng vào `web/tsconfig.json`; bắt buộc hoàn nguyên `web/tsconfig.json` trước khi commit.
- Kiểm thử E2E qua BFF trong mạng compose chạy từ gốc repo bằng `make e2e-web` (`tests/e2e-web/*.test.mjs`); nạp dữ liệu demo bằng `make seed` (`tools/seed/seed.mjs`).
- `web/next.config.ts` đặt `output: "standalone"`, `distDir: process.env.NEXT_DIST_DIR || ".next"`, `images.unoptimized: true`, `reactStrictMode: true` và cấu hình security headers/CSP.
- `web/postcss.config.mjs` chỉ khai `"@tailwindcss/postcss": { optimize: false }`. Lý do ban đầu là gradient của trang chủ cũ (Lightning CSS ép alpha sang hex 8-bit làm lệch màu); gradient đó đã bỏ ở đợt `ui-unify`, nên muốn bật lại optimize thì đo lại kích thước CSS và so ảnh trước. Tailwind v4 vẫn tự phát tiền tố `-webkit-` và Next.js vẫn minify CSS ở production.
- `postinstall` chạy `scripts/patch-next-middleware-body.mjs` để thêm `await` cho `requestData.body.finalize();` trong `next/dist/server/next-server.js` (vá tạm lỗi Next 15.5 làm mất/xáo byte đầu của request body lớn khi middleware chạy Node runtime); bỏ script, hook `postinstall` và dòng `COPY` tương ứng trong `web/Dockerfile` khi nâng lên Next ≥ 16.

## Hiện trạng dữ liệu và Hạ tầng

- **Nối backend thật 100% qua BFF tường minh (đã bỏ `/api/gw/*` catch-all và bỏ dữ liệu mẫu thương mại):**
  - Trình duyệt chỉ gọi các route tường minh trong `src/app/api/**` (290 route); Next server gọi Gateway qua mạng Docker nội bộ `bff` (`172.31.250.0/28`, `GATEWAY_URL=http://gateway-bff:8080`, 0 header CORS trên gateway).
  - **Cô lập tenant theo `Host`:** BFF luôn suy ra `shop_id` từ header `Host` (theo `src/lib/site/host.ts` & `src/lib/server/siteLookup.ts`, chỉ chấp nhận site `PUBLISHED` của shop `ACTIVE`) và ép `sales_channel = "STOREFRONT"` + `storefront_shop_id` trên mọi thao tác mua sắm (`src/lib/server/storefront.ts`); không bao giờ gửi `MARKETPLACE` từ web.
  - **Phiên & bảo mật:** Cookie `HttpOnly`, `SameSite=Lax`, **host-only** (`__Host-nm_at`/`nm_at`, `__Host-nm_rt`/`nm_rt` trong `src/lib/server/config.ts`, `tokens.ts`, `session.ts`), xoay refresh token chống thu hồi nhầm token family; kiểm CSRF `Origin`/same-origin (`src/lib/server/http.ts`); `src/middleware.ts` và Server Component kiểm phiên + RBAC qua backend `/api/v1/users/me`.
  - **Dữ liệu thật đầy đủ:** danh sách cửa hàng & 8 mẫu Template JSON v2, sản phẩm/SKU/tồn kho/đánh giá/tóm tắt đánh giá AI, tìm kiếm cô lập theo cửa hàng (`services/search`), Flash Sale, mã giảm giá `SHOP`, chương trình giảm giá cửa hàng, giỏ hàng báo SKU không khả dụng, tính phí vận chuyển 2 cấp (34 tỉnh / 3.321 phường), checkout COD / VietQR / ZaloPay (`mock-zalopay` chỉ bật ở chế độ mock) + SSE chờ thanh toán `/checkout/pending/[id]`, đơn hàng/đổi địa chỉ/trả hàng-hoàn tiền 10 bước/giao lại/tra cứu đơn hàng, OTP SĐT, đổi email OTP & quản lý phiên đăng nhập (`UC-B19`), cài đặt thông báo, quên/đặt lại mật khẩu, tin nhắn 1-1 WebSocket, trợ lý AI SSE, cùng đầy đủ màn Kênh Người Bán (nhập CSV, tạo vận đơn hàng loạt, nhãn PDF A6, báo cáo, tài khoản ngân hàng, Thiết kế website, tên miền riêng, bộ sưu tập, CMS, CRM khách hàng) và Trang quản trị (6 vai trò, phê duyệt 2 người, hàng đợi phiếu hỗ trợ CSKH `/admin/support`, đối soát VietQR/COD CSV, từ khóa cấm, cài đặt phương thức thanh toán & đơn vị vận chuyển).
  - **Dữ liệu tĩnh & `localStorage`:** `src/data/*` phục vụ bộ `tools/seed/seed.mjs` và phần biên tập phụ; `localStorage` tuyệt đối không lưu token, giỏ hàng hay đơn hàng — chỉ lưu 4 tùy chọn tiện ích người xem trong `src/context/StoreContext.tsx` (`nexusmart_viewer_prefs_v1`), trạng thái thu gọn thanh bên của `AppShell` / `Sidebar` (`nm.seller.sidebarCollapsed` trong `src/features/seller/shell/sellerNav.ts`, `nm.admin.sidebar.v1` trong `src/features/admin/shell/nav.ts`) và trạng thái thu gọn thẻ hướng dẫn thiết lập (`src/components/app/SetupGuide.tsx`).
- **Hạ tầng:** `web/Dockerfile` build đa giai đoạn (context gốc repo, Node 24 standalone, non-root `USER nextjs:10001`), service `web` trong `docker-compose.yml` (cổng host `WEB_PORT`, mặc định `3300`), job `web` trong `.github/workflows/ci.yml` (`workflow_dispatch`).

## Bố cục `src/`

- `src/app/` — `layout.tsx` (nạp `fontVariableClassNames` từ `src/lib/fonts.ts`, `src/styles/ui.css`, `SessionProvider`, `StoreProvider`, `RevealObserver`), `not-found.tsx`, `robots.ts`, `sitemap.ts`, `api/` (290 BFF route handler tường minh) và 4 route group `(shop)` (gồm `(public)` và 4 trang auth đứng riêng), `(site)/s/[host]`, `(seller)`, `(admin)`.
- `src/middleware.ts` — phân loại host, chuyển khách vào bằng `http://` sang `https://` (`308`, chỉ lượt vào qua Cloudflare), chặn đường dẫn trái host/trực tiếp `/s/*`, redirect `308` về custom `primary_host` và redirect `308` URL cũ sang URL mới (`src/lib/legacyPaths.ts`), rewrite sang `/s/[host]`, chủ động xoay refresh token và bảo vệ tuyến yêu cầu đăng nhập.
- `src/components/` —
  - `ui/` — 36 primitive shadcn/ui (`accordion`, `alert`, `alert-dialog`, `avatar`, `badge`, `breadcrumb`, `button`, `card`, `checkbox`, `collapsible`, `command`, `dialog`, `dropdown-menu`, `field`, `input`, `label`, `navigation-menu`, `pagination`, `popover`, `progress`, `radio-group`, `scroll-area`, `select`, `separator`, `sheet`, `sidebar`, `skeleton`, `sonner`, `switch`, `table`, `tabs`, `textarea`, `toggle`, `toggle-group`, `tooltip`, `ui-scope`);
  - `app/` — 15 pattern dùng chung (`AppShell`, `AuthSplit`, `DetailLayout`, `EmptyState`, `ErrorState`, `IndexTable`, `KpiChartCard`, `MetricStrip`, `Money`, `PageHeader`, `SaveBar`, `SetupGuide`, `StatusBadge`, `Timeline`, `charts`) và 3 helper (`navMatch.ts`, `setupProgress.ts`, `statusTone.ts`), kèm barrel `index.ts`;
  - tệp dùng chung gốc: `Icons.tsx` (`NexusMark` và icon dùng ở trang chủ), `PageTransition.tsx`, `Reveal.tsx` (+ `revealUtils.ts`), `SessionProvider.tsx`.
- `src/features/` — 11 module theo nghiệp vụ: `account/`, `admin/`, `assistant/`, `chat/`, `checkout/`, `commerce/`, `platform/`, `product/`, `search/`, `seller/`, `site/`.
- `src/context/` — `StoreContext.tsx` (giỏ hàng thật từ `/api/cart` + 4 tùy chọn tiện ích người xem).
- `src/lib/` — `utils.ts` (`cn`), `fonts.ts` (Inter + 4 font site bổ sung qua `next/font/google`), `server/` (`address.ts`, `config.ts`, `domains.ts`, `error-map.ts`, `errors.ts`, `gateway.ts`, `http.ts`, `proxy-security.ts`, `session.ts`, `sharedReadCache.ts` (lượt đọc công khai có `revalidate` dưới 3600 dùng chung giữa các khách tối đa 5 giây; site theo host không qua đây), `siteLookup.ts`, `sites.ts`, `storefront.ts`, `tokens.ts`, `trace.ts`), `site/` (`cache.ts`, `domains.ts`, `host.ts`, `seo.ts`, `theme.ts`, `types.ts`), và các module dùng chung (`a8-types.ts`, `admin-rbac.ts`, `api.ts`, `catalog.ts`, `catalog-map.ts`, `format.ts`, `gateway-types.ts`, `legacyPaths.ts`, `payment-url.ts`, `provinces.ts`, `redirect.ts`, `salesChannel.ts`, `search.ts`).
- `src/data/` — dữ liệu seed dùng chung cho `tools/seed/seed.mjs` và phần biên tập nền tảng (`flash-sale.ts`, `media.ts`, `orders.ts`, `products.ts`, `shops.ts`, `vouchers.ts`).
- `src/styles/` — chỉ còn `ui.css` và `ui-vars.test.mjs`.

## Tài liệu thiết kế và QA

- Skill thiết kế hiện hành: `.claude/skills/design-system/SKILL.md` (symlink `.agents/skills/design-system/SKILL.md`).
- Báo cáo thiết kế, ma trận tuyến & tích hợp: `web/DESIGN_REPORT.md`, `web/FEATURE_MATRIX.md`, `docs/WEB_INTEGRATION_REPORT.md`, `docs/adr/0011-shadcn-ui-tailwind-v4.md`.
- Khi dựng mới hoặc sửa giao diện, đối chiếu skill `design-system`, chạy `tests/ui-flows/run.mjs` / `tests/ui-flows/states.mjs` và kiểm tra trực quan ở 3 khổ `390px`, `768px`, `1440px`.
