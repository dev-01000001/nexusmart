# Hợp đồng thống nhất giao diện (đợt `ui-unify`, 12/12/2026)

Chủ dự án chốt 12/12 01:40: toàn bộ web theo **một ngôn ngữ hình ảnh**, gồm cả trang công khai, đăng nhập, Kênh Người Bán, Trang quản trị và
website cửa hàng. Nền tảng dùng kiểu **sáng** như Kênh Người Bán.

**Thứ tự ưu tiên:** file này thắng mọi chỗ trái với nó trong `web/CLAUDE.md`, `.claude/rules/frontend.md`,
`.claude/skills/design-system/SKILL.md` và `.agents/briefs/shadcn-redesign/design.md`. Những tài liệu đó nói về nền tối ở trang chủ, bộ
`--home-*`, site phẳng không bóng và bo 0 px; tất cả đã hết hiệu lực. Trang chủ nền tảng `/` có ngoại lệ riêng ở §5 (16/12/2026).

Thư viện giữ nguyên: shadcn/ui (`web/src/components/ui/`), pattern `web/src/components/app/`, Tailwind v4, `lucide-react`. Không thêm gói.

## 1. Bảng ánh xạ bắt buộc

Mỗi giá trị cũ chỉ có **một** class mới. Không tự chọn khác.

### Cỡ chữ (bỏ hẳn bậc 13 px)

| Cũ | Mới |
|---|---|
| ≤ 12.5 px (`text-[10px]`, `[11px]`, `[11.5px]`, `[12px]`, `[12.5px]`), `var(--home-fs-caption)` | `text-xs` (12/16) |
| 13–14.5 px (`text-[13px]`, `[13.5px]`, `[14px]`), `var(--home-fs-small)` | `text-sm` (14/20) |
| 15–16.5 px, `var(--home-fs-body)` | `text-base` (16/24) |
| 17–18.5 px, `var(--home-fs-lead)` | `text-lg` (18/28) |
| 19–21 px, `var(--home-fs-h3)` | `text-xl` (20/28) |
| 22–26 px | `text-2xl` (24/32) |
| 27–32 px | `text-3xl` (30/36) |
| 33–40 px | `text-4xl` (36/40) |
| > 40 px và mọi `clamp(...)` | responsive: `text-3xl md:text-4xl lg:text-5xl` (chỉ cho tiêu đề hero) |

- Vai trò: tiêu đề trang `text-xl font-semibold` (seller/admin) hoặc `text-2xl md:text-3xl font-semibold` (trang công khai, site);
  tiêu đề thẻ `text-sm font-semibold`; chữ thân `text-sm`; chữ phụ/meta/đầu cột bảng `text-xs text-muted-foreground` hoặc
  `text-sm text-muted-foreground`; nhãn trạng thái `text-xs font-medium`; số KPI `text-2xl font-semibold tabular-nums`.
- Độ đậm chỉ dùng `font-normal`, `font-medium`, `font-semibold`, `font-bold`. Bỏ `font-[650]`, `font-light`, `font-extralight`.
- `leading-[..]` → bỏ (để line-height mặc định của `text-*`) hoặc `leading-tight` / `leading-snug` / `leading-relaxed`.
- `tracking-[..]` → bỏ, hoặc `tracking-tight` (tiêu đề ≥ `text-2xl`), `tracking-wide` (chữ hoa nhỏ).

### Bo góc (theo vai trò)

| Vai trò | Class |
|---|---|
| Thẻ, panel, hộp thoại, sheet, khung ảnh lớn | `rounded-xl` (12 px) |
| Nút, ô nhập, select, tab, chip lọc, ô chọn biến thể, ảnh nhỏ trong thẻ | `rounded-md` (8 px; mặc định của primitive, đừng ghi đè) |
| Nhãn trạng thái, badge đếm, avatar, nút chỉ có icon tròn, chấm màu | `rounded-full` |

Cấm `rounded-none`, `rounded-[..]` (trừ `rounded-[inherit]`), cấm nút bo tròn hẳn kiểu viên thuốc (`rounded-full` trên nút có chữ).

### Khung trang (`max-w`)

