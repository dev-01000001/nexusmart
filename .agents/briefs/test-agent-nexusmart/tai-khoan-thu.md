# Brief: script tạo tài khoản thử trên prod cho test_agent (17/12/2026)

Chủ dự án đã duyệt: tạo tài khoản thử trên prod `nexusmartai.store` để bộ thử test_agent (agy chạy trình duyệt) test lại toàn bộ nền tảng.
Em VIẾT script và test unit. Em KHÔNG chạy script lên prod, KHÔNG ssh, KHÔNG `docker`/`make up|seed`. Manager chạy thử trên stack local rồi chạy prod.

## Cần tạo (idempotent: chạy lại thì bỏ qua cái đã có, không nhân đôi)
Email đều ở miền `test-agent.nexusmart.invalid` (như người bán mẫu `@shop-mau.nexusmart.invalid`).
1. Người bán `seller@test-agent.nexusmart.invalid` + cửa hàng «Cửa hàng Thử nghiệm», subdomain `thu-nghiem` (website `https://thu-nghiem.nexusmartai.store`).
   Cửa hàng phải ở trạng thái mua được như 24 cửa hàng mẫu: hồ sơ được duyệt, website xuất bản, địa chỉ kho, vận chuyển bật, COD dùng được.
   6 sản phẩm đã duyệt, còn hàng (tồn 500 mỗi SKU), giá số nguyên VND; 2 sản phẩm có biến thể màu + cỡ; ảnh lấy từ cache ảnh seed
   (`SEED_IMAGE_DIR`, trên prod là `~/nexusmart-prod/seed-cache/images`, thư mục con theo ngành: `apparel`, `bep-nho`, …).
   Tên sản phẩm rõ là hàng thử, ví dụ «Áo thun thử nghiệm».
2. Hai người mua `buyer1@…`, `buyer2@…`: đã xác minh số điện thoại (OTP điện thoại cũng đi qua thư, xem `tools/seed/seed.mjs` quanh dòng 1420),
   có địa chỉ mặc định ở Hà Nội, đủ điều kiện đặt COD.
3. Nhân viên do siêu quản trị bootstrap tạo qua API tạo nhân viên của Trang quản trị (tìm route trong `services/gateway` + `web/src/app/api`,
   vai lấy từ `pkg/common/auth/capabilities.json`): `admin`, `moderator`, `cskh`, `accountant`, `ops`, email `<vai>@test-agent.nexusmart.invalid`.
   Đặt mật khẩu qua liên kết trong thư (Mailpit). Nếu API cho tạo thêm `super_admin` thì tạo `super-admin@…`; không cho thì bỏ, ghi lý do.

## Mật khẩu (bắt buộc)
- Script tự sinh mật khẩu ngẫu nhiên đủ luật mật khẩu của `services/user` (crypto, ≥ 20 ký tự), ghi vào tệp JSON
  `TEST_AGENT_ACCOUNTS_FILE` (quyền 0600) dạng `[{"vai":"Người bán","role":"seller","email":…,"password":…,"login":"https://nexusmartai.store/login"}, …]`
  (người mua: `login` = `https://thu-nghiem.nexusmartai.store/login`). Có sẵn trong tệp thì dùng lại, không đổi.
- Tuyệt đối không in mật khẩu, OTP, token, liên kết đặt mật khẩu ra stdout/stderr/log. Log chỉ ghi email + "created/existing".

## Dùng lại, đừng viết lại
`tools/seed/seed.mjs` đã có: gọi Gateway REST, đăng ký + OTP qua Mailpit (`waitForOtp`), xác minh điện thoại, đăng nhập, tạo cửa hàng,
site, sản phẩm, ảnh (`tools/seed/lib/media.mjs`), duyệt bằng admin bootstrap, tìm user `/api/v1/admin/users`. Import hàm export sẵn từ đó.
Nếu hàm cần dùng chưa export thì export thêm (sửa tối thiểu, `tools/seed` test vẫn xanh). Không chép nguyên khối code.

## Ra
- `tools/test-agent/provision.mjs` (đọc env: `GATEWAY_URL`, `MAILPIT_URL`, `SITE_ROOT_DOMAIN`, `ADMIN_BOOTSTRAP_EMAIL`, `ADMIN_BOOTSTRAP_PASSWORD`,
  `SEED_IMAGE_DIR`, `TEST_AGENT_ACCOUNTS_FILE`, `TEST_AGENT_SUBDOMAIN` mặc định `thu-nghiem`). In tóm tắt cuối: mỗi tài khoản email + vai + created/existing,
  shop id, subdomain, số sản phẩm đã duyệt.
- `tools/test-agent/provision.test.mjs`: `node --test`, giả lập api (như `tools/seed/seed.test.mjs`), kiểm: idempotent (chạy 2 lần không tạo trùng),
  không log mật khẩu (bắt stdout/stderr, assert không chứa mật khẩu), tệp ghi quyền 0600.
- `tools/test-agent/provision-prod.sh`: bản chạy trên máy prod, chép khung `.agents/briefs/test-agent-nexusmart/mau-seed-prod-1612.sh`
  (khoá `.deploy.lock`, dừng nếu có FREEZE, kiểm sha, backup DB vào `~/nexusmart-prod-backups/pre-test-agent-1712`, chuyển notification sang
  Mailpit trong lúc chạy rồi LUÔN trả về bằng trap, chạy `node:24-alpine` trên network `nexusmart-prod_default` với `tools/seed` + `tools/test-agent`
  mount ro, tệp tài khoản ở `~/nexusmart-prod/test-agent-accounts/accounts.json`). Bỏ kiểm cache ảnh ≥ 2483 tệp, thay bằng kiểm thư mục ảnh có tệp.
  Tham số 1 = sha đang chạy, tham số 2 = đường dẫn repo chứa `tools/test-agent` (vì prod `src` chưa có thư mục này).
- `tools/test-agent/README.md` ≤ 30 dòng: chạy local, chạy prod, dọn (xoá tài khoản/cửa hàng thử thế nào nếu cần).

## Kiểm trước khi báo xong
`node --test tools/test-agent/ tools/seed/` xanh; `npx prettier --check tools/test-agent` nếu repo có prettier cho tools (không có thì bỏ);
`bash -n tools/test-agent/provision-prod.sh`; `shellcheck` nếu có. Commit message tiếng Anh nhưng KHÔNG commit (manager commit).
Báo cuối ≤ 20 dòng: tệp đã viết, route API đã dùng cho từng bước, chỗ chưa chắc (ví dụ route tạo nhân viên, luật mật khẩu), lệnh test và kết quả.
