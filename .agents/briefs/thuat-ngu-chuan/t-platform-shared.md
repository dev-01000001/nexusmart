# Swarm T-platform-shared — sửa chữ hiển thị theo glossary

Làm theo `.agents/briefs/thuat-ngu-chuan/t-text.md` (đọc kỹ), `common.md` và `glossary.md` cùng thư mục. Tên swarm: `t-platform-shared`
(nhật ký: `.runs/thuat-ngu/changes-t-platform-shared.tsv`).

## Được sửa (chỉ những đường dẫn này, trong `web/src/`)
- `app/(shop)/**`, `app/layout.tsx`, `app/not-found.tsx`, `app/sitemap.ts`, `app/robots.ts`, `app/api/**` (thông báo lỗi BFF)
- `features/platform/**` (trang chủ nền tảng, danh sách cửa hàng, đăng nhập/đăng ký host gốc)
- `components/**`, `context/**`, `hooks/**`, `lib/**`, `middleware.ts` (chỉ chữ)

Lưu ý: `lib/**` chứa nhãn dùng chung (trạng thái đơn/vận chuyển/thanh toán, kênh bán, `SAFE_MESSAGES`) mà site/seller/admin đều hiển thị:
sửa kỹ, nhất quán glossary. Trang chủ nền tảng (`features/platform/PlatformHome.tsx`): viết lại câu chữ theo giọng SaaS chuyên nghiệp (glossary §3),
giữ bố cục và số phần tử (test pixel/ảnh của trang chủ không phụ thuộc chữ, nhưng KHÔNG đổi độ dài kiểu làm vỡ dòng tiêu đề lớn: giữ tiêu đề hero
xấp xỉ số ký tự cũ).

Mọi file khác trong `web/` thuộc swarm khác đang chạy song song: không sửa, ghi vào báo cáo nếu thấy thuật ngữ cũ.
