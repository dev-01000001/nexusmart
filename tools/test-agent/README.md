# Tài khoản thử `test_agent`

Script idempotent tạo 8 tài khoản `@test-agent.nexusmart.invalid` (1 người bán + cửa hàng «Cửa hàng Thử nghiệm» `thu-nghiem` gồm 6 sản phẩm đã duyệt, 2 người mua đã xác thực SĐT + địa chỉ Hà Nội, 5 nhân viên `admin/moderator/cskh/accountant/ops`). Không tạo `super_admin` vì `POST /api/v1/admin/staff` cấm vai này.

## Chạy local (stack đã `make up` + Mailpit + cache ảnh)
```bash
GATEWAY_URL=http://localhost:8080 MAILPIT_URL=http://localhost:8025 \
SITE_ROOT_DOMAIN=nexusmart.localhost SEED_IMAGE_DIR=tools/seed/.cache/images \
ADMIN_BOOTSTRAP_EMAIL=admin@nexusmart.local ADMIN_BOOTSTRAP_PASSWORD='...' \
TEST_AGENT_ACCOUNTS_FILE=/tmp/test-agent-accounts.json \
node --no-warnings=MODULE_TYPELESS_PACKAGE_JSON tools/test-agent/provision.mjs
```

## Chạy trên prod
```bash
bash tools/test-agent/provision-prod.sh <deployed-sha> <duong-dan-repo-chua-tools-test-agent>
```
Script khóa `.deploy.lock`, kiểm tra `FREEZE` + SHA + thư mục ảnh, sao lưu DB vào `~/nexusmart-prod-backups/pre-test-agent-1712`, tạm chuyển `notification` sang Mailpit rồi trả về bằng `trap`, ghi mật khẩu (0600) vào `~/nexusmart-prod/test-agent-accounts/accounts.json`.

## Dọn khi không còn cần dùng
- Tắt công khai & khóa tài khoản qua API (cần quyền `super_admin` + 1 quản trị khác cho duyệt khóa cửa hàng 2 người):
  1. Tạm khóa website: `POST /api/v1/admin/sites/{site_id}/suspend` (`{"suspend":true,"reason":"..."}`).
  2. Tạm khóa cửa hàng: `POST /api/v1/admin/shops/{shop_id}/suspend`, sau đó tài khoản khác duyệt `POST /api/v1/admin/approvals/shop/{id}/decide`.
  3. Khóa 8 tài khoản `@test-agent.nexusmart.invalid`: `PATCH /api/v1/admin/users/{id}/status` (`{"status":"LOCKED","reason":"..."}`).
- Xóa tệp mật khẩu trên máy chạy (`rm -f ~/nexusmart-prod/test-agent-accounts/accounts.json`) hoặc khôi phục bản sao lưu trong `~/nexusmart-prod-backups/pre-test-agent-1712/db` nếu muốn hoàn nguyên toàn bộ.
