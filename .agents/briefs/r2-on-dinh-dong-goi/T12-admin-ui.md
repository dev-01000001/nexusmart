# T12 — Trang quản trị: L-22 (P2) và L-07 (P2, phần web)

Đọc `CHUNG.md` trước.

## Được sửa
- `web/src/app/(admin)/layout.tsx` và 4 trang admin khác có cùng tiêu đề lỗi phiên (tìm "Không thể xác minh phiên quản trị")
- `web/src/features/admin/useAdminShopNames.ts`, `web/src/features/admin/adminShopNames.ts`
- `web/src/app/(admin)/admin/flash-sale/AdminFlashSaleClient.tsx`
- Test unit `*.test.mjs` cạnh các file trên

Không sửa `AdminReconciliationClient.tsx` và `AdminCategoriesPanel.tsx`: hai file này đang có agy khác sửa.

## L-22
1. Khi gateway trả 429 (hoặc 503) lúc kiểm phiên, layout và 4 trang đang hiện "Không thể xác minh phiên quản trị".
   - Phân biệt lỗi phiên (401/403) với quá tải (429/503). Với 429/503, hiện câu kiểu "Hệ thống đang bận, vui lòng thử lại" kèm nút thử lại.
   - Chữ theo glossary.
2. Mở `/admin` một lần ở khổ 390 thì `/api/admin/shops/names` bị gọi 14 lần trong 20 giây (đã đo). Ở khổ 1440 thì không.
   - Tìm vì sao ở 390 hook `useAdminShopNames` (`useAdminShopNames.ts:40`) gọi lại liên tục. Nghi do dependency của effect đổi mỗi lần render, hoặc layout mobile render lại.
   - Sửa để mỗi tập ID chỉ gọi một lần. Lỗi trả về được lưu và không gọi lại dồn dập.
   - Viết test unit cho logic gộp và cache nếu tách được.

## L-07 (phần web)
Trang `/admin/flash-sale` đếm 28 "chờ duyệt", nhưng cả 28 suất đều thuộc khung giờ đã kết thúc nên không duyệt được.
- Ở `AdminFlashSaleClient.tsx:677-687` và tab `PENDING` (dòng 697), chỉ đếm và liệt kê những suất có `getFlashSaleItemReviewState(item, flashSale, now).canReview === true`.
- Suất của khung đã kết thúc vào nhóm riêng, chỉ để xem.
- Các dòng của Bạch Đằng không hiện tên sản phẩm. Tìm nguyên nhân phía web (dữ liệu tên lấy từ đâu) và sửa nếu nằm trong file được phép. Nếu cần sửa backend thì ghi vào báo cáo.

Mã việc cho báo cáo: `t12-admin`.
