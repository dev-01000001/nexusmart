# Thiết kế lại trang chủ nền tảng `/` (host gốc nexusmartai.store)

Nhánh: `feat/home-redesign`. Một worker agy. Không commit (Claude Code commit).

## Vì sao

Chủ dự án thấy trang chủ nền tảng "quá xấu so với Shopify" và muốn làm lại cả trang. Manager đã chụp prod (1440 px) và so
với shopify.com. Trang hiện tại yếu vì:

- Hero nhỏ, rụt rè: tiêu đề `text-5xl` đậm, ảnh stock trong khung viền, nhiều khoảng trắng. Ảnh hero còn trùng ảnh bìa
  của cửa hàng "Sợi Tự Nhiên Đà Nẵng" ngay bên dưới.
- Ngay sau hero là danh mục 14 cửa hàng chiếm gần 2 màn hình (6 thẻ ảnh lớn + 8 dòng danh sách).
- Khoảng mười khối thẻ viền xám giống hệt nhau trên nền trắng/xám nhạt xen kẽ, một màu nhấn teal, không có nhịp tương phản.
- Lặp ý: AI xuất hiện 2 lần, thanh toán 2 lần, tùy biến giao diện 2 lần; quả địa cầu đặt cạnh "giữ tồn kho" không ăn nhập;
  lưới 16 icon không chữ không truyền đạt gì; khối "Phù hợp mọi quy mô" là ảnh stock lấp chỗ.
- Trang cao ~10.200 px ở 1440; Shopify ~5.700 px.

Điều làm Shopify trông "xịn" (chỉ học bố cục và nhịp, **không** chép chữ, logo, ảnh hay tài sản nào của Shopify):
hero nền tối tràn màn hình, tiêu đề rất lớn nét mảnh, một nút viên thuốc; ngay dưới hero (vẫn nền tối) là dải logo thương hiệu
đang bán; phần tính năng là các tấm nền xám nhạt **không viền**, bo lớn, bên trong là vài mảnh UI nổi, tiêu đề + mô tả nằm
**dưới** tấm (không phải thẻ trong thẻ); một dải tối thứ hai cho bằng chứng thật; tổng thể ít khối hơn, mỗi khối to hơn.

## Phạm vi file

Được sửa:
- `web/src/features/platform/PlatformHome.tsx` (viết lại), có thể tách component con mới trong `web/src/features/platform/`
  (đặt tiền tố `Home…`, ví dụ `HomeHero.tsx`).
- `web/src/features/platform/PlatformHeader.tsx`: chỉ thêm biến thể tối cho đúng `pathname === "/"`.
- `web/src/features/platform/platformStyles.ts`: thêm hằng cho trang chủ nếu cần (không đổi hằng đang dùng ở trang khác).
- `web/src/features/platform/platform.test.mjs`: cập nhật theo luật ở mục "Test đang ghim".
- Xóa code chết do trang chủ mới không dùng nữa (xem mục "Xóa").

Cấm sửa: `PlatformFooter.tsx`, `SiteDirectoryShared.tsx`, `/shops`, `/about`, `/help`, trang xác thực, `src/styles/ui.css`,
mọi thứ ngoài `web/src/features/platform/` và `web/public/` (trừ xóa ở mục "Xóa"), tài liệu (`web/CLAUDE.md`,
`.agents/briefs/ui-unify/contract.md`, skill design-system: manager cập nhật sau khi chủ dự án duyệt).

## Ngoại lệ thiết kế, chỉ cho trang `/` (và header khi ở `/`)

Hợp đồng `.agents/briefs/ui-unify/contract.md` vẫn áp dụng, trừ các điểm sau **chỉ trong cây component của trang chủ**:
- Cỡ chữ: tiêu đề hero tới `text-7xl` (mobile `text-4xl`/`text-5xl`), tiêu đề section tới `text-5xl`. Nét mảnh ở cỡ lớn:
  `font-normal` hoặc `font-light` (Inter là font biến thiên, có đủ nét) + `tracking-tight`.
- Dải nền tối tràn màn hình: dùng token có sẵn, đảo màu `bg-foreground text-background`, chữ phụ `text-background/70`,
  viền `border-background/15`. **Không hex trong TSX**, không thêm biến CSS mới, không `var(--home-*)`.
- Tấm tính năng lớn bo `rounded-2xl` (thay `rounded-xl`), nền `bg-muted`, không viền.
- Nút kêu gọi chính ở hero và dải CTA cuối: `rounded-full` (viên thuốc). Trên nền tối dùng nút đảo
  (`bg-background text-foreground hover:bg-background/90`); nút phụ viền `border-background/30`.
