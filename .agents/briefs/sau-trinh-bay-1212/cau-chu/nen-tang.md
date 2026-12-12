# Swarm `nen-tang`: chữ trên trang nền tảng và form xác thực

Đọc `common.md` cùng thư mục trước. Cách viết câu: `docs/research/cau-chu/giong-van.md` (§1 xưng hô, §2b văn giới thiệu nền tảng, §3 nút, §8 số và viết tắt).

## Được sửa

- `web/src/app/(shop)/**` (trang chủ nền tảng, giới thiệu, trợ giúp, danh sách cửa hàng, đăng nhập, đăng ký, quên và đặt lại mật khẩu)
- `web/src/features/platform/**`, gồm `platform.test.mjs`
- `web/src/features/account/AuthForms.tsx`: **chỉ chữ**, cộng đúng một thay đổi logic nhỏ ghi ở dưới. File này dùng chung cho host gốc và website cửa hàng, nên không đổi luồng hay API.

**Không** sửa `web/src/app/(site)/**`, `web/src/features/site/**`, `web/src/components/**`, `web/src/styles/**` và BFF route.

## Việc cần làm

### C5: văn giới thiệu nền tảng

- Bỏ cặp câu khẩu hiệu kiểu "X. Không cần Y.": `PlatformHome.tsx:274-276` ("Một nền tảng vận hành trọn vẹn. / Không cần tích hợp rời rạc."), `:742` ("Không cần lập trình."), và mọi chỗ cùng kiểu trong `features/platform` và `(shop)`. Viết lại thành câu nói việc cụ thể NexusMart làm, dựa trên tính năng có thật trong app. Không hứa điều app không có. Câu mẫu đúng giọng: "Khách hàng thấy phí vận chuyển ngay khi nhập địa chỉ." (`:524`).
- `:971` "trừ suất tức thời" là chữ nội bộ. Viết lại cho chủ cửa hàng hiểu, ví dụ "Số lượng Flash Sale và mã giảm giá được trừ ngay khi khách đặt hàng, không bán quá số lượng".
- `:524` "In nhãn" đổi thành "In vận đơn".
- `PlatformHome.tsx:61-64` "P. Hoàn Kiếm"… đổi thành "Phường Hoàn Kiếm"…
- `PlatformGlobe.tsx:135,138,148,151`: chữ gõ hoa cứng ("34 TỈNH THÀNH", "COD VÀ VIETQR"…) đổi thành viết hoa đầu câu ("34 tỉnh thành", "COD và VietQR"…). Class CSS `uppercase` giữ nguyên, nên giao diện trông như cũ.
- "size", "Size" trong câu đổi thành "kích cỡ"/"cỡ" (`PlatformHome.tsx:236,259,350,889,895`, `showcaseTemplates.ts:55`). Tên sản phẩm mẫu và thông số vải (ví dụ "Dry-Fit 145gsm", "cotton pique") là dữ liệu mẫu: chỉ đổi khi nó nằm trong câu thoại, không đổi tên sản phẩm. `showcaseTemplates.ts:42` `label: "Maison"`: nếu đây là tên riêng của mẫu giao diện, dùng đúng tên ở nơi khác (`rg` để kiểm) thì giữ; nếu chỉ là nhãn nhóm thì đổi sang tiếng Việt.
- `(shop)/(public)/help/page.tsx:94` "Danh sách cửa hàng" giữa câu đổi thành "danh sách cửa hàng".
- `features/platform/auth/PlatformAuthFrame.tsx:111` nhãn "Vai trò sử dụng" đổi thành nhãn dễ hiểu (ví dụ "Bạn đăng nhập với vai trò"). `:35` phụ đề đăng ký ghép hai ý rời: viết lại một ý, nói lợi ích mở cửa hàng.
- Rà hết chữ còn lại trong phạm vi theo glossary (đã bổ sung 12/12) và `giong-van.md`. Danh sách vị trí tham khảo: `docs/research/cau-chu/kiem-ke-chu.md` §B.1 và §C.1, chỉ các dòng thuộc `(shop)` và `features/platform`.

### Form xác thực (`AuthForms.tsx`)

- `:215`: form **đăng nhập** đang kiểm "Mật khẩu cần tối thiểu 6 ký tự.", trong khi lúc đăng ký đòi 8. Đây là thay đổi logic duy nhất được phép: ở form đăng nhập chỉ kiểm mật khẩu không được để trống, câu "Vui lòng nhập mật khẩu." Server sẽ trả lỗi nếu sai.
- `:957` nhãn "Mật khẩu (≥ 8 ký tự)" đổi thành "Mật khẩu (ít nhất 8 ký tự)".
- `:1165-1166` "…chúng tôi đã gửi liên kết…" đổi thành "…hệ thống đã gửi liên kết…".
- Bước nhập mã OTP khi mở từ nút "Nhập mã xác thực email" ở trang đăng nhập: hiện tiêu đề là "Tạo tài khoản" và câu "Mã … đang được gửi tới …", dù lúc đó không có mã nào vừa được gửi. Sửa **chữ** sao cho khi vào từ trang đăng nhập thì tiêu đề là "Xác thực email" và câu nói "Nhập mã 6 chữ số đã gửi tới <email>", kèm hướng dẫn gửi lại mã nếu chưa nhận được. Dùng state có sẵn để phân biệt hai trường hợp; không thêm request mới. Không phân biệt được bằng state có sẵn thì dùng một câu đúng cho cả hai trường hợp và ghi vào báo cáo.
- Rà các chuỗi còn lại trong file theo `giong-van.md` §1, §4: xưng "bạn", không "chúng tôi", câu báo lỗi có bước tiếp theo.

## Kiểm (chạy trong `web/`)

```bash
cd web
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/platform/platform.test.mjs
npx eslint <các file đã sửa>
npx prettier --check <các file đã sửa>
```

Test hoặc e2e-web nào đang tìm một câu bạn đổi: `rg` trong `web/src` và `tests/e2e-web`. Test trong `web/src/features/platform` thì cập nhật; test ở `tests/e2e-web` (thuộc phiên 6) thì **không** sửa, ghi vào báo cáo kèm cụm chữ mới.
