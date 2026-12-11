# Swarm C — Kênh Người Bán, Trang quản trị, pattern dùng chung

Đọc trước: `.agents/briefs/ui-unify/contract.md` (bắt buộc, thắng mọi tài liệu thiết kế cũ), `web/CLAUDE.md`.
Kết quả kiểm UI 12/12: `_ledgers/2026-12-12-thong-nhat-ui/FINDINGS.md`.

## Bối cảnh

Seller/admin đã khá đồng nhất (`AppShell`, shadcn), nhưng có khoảng 656 giá trị Tailwind tuỳ ý (454 seller, 202 admin) cùng 60 trong
`components/app`, chủ yếu `text-[13px]`/`text-[11px]`. Contract bỏ bậc 13 px: chỉ còn `text-xs` (12) và `text-sm` (14).

## Thư mục được sửa

- `web/src/features/seller/**`, `web/src/features/admin/**`
- `web/src/app/(seller)/**`, `web/src/app/(admin)/**`
- `web/src/components/app/**` **trừ** `AuthSplit.tsx` (thuộc swarm A)

Cấm sửa: mọi thư mục khác; `web/src/components/ui/**` chỉ đọc. `components/app` được dùng cả ở site và trang công khai: không đổi props/API,
chỉ đổi class.

## Việc cần làm

1. Áp bảng ánh xạ của contract cho mọi file trong thư mục được sửa (cỡ chữ, bo góc, khung, màu, nút). Giữ vai trò: tiêu đề trang
   `text-xl font-semibold`, tiêu đề thẻ `text-sm font-semibold`, đầu cột bảng và chữ phụ `text-xs`/`text-sm text-muted-foreground`, số KPI
   `text-2xl font-semibold tabular-nums`.
2. **Tiêu đề tab**: mọi trang `/admin/*` đang cùng tiêu đề "NexusMart · Nền tảng tạo website…". Mỗi trang admin và seller có `metadata.title`
   riêng dạng "<Tên trang> · Quản trị · NexusMart" / "<Tên trang> · Kênh Người Bán · NexusMart" (tên trang lấy đúng chữ trên sidebar).
3. **Shell người bán khi tra cứu shop lỗi**: khi lần tải shop/phiên lỗi tạm thời (429, 5xx, mạng), sidebar đang rơi về nhóm
   "ĐĂNG KÝ CỬA HÀNG / Mở cửa hàng" và hiện tên người dùng thay tên shop, như thể tài khoản chưa có cửa hàng. Chỉ hiện giao diện mở cửa hàng khi
   backend xác nhận chưa có shop (không có `shopId` hoặc 404). Lỗi tạm thời thì giữ menu đầy đủ (theo `shopId` trong phiên) và hiện `ErrorState`
   / thông báo có nút "Thử lại" trong vùng nội dung. Tìm trong `features/seller/shell/**`, `features/seller/sellerServer*`. Thêm unit test cho hàm
   quyết định trạng thái (có shop / chưa có shop / lỗi tạm thời).
4. **Chọn mẫu** (`/seller/site`, tab Mẫu): site giờ chỉ dùng màu nhấn, font và chế độ sáng/tối của mẫu (contract §2). Thẻ mẫu chỉ hiện một chấm
   màu nhấn, tên font và nhãn "Nền sáng"/"Nền tối"; bỏ các chấm màu nền/chữ không còn tác dụng. Ô sửa màu nền/chữ/bo góc trong tab Tuỳ chỉnh
   (nếu có) thì ẩn, giữ màu nhấn và font.
5. Kiểm `AppShell`, `PageHeader`, `IndexTable`, `MetricStrip`, `EmptyState`, `ErrorState`, `SaveBar`, `SetupGuide`, `KpiChartCard`, `charts`
   theo contract; mobile 390 px giữ `IndexRowCard`, vùng chạm ≥ 40×40.

## Tiêu chí nghiệm thu

- Mọi con số đếm ở contract §4 trong thư mục của bạn đạt 0 (dòng `max-w|w|h…` thì giảm và liệt kê chỗ giữ).
- Unit test mục 3 chạy xanh và đỏ khi gỡ bản sửa.
- `npm run lint`, `npm run format:check`, `npm run test:unit`, `npm run check:data`, build với `NEXT_DIST_DIR=.next-c` qua `lockf` xanh;
  `web/tsconfig.json` đã hoàn nguyên.
- Báo cáo theo contract §4, kèm chuỗi đã đổi và test `tests/e2e-web`, `tests/ui-flows` cần sửa theo.