- Khoảng dọc rộng hơn (`py-20 md:py-28`).

Vẫn cấm: `text-[..]`, `leading-[..]`, `tracking-[..]`, `rounded-[..]`, `rounded-none`, gradient, `mask-image`, hex trong TSX,
thư viện mới. Khung nội dung vẫn `PLATFORM_CONTAINER` (nền tràn màn hình nằm ở `<section>` ngoài).

## Bố cục mới (theo thứ tự, mục tiêu tổng ~5.500–6.500 px ở 1440)

0. **Header trên `/`**: nền tối liền với hero (`bg-foreground`, chữ `text-background`, logo/link/nút đổi màu tương ứng,
   nút "Mở cửa hàng" thành nút đảo viên thuốc). Menu mobile vẫn chạy, có focus ring thấy được. Mọi route khác giữ nguyên
   100 %.
1. **Hero tối, tràn màn hình.**
   - Trái: `h1` "Cửa hàng mang tên bạn" (giữ nguyên chữ, giữ metadata), đoạn dẫn 1–2 câu (có thể giữ câu hiện tại), 2 nút:
     "Mở cửa hàng" (nút đảo viên thuốc → link hiện tại) và "Xem các cửa hàng" (`href="#shop-directory"`, bắt buộc giữ).
   - Phải: xem trước **website cửa hàng thật**: khung trình duyệt (3 chấm + thanh địa chỉ hiện `host` của cửa hàng) chứa ảnh
     bìa (`coverUrl`), logo và tên cửa hàng đầu tiên trong `directory` có ảnh bìa; có thể chồng một khung điện thoại nhỏ lệch
     góc dùng cửa hàng thứ hai. Không dùng quả địa cầu. Không dùng lại ảnh `campaign-office.jpg` (trùng ảnh bìa cửa hàng).
     Khi `directory.ok === false` hoặc rỗng: rơi về `StorefrontStageMini` hoặc ảnh tĩnh trong `/public`, không vỡ bố cục.
   - Đáy hero (vẫn nền tối): dải "Đang bán trên NexusMart" gồm tối đa 8 cửa hàng thật từ `directory` (logo tròn + tên,
     chữ `text-background/70`), mỗi mục là link tới `origin`. Rỗng thì ẩn dải.
2. **Tính năng (nền trắng).** `h2` lớn, ví dụ "Mọi thứ để bán hàng trên website của riêng bạn". Lưới 2×2 (mobile 1 cột)
   tấm `bg-muted rounded-2xl` không viền, cao ~360–420 px, bên trong 1–3 mảnh UI nổi (thẻ trắng `shadow-card`) căn giữa;
   tiêu đề `text-xl`/`text-2xl` + mô tả nằm **dưới** tấm:
   - Website & tên miền riêng: mảnh `SubdomainPreview` / ô tên miền `ten-cua-hang.<rootDomain>` + nhãn HTTPS.
   - Thanh toán COD và VietQR: tóm tắt đơn rút gọn + `VietQrSvg` + nhãn "Tự động xác nhận".
   - Phí vận chuyển theo tỉnh và phường: các dòng phí hiện có (`SHIPPING_FEE_ROWS`, giữ đúng chữ "Phường Hoàn Kiếm"…),
     dòng Đà Nẵng nổi bật, thanh trạng thái "Đã lấy hàng · Đang giao · Đã giao".
   - Trợ lý AI cho khách hàng: 2–3 bong bóng chat hiện có ("Áo polo này còn cỡ L không?" …, giữ "vải cá sấu").
3. **Thiết kế website (nền `bg-muted` tràn màn hình hoặc một tấm rộng).** `h2` + 1 câu (8 mẫu, bản nháp, xem trước, xuất
   bản, khôi phục phiên bản). Bên dưới một mockup trình chỉnh sửa rộng (tái dùng `STUDIO_SECTIONS` hiện có, làm to và
   sạch hơn, bỏ chip trang trí thừa).
4. **Kênh Người Bán (nền trắng).** `h2` ngắn + 3 thẻ (icon lucide + tiêu đề + 1–2 câu): quản lý đơn hàng, tồn kho, in vận
   đơn, khuyến mãi (giữ chữ "In vận đơn"); báo cáo AI bằng tiếng Việt; tin nhắn với khách hàng. Thẻ đơn giản, viền mảnh
   `rounded-xl`, không mockup.