| Vai trò | Class |
|---|---|
| Khung trang (header, footer, nội dung) ở trang công khai và site cửa hàng | `mx-auto w-full max-w-7xl px-4 md:px-6 lg:px-8` |
| Trang 2 cột (PDP, giỏ, checkout, chi tiết đơn, tài khoản) | cùng `max-w-7xl` như trên, **không** thu hẹp riêng |
| Form một cột, cài đặt, thẻ đăng nhập | `max-w-3xl` (thẻ đăng nhập chia đôi: `max-w-5xl`) |
| Đoạn văn dài (chính sách, giới thiệu) | `max-w-prose` |
| Seller/admin | giữ `AppShell`, `DetailLayout` (tối đa 1000 px → `max-w-5xl`), A5 cài đặt `max-w-3xl` |

`w-[..]`, `h-[..]`, `max-w-[..]`, `gap-[..]`, `p-[..]`: đổi về thang Tailwind (`w-60`, `h-10`, `gap-4`…). Chỉ giữ giá trị tuỳ ý cho
`grid-cols-[..]`, `aspect-[..]` và kích thước ảnh/biểu đồ thật sự cố định; liệt kê từng chỗ giữ lại trong báo cáo.

### Màu và bóng

- Chỉ class token: `bg-background`, `bg-card`, `bg-muted`, `bg-secondary`, `bg-primary`, `text-foreground`, `text-muted-foreground`,
  `text-brand`, `border-border`, `bg-badge-*-bg`/`text-badge-*-ink`, `bg-topbar`… Cấm hex trong TSX, cấm `var(--home-*)`, `var(--site-*)`,
  `var(--stage-*)` trong TSX, cấm `bg-[..]`/`text-[..]`/`border-[..]` chứa màu.
- Bóng chỉ `shadow-card` (thẻ), `shadow-overlay` (menu, hộp thoại, sheet, toast), không bóng tuỳ ý, không gradient, không `radial-gradient`,
  không `mask-image`, không hiệu ứng phát sáng. Site cửa hàng dùng `shadow-card` như phần ứng dụng.

### Nút và icon

- Chỉ `<Button>` với variant `default` (chính), `outline`, `secondary`, `ghost`, `link`, `destructive`; size `default`, `sm`, `lg`, `icon*`.
  Không tự đặt chiều cao, bo góc, màu cho nút.
- Icon `lucide-react`: 16 px trong nút/nav (`size-4`), 20 px ở đầu trang (`size-5`).

## 2. Bảng màu

- **Phần ứng dụng** (seller, admin): giữ nguyên `--ui-*` mặc định trong `web/src/styles/ui.css` (nền `#EFF3F5`, thẻ trắng, primary `#1F3038`,
  brand `#0D7480`).
- **Trang công khai và đăng nhập trên host gốc** (`/`, `/about`, `/help`, `/shops`, `/login`, `/register`, `/forgot-password`,
  `/reset-password`): cùng bảng màu ứng dụng nhưng nền trang trắng (`--ui-background: #FFFFFF` đặt ở layout), dải nhấn dùng `bg-muted`.
  Font Inter. Không còn `--home-*`. Riêng trang chủ `/` được dùng dải nền tối theo §5.
- **Site cửa hàng**: `buildSiteUiVars` chỉ lấy từ mẫu 3 thứ: **màu nhấn** (`accent_color`), **font** (5 font thật) và **chế độ sáng/tối**.
  - Sáng: nền `#FFFFFF`, thẻ `#FFFFFF`, muted/secondary `#EFF3F5`, accent hover `#E4EAEE`, viền `#DDE4E8`, chữ `#1F3038`, chữ phụ `#52626A`,
    viền ô nhập `#7D8E97`.
  - Tối (giữ cho 2 mẫu `sport-active`, `luxury-maison` vì báo cáo đồ án mô tả 2 mẫu nền tối): nền `#12161B`, thẻ `#1A2026`, muted/secondary
    `#222A31`, accent hover `#2A333B`, viền `#2A333B`, chữ `#E6ECEF`, chữ phụ `#9FB0B8`, viền ô nhập `#5E6E77`.
  - `primary` = `brand` = `ring` = màu nhấn, tự làm đậm (sáng) hoặc làm sáng (tối) tới khi tương phản ≥ 4.5:1 với nền; `primary-foreground`
    là trắng hoặc `#1F3038`, chọn bên đạt tương phản cao hơn.
  - `--ui-radius` cố định `0.75rem` cho mọi mẫu (bỏ `none/sm/md/lg`); `--ui-shadow-card` như phần ứng dụng.
  - `bg_color`, `surface_color`, `text_color`, `radius` trong Template JSON vẫn lưu nhưng không còn ảnh hưởng hiển thị.
