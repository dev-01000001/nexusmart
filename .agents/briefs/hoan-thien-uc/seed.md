# Swarm `seed` — dọn sau review đợt dữ liệu chuẩn

Đọc trước `.agents/briefs/hoan-thien-uc/common.md`, `.agents/briefs/du-lieu-chuan/design.md` (thiết kế 3 lớp Nền / Trưng bày / Hoạt động).
Nguồn phát hiện: review độc lập `.runs/du-lieu-chuan/review.json` (trường `response`, đánh số theo mục 1.x–4.x bên dưới).
Đã sửa ở commit `978c314b`/`7ddd8934`: 1.1 (kiểm chủ shop trước khi duyệt), 1.3 (ghi file mật khẩu nguyên tử) — chỉ kiểm lại, không làm lại.

**Được sửa**: `tools/seed/**` (trừ `tools/seed/data/**` — chỉ đọc), `tools/catalog-gen/**`, `web/scripts/check-data.mjs` và test của nó,
`Makefile` (CHỈ target `demo-reset`).
**Cấm sửa**: mọi chỗ khác (`web/src/**`, `services/**`, `tests/**`, `tools/seed/data/**`).
Không chạy seed vào stack nào (manager chạy `nm-mac seed`/`demo-reset`). Chỉ chạy unit test của seed/catalog-gen và `npm run check:data`.

## Làm theo thứ tự (mỗi mục: bước 0 xác nhận còn lỗi)
1. **2.1 + 4.2** — `tools/seed/lib/activity.mjs` (≈484-525) và `seed.mjs` (≈3724, 3789, 4043): xoá nhánh `adminVoucherByCode` (STOREFRONT cấm voucher
   sàn — `services/order/internal/service/checkout.go:115-118`), xoá map khỏi chữ ký `seedActivity`; `voucher_code` không phải voucher SHOP của
   `orderSpec.shop_slug` ⇒ báo lỗi ngay, có tên đơn + mã.
2. **3.1** — đơn có trạng thái thật không khớp đích (vd watchdog 48 h huỷ) bị cộng `existing` im lặng (`activity.mjs` ≈567-847, `seed.mjs`
   ≈1667-1851): trước khi cộng thống kê/`continue`, kiểm `isOrderAtOrPastTarget`; lệch ⇒ in một dòng cảnh báo (mã đơn, đích, thực tế) và đếm vào
   `result.orders.mismatched`, in tổng cuối lượt. Cảnh báo, KHÔNG throw (dev chạy lại sau 48 h phải vẫn exit 0) — quyết định manager.
3. **2.3** — `tools/seed/lib/webhook.mjs:16-24` ký `X-Timestamp` một lần ngoài vòng thử lại 429 của `apiRequest` ⇒ chờ >300 s thì STALE. Ký lại
   header ở MỖI lần gửi (truyền hàm dựng header), giữ chữ ký theo cách hiện tại (`7ddd8934`: chỉ ký body).
4. **2.4** — lọc voucher `DELETED` khi nạp `existingByCode`/`voucherByCode` (`verticals.mjs` ≈487-556, `seed.mjs` ≈2866-2918); `POST` trả 409 ⇒
   tải lại danh sách để lấy id.
5. **2.2** — `web/scripts/check-data.mjs:988-996`: chỉ loại đơn `CANCELLED` khỏi tổng đặt theo SKU (ACCEPT_REFUND không hoàn kho —
   `services/order/internal/service/returns.go:369`). Chạy `cd web && npm run check:data`; dữ liệu hiện tại fail ⇒ DỪNG, báo manager (không sửa data).
6. **2.5** — `check-data.mjs`: kiểm độ dài/số lượng khớp backend (ảnh ≤ 20, tên ≤ 500, slug ≤ 200, sku_code ≤ 100, tiêu đề bộ sưu tập ≤ 120, slug bộ
   sưu tập ≤ 80, bình luận ≤ 2000 — xác nhận từng hằng số trong `services/product`/`gateway` trước khi dùng) và `email_local` khớp `/^[a-z0-9-]+$/`.
7. **3.5** — `tools/catalog-gen/internal/generator/generator.go:267` `SKUCode` trùng khi nạp bù (`--seed` đổi nhưng idx chạy lại từ 0): thêm thành phần
   từ seed vào mã (vd `CG-%s-%04X-%06d-%02d`), giữ ≤ 100 ký tự. Test Go: hai seed khác nhau không trùng `sku_code`; `TestEveryLeafHasArchetype` vẫn xanh.
8. **3.2** — `Makefile` target `demo-reset`: `docker compose up -d --build --wait`.
9. **3.4** — `tools/seed/fetch-images.mjs` (≈74-122, 153-172, 347-360): 4xx khác 429 ⇒ thất bại ngay trước khi kiểm content-type; lỗi vĩnh viễn
   (ảnh AI, 400, ffmpeg hỏng, ảnh quá nhỏ) không thử lại ở cả vòng trong lẫn hàng đợi ngoài; log đúng loại lỗi.
10. **3.3** — `seed.mjs` ≈860-963 `ensureUser`: chụp `listOtpMailIds(email)` trước register/resend rồi truyền vào `waitForOtp` (như
    `ensureBuyerPhoneVerified`); register 409 mà `findUserByEmail` vẫn null ⇒ ném lại lỗi 409 gốc.
11. **3.6** — `buildCatalogImagePool` (≈2991-2996) log cảnh báo khi bỏ khoá ảnh hỏng/thiếu; kiểm `verticalResult.failedShops` trước lớp hoạt động
    và in báo cáo shop bị bỏ trước khi `seedActivity` chạy.
12. **4.1** — gom helper trùng Y HỆT (`normalizeText`, `cleanPhone`, `stripImgPrefix`, `sleep`, `listAllAdminShops`, `listAllSellerProducts`,
    `pollOrderStatus`) vào `tools/seed/lib/common.mjs`; chỉ gom bản giống hệt hành vi (bản khác nhau ⇒ để nguyên, ghi báo cáo). Không gom
    `seedDemoOrders`/vòng đơn của `seedActivity` (4.3) ở đợt này. `check-data.mjs` thuộc web, không import từ `tools/`.
13. **1.2** — chỉ kiểm: `SEED_PROFILE=prod` có còn rơi về mật khẩu admin trong `.env`/mặc định dev không. Còn ⇒ chặn (bắt buộc từ `process.env`,
    từ chối tập mật khẩu dev mặc định) + test.

## Lệnh kiểm phải xanh trước khi báo xong (dán phần cuối output)
`cd tools/seed && node --test` (hoặc lệnh test có sẵn trong `package.json`), `cd tools/catalog-gen && gofmt -l . && go vet ./... && go test -count=1 ./...`,
`cd web && npx eslint scripts/check-data.mjs && npx prettier --check scripts/check-data.mjs && npm run check:data`.