5. **Cửa hàng đang bán (dải tối, `id="shop-directory"`).** `h2` + tối đa 6 cửa hàng thật từ `directory` dạng thẻ ảnh bìa lớn
   (ảnh, logo, tên, `host`), link tới `origin`; mobile cuộn ngang hoặc 1 cột. Link "Xem tất cả cửa hàng" → `/shops`.
   `directory.ok === false` thì hiện trạng thái lỗi ngắn gọn (có thể tái dùng `DirectoryErrorState`) với chữ sáng.
   Thay hẳn `SiteDirectorySection` ở trang chủ.
6. **Câu hỏi thường gặp (nền trắng).** Giữ `PLATFORM_FAQS` và accordion hiện có, bố cục 2 cột như cũ hoặc gọn hơn.
7. **CTA cuối (dải tối).** Tiêu đề lớn "Mở cửa hàng trong ba bước", 3 bước ngắn trên một hàng (`LAUNCH_STEPS`), ô
   `ten-thuong-hieu` + hậu tố `.<rootDomain>` + nút đảo viên thuốc "Mở cửa hàng" (giữ hành vi hiện tại của ô này).
8. Footer: giữ nguyên.

Bỏ hẳn: khối quả địa cầu + "Giữ tồn kho chính xác…", lưới 16 icon "Đầy đủ công cụ vận hành cửa hàng", khối ảnh stock "Phù
hợp mọi quy mô" (`SCALE_CARDS`), khối thanh toán lặp, khối "Kênh Người Bán đồng hành cùng AI" cũ (gộp vào mục 2 và 4).

## Chữ

Tiếng Việt theo `.agents/briefs/thuat-ngu-chuan/glossary.md`. Không thuật ngữ kỹ thuật nội bộ. Câu ngắn, cụ thể, không sáo
rỗng ("giải pháp toàn diện", "nâng tầm"…). Không nói điều sản phẩm không có (không quốc tế, không đa tiền tệ, chỉ COD + VietQR,
34 tỉnh thành).

## Chất lượng bắt buộc

- Đúng một `h1`. Mỗi section có `aria-labelledby`. Ảnh có `alt` tiếng Việt (ảnh trang trí `alt=""`). `next/image` có
  `sizes`.
- Focus ring thấy rõ trên nền tối (ví dụ `focus-visible:ring-background` hoặc `ring-offset-foreground`).
- Không tràn ngang ở 390 px; vùng chạm ≥ 40×40 px; chữ trên nền tối tương phản ≥ 4.5:1 (thân) và ≥ 3:1 (chữ lớn).
- Server component trừ khi thật cần tương tác. Không thêm JS client mới cho trang chủ ngoài header/accordion/ô tên miền đã có.

## Xóa

Nếu sau khi viết lại không còn ai import: `PlatformGlobe.tsx`, `globeData.ts`, `globeMotion.ts`, `globeRenderer.ts`,
`globeMotion.test.mjs`, `web/public/globe/`, `SiteDirectorySection.tsx`, và hằng/ảnh chỉ trang chủ cũ dùng. Kiểm bằng `rg`
trước khi xóa (kể cả `web/scripts/check-data.mjs`, `public/media-manifest.json`, test). Báo danh sách file đã xóa.

## Test đang ghim (`web/src/features/platform/platform.test.mjs`)

- `href="#shop-directory"` trong `PlatformHome.tsx`: giữ (nếu chuyển hero sang file con thì sửa test đọc đúng file).
- Test C5: **danh sách cấm giữ nguyên**. Danh sách bắt buộc: giữ những chữ còn nằm trong nội dung mới; chỉ được bỏ chữ nào
  mà nội dung chứa nó đã bị cắt hẳn, và phải liệt kê từng chữ bị bỏ trong báo cáo. Nếu nội dung chuyển sang file `Home…`
  thì cho test đọc cả các file đó.
- Phần test về `PlatformGlobe`: xóa cùng file globe nếu globe bị xóa.
- `rg -n '"/"' tests/ui-flows` để xem có kiểm tra nào bám nội dung trang chủ cũ; báo lại (không sửa `tests/`).

## Lệnh phải xanh (trong `web/`)

```bash
npm run lint && npm run format:check && npm run test:unit && npm run check:data
NEXT_DIST_DIR=.next-home npm run build   # rồi: git checkout -- tsconfig.json (nếu build tự sửa)
```

Không chạy `npm run dev`, `next start`, docker hay `make` (manager tự dựng stack và chụp ảnh). Không commit.

## Báo cáo khi xong

Danh sách file đã sửa/tạo/xóa; các section mới theo thứ tự; chữ bắt buộc bị bỏ khỏi test (nếu có); kết quả từng lệnh ở trên
(dán dòng tổng kết); chỗ nào chưa làm được hoặc lệch brief.
