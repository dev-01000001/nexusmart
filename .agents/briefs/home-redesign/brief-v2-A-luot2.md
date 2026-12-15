# Trang chủ `/` – hướng A, lượt 2/2: phần còn lại dùng ảnh thật

Nhánh `feat/home-redesign`, sau commit `0cf1d6fb` (lượt 1: hero video + dải cửa hàng ghim, chủ dự án đã duyệt). Vẫn áp dụng toàn bộ
`brief.md` và mục "Ràng buộc mới về ảnh" của `brief-v2-A.md` (banner 1365 px chỉ trong container, ảnh người mẫu 896×1200 chỉ rộng tối
đa nửa container, `next/image` có `sizes`, không gradient, không hex, không bịa lời chứng thực/số liệu).

Mục tiêu: hết cảm giác "chán". Thay các tấm xám `bg-muted` và thẻ viền bằng **ảnh thật lớn có mảnh UI nổi đè lên**, nhịp sáng/tối
xen kẽ. Không thêm JS client mới (hiệu ứng hiện dần dùng `data-reveal` sẵn có).

## 1. Tính năng: 4 hàng zig-zag (viết lại `HomeFeatures.tsx`, xoá `HomeStudioSection.tsx`)

Giữ `h2` "Mọi thứ để bán hàng trên website của riêng bạn". Bên dưới 4 hàng, mỗi hàng `lg:grid-cols-2`, căn giữa dọc, khoảng cách
lớn (`gap-y-20 md:gap-y-28` giữa hàng); hàng chẵn đảo ảnh sang phải (`lg:order-*`). Mỗi hàng:

- **Cột ảnh**: khung `relative rounded-2xl overflow-hidden`, `next/image fill object-cover`, `sizes="(min-width:1024px) 50vw, 100vw"`;
  **mảnh UI nổi** (thẻ trắng `bg-card rounded-xl shadow-overlay`) đặt tuyệt đối chồng lên mép dưới/mép bên của ảnh (mobile: chồng
  mép dưới, không tràn ngang ở 390). Mảnh UI tái dùng nội dung vòng 1, làm gọn.
- **Cột chữ**: `h3` `text-3xl md:text-4xl font-normal tracking-tight`, đoạn `text-base md:text-lg text-muted-foreground`, rồi 2–3 dòng
  có icon `Check` nêu năng lực **có thật** của sản phẩm.

| Hàng | Ảnh (tỷ lệ) | Mảnh UI nổi | Chữ |
|---|---|---|---|
| 1 | `/models/model-ao-khoac-gio.jpg` (`aspect-[4/5]`) | ô `ten-cua-hang.<rootDomain>` + nhãn HTTPS + "Kết nối tên miền riêng · Đã xác minh" | Thiết kế website và tên miền riêng: 8 mẫu giao diện, chỉnh trên bản nháp, xem trước, xuất bản, khôi phục phiên bản cũ; tên miền phụ có sẵn hoặc tên miền riêng |
| 2 | `/models/model-short-linen-xam.jpg` (`aspect-[4/5]`) | tóm tắt đơn rút gọn ("Cỡ L", "Cỡ 31") + `VietQrSvg` + "Tự động xác nhận" | Thanh toán COD và VietQR |
| 3 | `/banners/vietnam-workshop.jpg` (`aspect-[4/3]`, ảnh ngang) | bảng phí vận chuyển (giữ đúng "Phường Hoàn Kiếm"…, Đà Nẵng nổi bật) + "Đã lấy hàng · Đang giao · Đã giao" | Phí vận chuyển theo tỉnh và phường, 34 tỉnh thành |
| 4 | `/models/model-polo-xanh-da.jpg` (`aspect-[4/5]`) | 2–3 bong bóng chat ("Áo polo này còn cỡ L không?", trả lời có "vải cá sấu") | Trợ lý AI cho khách hàng (chỉ truy cập dữ liệu của khách đang nhắn) |

