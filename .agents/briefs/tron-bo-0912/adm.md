# Swarm `adm` — web người bán + quản trị cho đợt "trọn bộ" (09/12)

Đọc trước `.agents/briefs/tron-bo-0912/common.md`, `web/CLAUDE.md`, skill `design-system`, `.agents/briefs/thuat-ngu-chuan/glossary.md`.
Hợp đồng REST: `docs/contracts.md` do swarm `ct` chốt; gateway đang được swarm `gw` cài đồng thời — BFF test bằng gateway giả theo mẫu có sẵn.

## Được sửa
`web/src/app/(seller)/**`, `web/src/app/(admin)/**`, `web/src/features/{seller,admin}/**`, `web/src/app/api/seller/**`, `web/src/app/api/admin/**`.
Cấm `web/src/lib/server/gateway.ts`, `web/src/lib/admin-rbac.ts` (đã do `ct` cập nhật — chỉ đọc), phần người mua, `web/src/features/chat/**`
(thuộc swarm `site`; kiểu dữ liệu thẻ voucher/support phía người bán/admin thì khai trong `features/seller` hoặc `features/admin`).

## Việc (theo thứ tự)
1. A05 khiếu nại/đổi trả (admin): tab "Trao đổi giữa hai bên" (đọc `conversation`, chỉ đọc, ghi chú "Lượt xem được ghi nhật ký"), xem ảnh bằng chứng
   riêng tư, quyết định thêm "Đổi hàng"; hiển thị đơn thay thế.
2. AI12 hỗ trợ (admin `/admin/support`): khung chat trong phiếu (đọc + gửi khi mình là người được phân công và phiếu mở; WS hoặc polling theo
   mẫu chat hiện có), tin của mình nhãn "Nhân viên hỗ trợ NexusMart".
3. A13 cấu hình thanh toán: form nhập khoá từng cổng CHỈ GHI (ô password, không bao giờ điền sẵn giá trị; hiển thị `••••1a2b` + thời điểm cập nhật;
   nút "Thay khoá"); không log/không lưu khoá ở client state lâu hơn lúc gửi.
4. A14 đối soát: drawer ASSIGN có ô tìm đơn theo số tiền/4 số cuối SĐT/mã đơn (gọi admin orders lọc mới), chọn đơn điền `payment_id`.
   PAY03/PAY07: lịch sử phiên đối soát có nút "Xuất CSV" từng phiên (dùng run items; tái dùng helper CSV có sẵn).
5. A06 báo cáo: cho chọn khoảng dài (theo trần contracts), hiện thống kê sản phẩm toàn nền tảng; A07 báo cáo sau chương trình flash sale từ API
   backend (bỏ phần ước tính phía client).
6. AI11 trang `/admin/policies` (danh sách, sửa markdown, lưu ⇒ trợ lý dùng ngay); AI13 trang/mục thống kê chất lượng trợ lý theo phiên bản.
7. Người bán: S09 gửi thẻ voucher trong chat (chọn voucher đang chạy của shop), quản lý câu trả lời nhanh (lưu server, thay danh sách cứng),
   chặn/bỏ chặn người mua + danh sách đã chặn, hiển thị tỷ lệ/thời gian phản hồi của shop; B21 bật/tắt chế độ nghỉ (lời nhắn, ngày quay lại) ở
   cài đặt shop; S13 nhập file chọn "Thêm mới" hoặc "Cập nhật theo mã SKU", hiển thị số dòng cập nhật; SHIP06 hiện cảnh báo + hãng bị tắt khi lưu
   cấu hình vận chuyển; S18 nhãn vi phạm `PRICE_INFLATION` (glossary).

## Kiểm
`cd web && npx tsc --noEmit -p .`, `npx eslint <file sửa>`, `npx prettier --check <file sửa>`, test unit `node --test` đích danh file mới/sửa.
Không `npm run build`. Mỗi màn: ghi "cần chụp 390/1440" + đường dẫn.
