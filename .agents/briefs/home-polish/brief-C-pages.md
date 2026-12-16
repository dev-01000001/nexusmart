# Luồng C — `/about`, `/shops`, `/help` và trang xác thực: nền sáng nhưng sống động hơn

Đọc trước: `.agents/briefs/home-polish/contract.md` (luật chung, quyền sở hữu, các chuỗi test phải giữ, keyframes dùng chung).
**Các trang này giữ nền sáng** và không dùng ngoại lệ trang chủ (không `text-6xl`+, không dải `bg-foreground`, không `rounded-2xl`,
nút giữ `rounded-md`). Thẻ `rounded-xl`, ảnh lớn trong thẻ được. Hằng chữ/khung dùng `PLATFORM_*` sẵn có trong `platformStyles.ts`
(chỉ đọc; cần hằng mới thì khai trong file của bạn).

Mẫu tham khảo (chỉ học cách trình bày): shopify.com/vn/free-trial (mảng ảnh ghép nghiêng trôi chậm sau thẻ đăng ký, lưới thẻ có
nhãn nhỏ góc trái, FAQ nút tròn +) và shopify.com/vn/enterprise (tiêu đề lớn hiện từng dòng, ảnh hiện dần khi cuộn, thẻ ảnh có tên đè
góc dưới).

Hiệu ứng: dùng `data-reveal` (`lines`, `clip`, `rows`, `scale`), `data-rise`, Tailwind transition, `tw-animate-css`, và class
`.nm-marquee-y`/`.nm-marquee-reverse`/`.nm-marquee-pause` do luồng B thêm vào `ui.css` (contract §3.3; viết sẵn tên class, không sửa
`ui.css`). Mọi hiệu ứng có `motion-reduce:` tương ứng.

## 1. `/about`

- Mở đầu: `h1` lớn (`PLATFORM_HERO_H1`) hiện từng dòng (`.lines` + `data-line`), đoạn mô tả `data-rise`, bên cạnh/dưới là ảnh lớn trong
  thẻ `rounded-xl` `data-reveal="clip"`.
- Phần tuyên ngôn: tiêu đề `sticky` bên trái (`lg`), nội dung dài bên phải.
- Giá trị/năng lực: lưới thẻ có icon, nhãn nhỏ góc trái kiểu Shopify, hover nâng nhẹ (`hover:-translate-y-1 hover:shadow-overlay
  transition`), `data-reveal="rows"`.
- Dải ảnh: mosaic mẫu giao diện (`TemplateShowcaseMosaic` có sẵn) hoặc ảnh thật trong `public/`, `data-reveal="scale"`.
- CTA cuối: thẻ ảnh có nội dung đè, nút "Mở cửa hàng" (`/register?role=seller`) + "Danh sách cửa hàng" (`href="/shops"`).
- Giữ nguyên nội dung chữ hiện có (có thể chia lại đoạn), giữ `redirect("/shops")` và các chuỗi contract §2 đòi.

## 2. `/shops` (danh sách cửa hàng)

- Đầu trang: `h1` hiện từng dòng + một dòng mô tả + số cửa hàng đang bán lấy từ `directory.total` (`tabular-nums`).
- Thẻ cửa hàng (`SiteDirectoryShared.tsx`, chỉ trang này dùng): ảnh bìa tỉ lệ cố định phóng nhẹ khi hover, logo tròn đè góc dưới trái
  ảnh, tên + tagline + host, dòng "Ghé cửa hàng →" mũi tên trượt khi hover; cả thẻ là một link (một vùng focus, vòng focus rõ), lưới
  `data-reveal="rows"`.
- Trang 1: thẻ đầu tiên có thể lớn gấp đôi (chiếm 2 cột ở `lg`) làm điểm nhấn, nhưng thứ tự giữ nguyên.
- Giữ phân trang, trạng thái rỗng/lỗi/ngoài phạm vi. CTA cuối như `/about`.

## 3. `/help`

- Đầu trang: `h1` + **ô tìm kiếm lọc câu hỏi ngay trên trang** (client, lọc theo câu hỏi và trả lời, bỏ dấu tiếng Việt khi so khớp
  bằng `normalize("NFD")`, có nút xoá, đếm "n kết quả", trạng thái không có kết quả kèm link email hỗ trợ). Chỉ lọc dữ liệu đã có
  trên trang, không gọi API.
- Tab chủ đề thành dãy chip có chỉ báo trượt dưới mục đang chọn; giữ id các chủ đề và mọi `anchor` hiện có (link ngoài có thể trỏ tới).
- Danh sách câu hỏi: nút tròn + xoay khi mở như FAQ trang chủ, mở mượt nếu trình duyệt hỗ trợ.
- Thẻ liên hệ cuối trang dùng `PLATFORM_SUPPORT_EMAIL`/`PLATFORM_SUPPORT_MAILTO`.

## 4. Trang xác thực (`PlatformAuthFrame.tsx`: `/login`, `/register`, `/forgot-password`, `/reset-password`)

- `lg`: chia đôi. Một bên là **mảng ảnh ghép nghiêng** (khoảng `-rotate-6`, `overflow-hidden`, 3 cột ảnh, cột giữa chạy ngược chiều):
  mỗi cột là danh sách ảnh thật trong `public/models`, `public/banners`, `public/atmosphere` (`rounded-xl`, nhân đôi danh sách để chạy
  vòng bằng `.nm-marquee-y`), lớp phủ đặc mờ nhẹ để không giành sự chú ý; toàn bộ `aria-hidden`, ảnh `alt=""`, cột nhân đôi `inert`.
  Giảm chuyển động: đứng yên. Bên kia là thẻ form như hiện nay (không đổi logic form, chuyển vai trò, OTP).
- Mobile: ẩn mảng ảnh hoặc chỉ một dải ảnh thấp tĩnh phía trên, form lên đầu.
- Đổi vai trò Người bán/Khách hàng thì chú thích ảnh đổi theo như hiện nay. Khi `/register?role=seller&name=…` (thanh nổi của trang chủ
  gửi tới) thì tên cửa hàng gợi ý hiện rõ ở đầu thẻ form (đã có `suggestedShopName`, chỉ cần trình bày nổi bật hơn).
- Giữ các chuỗi contract §2 đòi (`buyerHref="/"`, `href="/shops"`). Không sửa `AuthForms.tsx`.

## 5. Test

`web/src/features/platform/pages.test.mjs`: hàm lọc câu hỏi (bỏ dấu, không phân biệt hoa thường, chuỗi rỗng trả tất cả); đọc nguồn:
các trang không dùng `bg-foreground` làm nền dải, không `text-6xl`/`text-7xl`/`text-8xl`, không `rounded-2xl`.

## Lệnh phải xanh

Trong `web/`: `npm run lint`, `npm run format:check`, `npm run test:unit`, `npm run check:data`,
`NEXT_DIST_DIR=.next-hpC npm run build` (hoàn nguyên `tsconfig.json`, `next-env.d.ts`, xoá `.next-hpC`). Dán dòng First Load JS của
`/about`, `/shops`, `/help`, `/register`.

## Báo cáo

File sửa/tạo; hiệu ứng đã dùng ở từng trang; ảnh dùng cho mảng ghép; kết quả từng lệnh; chỗ lệch brief.
