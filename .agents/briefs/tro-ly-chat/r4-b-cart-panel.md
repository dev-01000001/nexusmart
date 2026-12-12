# Vòng 4 – Swarm B: bảng trợ lý che tóm tắt đơn ở trang giỏ hàng (desktop)

Đọc trước: `.agents/briefs/tro-ly-chat/r4-chung.md` (phạm vi, luật).

## Hiện trạng (đo bằng Playwright ở 1440×900, `/cart`, có 1 sản phẩm)
Bảng trợ lý mở ở góc phải dưới, x≈1037–1420, y≈270–830. Nó che cột "Tóm tắt đơn hàng" (x≈875–1328): ô mã giảm giá, dòng "Tổng tạm tính" và nút "Tiến hành thanh toán". Khách vừa bấm "Áp dụng" mã trong bảng thì không thấy tổng tiền và không bấm được nút thanh toán nếu không đóng bảng.

## Yêu cầu
Ở desktop (`lg` trở lên) trên trang giỏ hàng, khi bảng mở, dòng tổng tiền và nút thanh toán phải nhìn thấy và bấm được, không bị bảng che.

Hướng gợi ý, đơn giản nhất: trên `/cart` ở `lg+`, đặt cả dock (nút + bảng) ở góc trái dưới thay vì phải. Viết helper thuần trong `web/src/features/assistant/pageContext.ts`, kèm unit test, cùng kiểu với `shouldShowSupportLauncher` và `isAboveMobileStickyBar` đã có. Có cách khác nhỏ hơn mà vẫn đạt tiêu chí thì được, ghi lý do vào báo cáo.

Không được đổi:
- Dưới `lg`: 390 vẫn là sheet toàn màn hình, nút vẫn nằm trên thanh mua dính (`bottom-22`), 768 giữ nguyên.
- Trang khác ngoài `/cart` giữ nguyên.
- `/checkout` giữ luật ẩn nút khi bảng đóng.

## Tiêu chí nghiệm thu (manager đo lại bằng trình duyệt)
- 1280×800 và 1440×900, `/cart`, bảng mở: hộp bao của dòng "Tổng tạm tính" và nút "Tiến hành thanh toán" không giao với hộp bao `#site-assistant-panel`. Bảng nằm trọn trong viewport.
- 390×844 và 768×1024: bố cục như trước.
- Không lỗi console.

## Lệnh phải xanh (trong `web/`)
`npm run lint`, `npm run format:check`, `npm run test:unit`, `npm run check:data`, `NEXT_DIST_DIR=.next-r4b npm run build`. Sau build: hoàn nguyên `web/tsconfig.json` và `web/next-env.d.ts`, xoá `.next-r4b`. First Load JS của `/s/[host]` và PDP không tăng quá 1 kB so với 273/279 kB.
