# Swarm A — Trang công khai và đăng nhập trên host gốc sang kiểu sáng

Đọc trước: `.agents/briefs/ui-unify/contract.md` (bắt buộc, thắng mọi tài liệu thiết kế cũ), `web/CLAUDE.md`, skill `frontend-design`.

## Bối cảnh

Trang chủ `/`, `/about`, `/help`, `/shops` và 4 trang đăng nhập/đăng ký trên host gốc đang nền tối, nút bo tròn hẳn, chữ mảnh cỡ lớn, dùng bộ
biến riêng `--home-*` (`web/src/features/platform/home/home-tokens.css`, 816 lần dùng trong TSX, nhiều nhất ở `PlatformHome.tsx` 157,
`PlatformHeader.tsx` 46). Đăng nhập xong người bán vào `/seller` nền sáng nên bị nhảy kiểu. Chủ dự án chọn: toàn bộ nền tảng theo kiểu sáng
như Kênh Người Bán.

## Thư mục được sửa

- `web/src/features/platform/**` (kể cả xoá `home/home-tokens.css`, `home/home-keyframes.css` khi không còn dùng)
- `web/src/app/(shop)/**`
- `web/src/app/not-found.tsx`
- `web/src/components/app/AuthSplit.tsx`, `web/src/components/Icons.tsx`

Cấm sửa: mọi thư mục khác. `web/src/features/account/**` (gồm `AuthForms.tsx`) thuộc swarm B dù hiển thị trên trang đăng nhập của bạn: cần
đổi gì ở đó thì ghi vào báo cáo. `web/src/styles/ui.css` thuộc swarm B. `web/src/components/ui/**` chỉ đọc.

## Việc cần làm

1. Bỏ hẳn `--home-*`: sau đợt này `rg -- '--home-' web/src` = 0, xoá `home-tokens.css`, `home-keyframes.css` và chỗ import, bỏ thuộc tính
   `data-platform-public`/`data-home` nếu chỉ dùng để gắn style tối. Layout `(shop)/(public)` đặt nền trắng bằng `--ui-background: #FFFFFF`
   (biến `--ui-*` đặt trong style của layout là được phép), bỏ `axes: ["opsz"]` nếu chỉ phục vụ chữ hero mảnh.
2. `PlatformHeader`, `PlatformFooter`: nền trắng (`bg-card`), viền `border-border`, khung `max-w-7xl`, nav `text-sm font-medium`; "Đăng nhập"
   là `<Button variant="ghost">`, "Mở cửa hàng" là `<Button>` mặc định; menu mobile dùng `Sheet` có sẵn.
3. `PlatformHome`: giữ nguyên các section, nội dung chữ, ảnh, link, thứ tự; đổi sang kiểu sáng theo contract.
   - Hero: tiêu đề `text-3xl md:text-4xl lg:text-5xl font-semibold tracking-tight`, ảnh nằm trong khung `rounded-xl`, không phủ ảnh tối toàn
     màn, không quầng sáng, không gradient.
   - Thẻ/khối minh hoạ (`StorefrontStageMini`, `SubdomainPreview`, `PlatformGlobe`, mock chat, mock biểu đồ): dùng `Card`, token, `shadow-card`.
     Khối nào chỉ để làm hiệu ứng tối và không mang nội dung thì bỏ.
   - Dải nhấn xen kẽ dùng `bg-muted`, không dùng nền teal/đen.
4. `/about`, `/help`, `/shops` (gồm `SiteDirectorySection`, `SiteDirectoryShared`): cùng header/footer/khung, thẻ cửa hàng là `Card`
   `rounded-xl` ảnh `aspect-[4/3]` (hoặc tỉ lệ đang dùng), tên shop `text-sm font-semibold`, tên miền `text-xs text-muted-foreground`.
5. Đăng nhập/đăng ký/quên/đặt lại mật khẩu (`AuthSplit` chế độ `standalone`, `features/platform/auth/PlatformAuthFrame.tsx`): nền trang
   `bg-muted`, thẻ trắng `rounded-xl shadow-card` tối đa `max-w-5xl` chia đôi (form | ảnh trong khung `rounded-xl`), mobile chỉ form.
   Nút chuyển vai trò "Người bán | Khách hàng" theo kiểu `Tabs` của shadcn (nền `secondary`, ô chọn trắng), không viên thuốc trắng trên nền
   đen. Chế độ `embedded` của `AuthSplit` (dùng trong site cửa hàng) phải vẫn chạy đúng với theme site.
6. `not-found.tsx` gốc: cùng kiểu sáng, dùng `EmptyState` hoặc `Card` + `<Button>`.
7. Áp toàn bộ bảng ánh xạ của contract cho mọi file trong thư mục được sửa (cỡ chữ, bo góc, khung, màu, nút).

## Tiêu chí nghiệm thu

- Mọi con số đếm ở contract §4 trong thư mục của bạn đạt 0 (dòng `max-w|w|h…` thì giảm và liệt kê chỗ giữ).
- `rg -- '--home-' web/src` = 0, hai file CSS trang chủ đã xoá.
- `npm run lint`, `npm run format:check`, `npm run test:unit`, `npm run check:data`, build với `NEXT_DIST_DIR=.next-a` qua `lockf` xanh;
  `web/tsconfig.json` đã hoàn nguyên.
- Không đổi route, link, chữ hiển thị (trừ chữ nằm trong khối hiệu ứng bị bỏ; liệt kê trong báo cáo kèm kết quả `rg` trong `tests/`).
- Báo cáo theo contract §4.