- Bố cục từng mẫu (hero tạp chí, bảng SKU, lưới dày…) được giữ; chỉ component và token thống nhất.

## 3. Thành phần dùng chung trên site

- Header, footer, thẻ sản phẩm, nút, chip, ô nhập, toast, ngăn kéo giỏ, dải tin cậy, nút Hỗ trợ dùng cùng component và token trên cả 8 mẫu.
- Nút Hỗ trợ nổi: dùng `<Button>` theo màu `primary` của site, không che nội dung (chừa đệm đáy trang, nâng lên trên thanh mua hàng dính
  đáy ở 390 px).
- Logo shop: hiển thị trong khung `rounded-md` kích thước cố định, `object-cover`.

## 4. Quy tắc làm việc chung cho mọi swarm

- Chỉ sửa thư mục được giao trong brief. `web/src/components/ui/**` **chỉ đọc** trong đợt này. Cần đổi file ngoài phạm vi thì ghi vào báo cáo.
- Không đổi route, API, BFF, logic nghiệp vụ, dữ liệu; không đổi chữ trên giao diện trừ khi brief yêu cầu. Giữ a11y: 1 `h1`/trang,
  `aria-label` tiếng Việt cho nút icon, vùng chạm mobile ≥ 40×40, vòng focus rõ.
- Liệt kê mọi chuỗi hiển thị đã đổi; với mỗi chuỗi chạy `rg "<chuỗi>" tests/e2e-web tests/ui-flows web/src` và ghi file test cần sửa
  (không tự sửa `tests/e2e-web`, `tests/ui-flows`).
- Build `next` chạy tuần tự qua khoá (Mac là máy prod, ít RAM dư):
  `cd web && NEXT_DIST_DIR=.next-<swarm> lockf /tmp/nm-next-build.lock npm run build`, rồi `git checkout web/tsconfig.json`.
- Không commit, không chạy `make up|seed|e2e|e2e-web`, không đụng Docker.
- Kiểm tra trước khi báo xong (trong `web/`): `npm run lint`, `npm run format:check`, `npm run test:unit`, `npm run check:data`, build như trên.
- Đếm còn lại trong thư mục mình (dán kết quả vào báo cáo):
  - `rg -o 'text-\[[^\]]+\]' <dirs> | wc -l` → 0
  - `rg -o 'rounded-\[(?!inherit)[^\]]+\]|rounded-none' --pcre2 <dirs> | wc -l` → 0
  - `rg -o '(leading|tracking|font)-\[[^\]]+\]' <dirs> | wc -l` → 0
  - `rg -o '#[0-9a-fA-F]{3,8}\b' -g '*.tsx' <dirs> | wc -l` → 0
  - `rg -o 'var\(--(home|site|stage)-' -g '*.tsx' <dirs> | wc -l` → 0
  - `rg -o '\b(max-w|w|h|gap|p[xytrbl]?|m[xytrbl]?)-\[[^\]]+\]' <dirs> | wc -l` → giảm, liệt kê chỗ giữ lại.
- Báo cáo cuối: file đã sửa, kết quả lệnh kiểm tra, các con số đếm trước/sau, chuỗi đã đổi và test cần sửa, việc chưa xong.

## 5. Ngoại lệ riêng trang chủ nền tảng `/` (chủ dự án duyệt 16/12/2026)

Chủ dự án thấy trang chủ phẳng "chán" so với shopify.com và chọn hướng A: video và ảnh thật dẫn trang, ghim website Kho Basic Sài Gòn
(brief `.agents/briefs/home-redesign/brief-v2-A.md`, `brief-v2-A-luot2.md`).

**Phạm vi:** chỉ trang `/` trên host gốc: `web/src/features/platform/PlatformHome.tsx`, các file `Home*.tsx`, hằng `HOME_*` trong
`platformStyles.ts`, và biến thể tối của `PlatformHeader` khi `pathname === "/"`. Mọi trang khác (`/about`, `/help`, `/shops`, trang đăng
nhập, seller, admin, site cửa hàng) vẫn theo §1–§4.

**Được phép trong phạm vi trên:**

- Chữ: h1 hero `text-5xl sm:text-6xl lg:text-8xl font-light` (`HOME_HERO_H1`); tiêu đề section tới `lg:text-5xl` (`HOME_SECTION_H2`);
  `font-light` cho tiêu đề lớn trên nền tối.
