# A1 — việc tiếp 2 (sau lượt a1-followup)

KHÔNG commit, không docker/nm-mac/cargo. Chỉ sửa đúng các file dưới.

1. **Nháy JWKS trong file env**: `make seed` (và script khác) chạy `set -a; source .env`. Bash bỏ mất nháy kép của JSON không bọc nháy
   (`USER_JWT_PUBLIC_JWKS={"keys":...}` → `{keys:...}`). Bọc giá trị JWKS bằng nháy đơn (`USER_JWT_PUBLIC_JWKS='{"keys":[...]}'`) —
   docker compose đọc nháy đơn là chuỗi nguyên văn, bash cũng vậy. Sửa ở:
   - `.env.example` (`USER_JWT_PUBLIC_JWKS`, `SERVICE_PUBLIC_JWKS`);
   - `tools/keys/gen-jwt-keys.sh` (dòng in `USER_JWT_PUBLIC_JWKS=` và `SERVICE_PUBLIC_JWKS=`);
   - `deploy/k8s/create-secrets.sh` / `deploy/k8s/README.md` nếu có ví dụ tương tự (kiểm, sửa nếu cần).
   Kiểm: `bash tools/keys/gen-jwt-keys.sh > /tmp/k.env && bash -c 'set -a; source /tmp/k.env; python3 -c "import os,json;json.loads(os.environ[\"USER_JWT_PUBLIC_JWKS\"]);json.loads(os.environ[\"SERVICE_PUBLIC_JWKS\"]);print(\"ok\")"'; rm /tmp/k.env`
   và tương tự với `.env.example`.
2. **Skill còn tả HS256** (`.claude/skills/`, `.agents/skills/` là symlink tới đó):
   - `add-rpc/SKILL.md` dòng ~44: map `internalRPCs` giờ là `map[string][]string` (method → danh sách service được gọi bằng token
     service; `nil` = chỉ JWT người dùng, cấm anonymous và mọi token service). Ghi đúng cách thêm RPC + test ở `grpc_trust_test.go`.
   - `new-service/SKILL.md` dòng ~29: khởi tạo `auth.NewUserVerifier(USER_JWT_PUBLIC_JWKS, allowDev)` và, nếu service gọi RPC nội bộ,
     `auth.NewServiceManager("<tên>-service", SERVICE_JWT_PRIVATE_KEY, SERVICE_PUBLIC_JWKS, auth.ServiceTokenTTL, allowDev)`
     (nếu chỉ nhận thì `NewServiceVerifier`); `allowDev = auth.ParseAllowDevKeys(ALLOW_DEV_KEYS)`; thêm khoá service mới vào
     `tools/keys/gen-jwt-keys.sh`, `SERVICE_PUBLIC_JWKS`, compose (`${<TÊN>_SERVICE_JWT_PRIVATE_KEY:?...}`), `.env.example`,
     `deploy/k8s/create-secrets.sh`, và `devPublicKeyXs` trong `pkg/common/auth/jwks.go` nếu thêm khoá dev. Đối chiếu code thật trước khi viết.
   - `checkout-saga/SKILL.md` dòng ~69 và ~76: ký bằng `SERVICE_JWT_PRIVATE_KEY` của order (kid `order-service`); danh sách
     `internalRPCs` thì chép đúng từ `pkg/common/auth/auth.go` hiện tại (gồm danh sách service), bỏ dạng `true/false`.
   - `rg -n 'JWT_SECRET|SERVICE_JWT_SECRET' .claude .agents/skills AGENTS.md docs` → chỉ còn chỗ nói về lịch sử/nâng cấp (nếu có), báo lại từng dòng còn lại.

Báo cáo: file đổi, output kiểm, dòng rg còn lại.
