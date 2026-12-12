# Brief: sửa lỗi upload mất byte do Next.js 15.5 không await finalize() body

Worktree riêng: `/Users/Apple/Document/nexusmart-fix-upload-body` (nhánh `fix/next-middleware-body-race`, tách từ `main` = 72e79e80). Chỉ làm trong worktree này. Không commit (manager commit).

## Triệu chứng

Trên prod, người dùng tải tệp giấy tờ xác minh ở form mở cửa hàng → "Không thể tải tệp giấy tờ lên lúc này. Vui lòng thử lại sau." (503 UNAVAILABLE từ BFF `web/src/app/api/seller/kyc-documents/route.ts`).

## Nguyên nhân gốc (manager đã xác minh, không cần điều tra lại)

- `web/src/middleware.ts` chạy `runtime: "nodejs"` và matcher bắt mọi `/api/**`.
- Next 15.5.29 (bản 15.x mới nhất) với middleware Node: `node_modules/next/dist/server/next-server.js` dòng ~1262 gọi `requestData.body.finalize();` trong `finally` **không `await`**. `cloneBodyStream()` (`next/dist/server/body-streams.js`) đã gắn listener `'data'` lên IncomingMessage gốc (flowing mode), nên route handler bắt đầu đọc `req.body` trước khi `finalize()` thay body bằng bản đệm → mất/xáo các chunk đầu. Body nhỏ (1 chunk) thường thoát; body vài trăm KB trở lên hỏng ngẫu nhiên.
- Bằng chứng: cùng trace_id, gateway trả `400 INVALID_ARGUMENT "failed to read document body"` (125 byte) và BFF log `bff_kyc_upload_gateway_unavailable` (undici `fetch` ném lỗi do số byte stream ≠ Content-Length). Gửi chunked thì gateway nhận được nhưng đầu tệp sai magic → 415.
- Thực nghiệm trên container audit: thêm `await` vào đúng dòng đó → 6/6 upload PNG 3,6 MB trả 201; gỡ ra → 2/3 trả 503.
- Next 16.5.1 đã sửa đúng chỗ này (`await requestData.body.finalize();`). Không nâng lên Next 16 (đổi lớn), không đổi middleware sang edge, không bỏ route upload khỏi matcher (mất cô lập host).
- Ảnh hưởng mọi route nhận body lớn: `seller/kyc-documents`, `seller/media` (ảnh sản phẩm), `me/media` (avatar, ảnh đánh giá/chat), `orders/[id]/evidence` (bằng chứng trả hàng), JSON lớn.

## Việc cần làm

1. `web/scripts/patch-next-middleware-body.mjs` (Node thuần, không thêm dependency):
   - Đọc `node_modules/next/dist/server/next-server.js` (đường dẫn tính theo thư mục `web/`, không theo cwd).
   - Nếu có đúng 1 lần `requestData.body.finalize();` không có `await` đứng trước → thay bằng `await requestData.body.finalize();`, giữ nguyên thụt lề.
   - Nếu đã có `await requestData.body.finalize();` và không còn bản chưa await → không làm gì, exit 0 (chạy lại an toàn).
   - Trường hợp khác (không tìm thấy, hoặc nhiều hơn 1 bản chưa await) → in lỗi rõ ràng, exit 1, để lần nâng Next sau thất bại ồn ào thay vì lặng lẽ mất bản vá.
   - Tách phần biến đổi chuỗi thành hàm export thuần để test được.
   - Comment `ponytail:` ghi: vá tạm lỗi Next 15.5 (finalize không await khi middleware Node), bỏ script khi lên Next ≥ 16.
2. `web/package.json`: thêm `"postinstall": "node scripts/patch-next-middleware-body.mjs"`. Cập nhật `package-lock.json` chỉ khi npm tự đổi (không thêm gói).
3. `web/Dockerfile`: COPY script vào đúng `./scripts/` TRƯỚC `RUN npm ci` (hiện chỉ copy `package.json` + lock ở dòng 8–9), để postinstall chạy được trong image. Kiểm tra mọi Dockerfile/CI/tool khác chạy `npm ci`/`npm install` trong `web/` (`.github/workflows/ci.yml`, `.agents/tools/snap-build.sh`, `.runs/*/snap-gate.sh` nếu có) có cần gì không; không thêm `--ignore-scripts`.
4. Test unit `web/scripts/patch-next-middleware-body.test.mjs` (đã nằm trong glob `npm run test:unit`):
   - hàm biến đổi: chuỗi chưa vá → vá đúng; chạy lần 2 không đổi; chuỗi không có dòng → báo lỗi; 2 bản chưa await → báo lỗi.
   - Next đang cài: `next-server.js` có `await requestData.body.finalize();` và không còn bản chưa await.
5. E2E web hồi quy (manager chạy, agy chỉ viết): thêm test vào `tests/e2e-web/` (file mới `25_upload_body_integrity.test.mjs`, theo pattern và helper trong `tests/e2e-web/lib/`, ví dụ `registerBuyer`):
   - Đăng ký buyer mới (chưa có shop), tải qua BFF `POST /api/seller/kyc-documents` một PNG hợp lệ ~3,5 MB (sinh trong test bằng `zlib`, nhiễu giả ngẫu nhiên có seed cố định, ≥ 1000×1000 để không nén nhỏ) 5 lần liên tiếp, mong đợi cả 5 lần `201` và `document.bytes > 0`. Giới hạn gateway: 10 lần/phút và 20 tệp thành công/24 giờ cho mỗi user, nên giữ ≤ 5 lần/user.
   - Kèm 1 lần gửi chunked (không Content-Length) nếu client của helper cho phép; không được thì bỏ.
6. `web/CLAUDE.md` mục "Lưu ý": một dòng về script vá và điều kiện bỏ.

## Phạm vi

- Được sửa: `web/scripts/patch-next-middleware-body.mjs`, `web/scripts/patch-next-middleware-body.test.mjs`, `web/package.json`, `web/package-lock.json` (nếu npm đổi), `web/Dockerfile`, `tests/e2e-web/25_upload_body_integrity.test.mjs`, `web/CLAUDE.md`, và file CI/tool ở bước 3 nếu thật sự cần.
- Cấm: mọi file khác, đặc biệt `web/src/**`, `services/**`. Không chạy `make up|seed|e2e|e2e-web`, không đụng container docker.

## Tiêu chí nghiệm thu (chạy trong `web/` của worktree, phải xanh)

```bash
npm ci                      # postinstall chạy, in thông báo đã vá
npm run postinstall         # chạy lại: exit 0, không đổi file
grep -c "await requestData.body.finalize();" node_modules/next/dist/server/next-server.js   # = 1
npm run lint && npm run format:check && npm run test:unit && npm run check:data
npm run build
grep -c "await requestData.body.finalize();" .next/standalone/node_modules/next/dist/server/next-server.js   # = 1 (bản standalone mà image chạy)
```

Hoàn nguyên `web/tsconfig.json` nếu build tự chèn dòng. Báo lại: danh sách file đã sửa, output các lệnh trên, phần chưa làm được.