Ảnh có `alt` tiếng Việt mô tả cảnh (không phải ảnh trang trí, vì mang nội dung minh hoạ); mảnh UI giữ `aria-hidden` như vòng 1 và
có `role="img"` + `aria-label` trên khung nếu cần.

## 2. Kênh Người Bán: tấm ảnh tối (viết lại section 4 trong `PlatformHome.tsx`)

- Section nền trắng; bên trong container một tấm `relative overflow-hidden rounded-2xl`, cao tối thiểu ~560 px ở `lg`, ảnh nền
  `/banners/campaign-green-fiber.jpg` (`next/image fill object-cover`, `sizes` theo container) + lớp phủ đặc `bg-foreground/75`.
- Trên lớp phủ: `h2` "Vận hành gọn trong Kênh Người Bán" (`HOME_SECTION_H2`, `text-background`), rồi 3 mục (`md:grid-cols-3`), mỗi mục
  icon (vòng tròn `border-background/30`) + tiêu đề `text-lg` + mô tả `text-background` (không dùng `/70` trên ảnh; chữ phải ≥ 4,5:1
  trên vùng sáng nhất của ảnh). Giữ nội dung `SELLER_CAPABILITIES` (có chữ "In vận đơn"). Bỏ thẻ viền.

## 3. CTA cuối: tấm ảnh (viết lại section 7 trong `PlatformHome.tsx`)

- Section nền trắng (hoặc tiếp nối nền của section trước); trong container một tấm `relative overflow-hidden rounded-2xl` với ảnh
  `/atmosphere/cotton-jersey-drape.webp` + lớp phủ `bg-foreground/75`, padding lớn (`p-8 md:p-16`).
- Nội dung giữ như vòng 1: `h2` "Mở cửa hàng trong ba bước", 3 bước `LAUNCH_STEPS`, `SubdomainPreview` (kiểu tối).

## 4. Giữ nguyên

Hero video, dải tên cửa hàng, dải cửa hàng ghim, `HomeShopsSection` (dải tối 6 cửa hàng), FAQ. Không ảnh nào xuất hiện hai lần trên `/`
(kiểm `rg` các đường dẫn ảnh trong cây component trang chủ; `model-polo-xanh-da.jpg` được phép dùng cả ảnh hàng 4 lẫn ảnh nhỏ trong bong
bóng chat cùng hàng, hoặc bỏ ảnh nhỏ).

## 5. Sửa theo review lượt 1

- `HomeHeroVideo.tsx`: bỏ `aria-pressed` (nhãn đã đổi theo trạng thái; dùng cả hai thì trình đọc màn hình đọc lẫn lộn). Thay
  `addEventListener("play"/"pause")` bằng prop `onPlay`/`onPause` của React.
- `tests/e2e-web/01_root_platform.test.mjs` (được phép sửa): kiểm "8 cửa hàng mới nhất hiện trên `/`" phải lọc giống trang
  (bỏ `ha-noi`, `sai-gon` khỏi danh sách cần có trong dải; `sai-gon` vẫn được link ở dải ghim nếu có). Dùng trường `subdomain` của
  dữ liệu API. Chạy `node --check`.
- `platform.test.mjs`: cập nhật danh sách file của test C5 khi xoá `HomeStudioSection.tsx`; danh sách cấm giữ nguyên, chữ bắt buộc
  phải còn đủ.

## Lệnh phải xanh

`npm run lint`, `npm run format:check`, `npm run test:unit`, `npm run check:data`, `NEXT_DIST_DIR=.next-home npm run build` (hoàn nguyên
`tsconfig.json`/`next-env.d.ts`, xoá `.next-home`), dán dòng First Load JS của `/`. Không dev server, docker, make, commit.

## Báo cáo

File sửa/tạo/xoá; ảnh dùng ở từng section; kết quả lệnh; chỗ lệch brief.
