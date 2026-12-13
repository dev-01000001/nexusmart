# Swarm M: nhãn khung Flash Sale trên trang chủ chỉ in giờ, không in ngày (tàu 6, P3)

Đọc `CHUNG.md` và `P2-CHUNG.md` cùng thư mục trước. Nhánh: `feat/r2-website-cua-hang-t6`, tách từ `release/r2-t6` @ `161d2269`.

## Lỗi

- Khối flash trên trang chủ site (`web/src/features/site/SiteRenderer.tsx:1390-1391`) dựng nhãn bằng:

  ```ts
  const slotWindow =
    slot.startTime && slot.endTime ? `${slot.startTime}–${slot.endTime}` : slot.label;
  ```

  Code chỉ in giờ. Một đợt kéo dài từ 21:00 13/12 đến 22:00 12/01, xem lúc 22:46 13/12, hiện "ĐANG DIỄN RA · 21:00–22:00", nên người xem tưởng đợt đã hết. Bản xem trước của trình sửa giao diện cũng dùng `SiteRenderer`, nên bị cùng lỗi.
- Trang `/flash-sale` đã đúng. Hàm `formatSlotWindowLabel(slot, nowMs)` (`web/src/app/(site)/s/[host]/flash-sale/FlashSaleClient.tsx:67-93`) xét ngày theo giờ Việt Nam. Hàm này là private trong file client, nên trang chủ không dùng được.

## Cách sửa (đã chốt): một hàm dùng chung

1. **Chuyển nguyên** `formatSlotWindowLabel` từ `FlashSaleClient.tsx` sang `web/src/features/commerce/flashSaleHelpers.ts` và export.
   - Logic và câu chữ giữ y nguyên. File đích đã có `vnDayKey` và `vnShortDate`.
   - Tham số `slot` đổi thành kiểu cấu trúc tối thiểu: `{ status: "live" | "upcoming" | "ended"; startTime: string; endTime: string; startsAt?: string; endsAt?: string }`. Cả `FlashSaleSlot` và `SiteFlashSaleSlot` đều truyền vào được.
   - Xoá bản cũ trong `FlashSaleClient.tsx` và import hàm mới. Xoá import nào trở thành thừa.
2. **`SiteRenderer.tsx`:** file của phiên 1. Điều phối cho ngoại lệ hẹp, chỉ được:
   - thêm `formatSlotWindowLabel` vào import từ `@/features/commerce/flashSaleHelpers` (nếu file đã import từ đó thì thêm vào dòng sẵn có);
   - đổi `slotWindow` ở `:1390-1391` thành `formatSlotWindowLabel(slot, effectiveNowMs)`. `effectiveNowMs` đã có ở `:1360`.
   Không đổi dòng nào khác.

Kết quả mong đợi trên trang chủ (khối chỉ hiện khi có khung đang diễn ra):
- cùng ngày: "Đang diễn ra · 21:00 đến 22:00";
- kết thúc khác ngày: "Đang diễn ra · đến 22:00, 12/01".

## File được sửa

- `web/src/features/commerce/flashSaleHelpers.ts` và `flashSaleHelpers.test.mjs`
- `web/src/app/(site)/s/[host]/flash-sale/FlashSaleClient.tsx`
- `web/src/features/site/SiteRenderer.tsx`: chỉ đúng hai việc ở mục 2

Cấm sửa mọi file khác.

## Test (`flashSaleHelpers.test.mjs`)

Mọi mốc giờ ghi bằng ISO có múi giờ, ví dụ `2026-12-13T21:00:00+07:00`, để test không phụ thuộc múi giờ máy.

1. Đang diễn ra, cùng ngày: khung 21:00–22:00 ngày 13/12, `nowMs` = 21:30 13/12. Kết quả `"21:00 đến 22:00"`.
2. Đang diễn ra, kết thúc khác ngày: khung 21:00 13/12 → 22:00 12/01/2027, `nowMs` = 22:46 13/12. Kết quả `"đến 22:00, 12/01"`.
3. Sắp mở, khác ngày: khung 21:00–22:00 ngày 15/12, `nowMs` = 10:00 13/12. Kết quả `"mở lúc 21:00, 15/12"`.
4. Đã kết thúc, cùng ngày: kết quả `"21:00 đến 22:00"`.

`startTime` và `endTime` trong dữ liệu test là chuỗi "HH:MM", đúng như `buildFlashSlots` tạo ra.

Điều kiện của điều phối:
- Mọi test có sẵn phải xanh mà không sửa kỳ vọng. Lúc viết brief, `grep` chưa thấy test nào kiểm nhãn khung giờ hay chuỗi "21:00–22:00". `scripts/catalog-map.test.mjs:1168` có đọc source `FlashSaleClient.tsx` nhưng chỉ kiểm `listFlashSaleSkuOptions` và `?? item.id`.
- Nếu có test hoặc snapshot của trang chủ hay bản xem trước trình sửa mà kỳ vọng dấu "–" của khối flash: chỉ cập nhật đúng kỳ vọng đó sang câu chữ mới, rồi liệt kê từng file trong báo cáo.

## Lệnh phải xanh (trong `web/`)

- `npx eslint` và `npx prettier --check` trên các file đã sửa
- `npx tsc --noEmit -p .`
- `npm run test:unit`

Không build. Không chạy stack. Không commit.

## Báo cáo

Diff tóm tắt và kết quả từng lệnh.