- Dải nền tối `bg-foreground text-background` (header, hero, dải cửa hàng). Chữ và viền phụ trên nền tối dùng độ mờ của token
  (`text-background/60`–`/90`, `border-background/15`–`/60`, `bg-background/5`–`/10`).
- Panel ảnh `rounded-2xl`; nút có chữ dạng viên thuốc `rounded-full` (`HOME_PILL_*`).
- Video nền: một `<video>` muted, autoplay, loop (`jacquard-loom-loop.webm`) sau lớp phủ đặc, có nút tạm dừng/phát với `aria-label` tiếng
  Việt (WCAG 2.2.2), ẩn bằng `motion-reduce:hidden` để lộ ảnh poster khi người xem giảm chuyển động.
- Lớp phủ đặc trên ảnh/video `bg-foreground/70`–`/80`, đủ để chữ trắng đạt ≥ 4.5:1.
- Hero `-mt-16 min-h-svh` nằm dưới header; header trên `/` trong suốt khi `scrollY < 16`, cuộn xuống (hoặc khi mega menu mở) thì
  `bg-foreground`. `aspect-[4/5]`, `aspect-[4/3]` cho khung ảnh (§1 đã cho phép `aspect-[..]`).
- Độ phân giải ảnh: video 854×480 chỉ dùng toàn khổ dưới lớp phủ; banner 1365×768 chỉ trong khung `max-w-7xl`; ảnh người mẫu 896×1200 tối
  đa nửa khung. Ảnh trong `web/public` qua `next/image` có `sizes`; ảnh bìa cửa hàng từ backend giữ `<img>`.
- Cửa hàng ghim tìm theo `HOME_PINNED_SUBDOMAINS` trong `directoryModel.ts` (gồm cả tên subdomain cũ cho tới khi prod seed lại); không tìm
  thấy thì ẩn cả dải. Cửa hàng ghim và `hanoi-knit`/`ha-noi` (ảnh bìa trùng poster video) bị loại khỏi các dải cửa hàng của trang chủ.

**Vẫn cấm ở trang chủ:** gradient, `radial-gradient`, `mask-image`, hex trong TSX, biến `--home-*` và CSS riêng cho trang chủ,
`text-[..]`, `leading-[..]`, `tracking-[..]`, `rounded-[..]`, `rounded-none`, bóng ngoài `shadow-card`/`shadow-button`/`shadow-overlay`, số liệu,
đánh giá hay lời chứng thực bịa.

Các đợt thống nhất giao diện sau không được làm phẳng lại `/` theo §1–§4; muốn đổi trang chủ thì hỏi chủ dự án.

**Bổ sung đợt `home-polish` (chủ dự án duyệt 16/12/2026, `.agents/briefs/home-polish/`):** học cách trình bày của shopify.com (free-trial,
enterprise), chỉ UI, không backend.

- Trang chủ được thêm: dải tên cửa hàng chạy vô tận (bản nhân đôi `aria-hidden` + `inert`), dải số liệu thật đếm lên (`directory.total`,
  số mẫu giao diện, 34 tỉnh thành, 3.321 phường theo danh mục của `shipping`), accordion tính năng đổi ảnh, lưới bento tối có mini UI
  chuyển động, danh sách cửa hàng chữ lớn rê chuột đổi ảnh bìa, thanh "Mở cửa hàng" nổi dính đáy (form `GET /register?role=seller&name=`).
- Header mọi trang host gốc có mega menu (`components/ui/navigation-menu.tsx`, Radix): "Tính năng" (4 nhóm + thẻ ảnh Kênh Người Bán) và
  "Cửa hàng" (4 cửa hàng thật lấy qua slot server bọc `Suspense`). Panel tối trên `/`, `bg-card` ở trang khác. Footer nhiều cột nền sáng.
- CSS chuyển động dùng chung trong `ui.css` (chỉ chạy khi `prefers-reduced-motion: no-preference`): `.nm-marquee-x|y|reverse|pause`,
  `data-reveal="draw|bars|slide-up"`, `.nm-feature-progress`, `.nm-sticky-cta-bottom`.
- `/about`, `/shops`, `/help` và trang xác thực **vẫn nền sáng** theo §1–§4, không dùng các ngoại lệ trên; được thêm hiệu ứng `data-reveal`,
  thẻ nâng nhẹ khi hover, ô tìm câu hỏi ở `/help`, mảng ảnh ghép nghiêng chạy chậm (`.nm-marquee-y`) cạnh form xác thực.
