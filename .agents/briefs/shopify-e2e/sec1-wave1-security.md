# SEC1 — Rà bảo mật đợt 1 (CHỈ ĐỌC, chỉ ghi 1 file báo cáo)

Đọc trước: `AGENTS.md`, `.agents/briefs/shopify-e2e/common.md`, `services/payment/CLAUDE.md`, `web/CLAUDE.md`, `docs/contracts.md`.

Phạm vi: toàn bộ thay đổi đợt 1 đã push `git diff 5272380c..8424b225` (6 commit: payouts người bán + duyệt/từ chối của admin, giải ngân ký quỹ sớm,
tải ảnh qua SeaweedFS + phục vụ `/media/*`, luật URL ảnh sản phẩm + ảnh cũ, làm mới phiên F1/F1b, BFF route mới, compose seaweedfs). Đọc cả code
xung quanh mà diff gọi tới để đánh giá đúng (auth interceptor, `capabilities.json`, `GrpcAuth`, middleware Next.js, `tokens.ts`).

KHÔNG sửa file nào trong repo, KHÔNG chạy make/docker/test, KHÔNG gửi request tới stack. Chỉ dùng `git diff/log/show`, `rg`, đọc file.
Ghi DUY NHẤT `.runs/shopify-e2e/sec-wave1.md`.

## Câu hỏi bắt buộc trả lời (mỗi câu: kết luận + `file:dòng` + kịch bản khai thác cụ thể nếu có lỗi)
1. **Payout**: người bán A có rút được tiền/xem payout của cửa hàng B không (shop_id lấy từ claims đã xác minh?); số tiền âm/0/vượt số dư/tràn
   int64; hai request đồng thời có tạo 2 payout hoặc trừ số dư 2 lần không (unique partial index + transaction + khóa); duyệt/từ chối 2 lần,
   duyệt payout đã từ chối; capability admin đúng chưa, có phê duyệt 2 người không và có cần không; bút toán cân bằng; log có lộ số tài khoản.
2. **Giải ngân sớm** (`escrow.release`): ai gọi được, idempotent không, gọi trên đơn đã hoàn/đang tranh chấp/`held`/`awaiting_collection`, đơn
   MARKETPLACE nhiều cửa hàng, có ghi nhật ký hoạt động không.
3. **Tải ảnh**: kiểm loại tệp bằng nội dung hay chỉ đuôi/Content-Type client gửi; SVG/HTML/polyglot có lọt và được phục vụ cùng origin
   (`/media/*` trên host gốc và host site) ⇒ XSS lưu trữ; header `Content-Type`, `X-Content-Type-Options: nosniff`, `Content-Disposition`, CSP
   khi phục vụ; giới hạn kích thước ở gateway VÀ BFF (đọc hết body vào RAM?); path traversal / ký tự lạ trong key `GET /media/{key}`; có đọc được
   object ngoài prefix `shops/`; khóa S3/JWT SeaweedFS có hard-code/commit không; DoS (timeout 15s, số request).
4. **Luật URL ảnh sản phẩm**: vượt luật bằng `/media/shops/<cửa hàng khác>/...`, `..`, `%2e%2e`, `//evil`, `\`, query/fragment, chữ hoa, URL tuyệt
   đối; nhánh "ảnh cũ giữ nguyên" có cho chèn URL ngoài vào sản phẩm khác không.
5. **F1/F1b làm mới phiên**: `isAccessTokenStaleForUser` + `refreshStaleSessionCookiesOnce` + single-flight `rotateRefreshToken` có thể bị lợi
   dụng để nâng quyền, dùng lại refresh token, vòng lặp refresh, open redirect ở chuyển hướng sau đăng nhập theo vai trò.
6. **BFF route mới** (`web/src/app/api/seller/{media,payouts,...}`, admin payouts/escrow): kiểm origin/CSRF giống route cũ chưa, có chuyển tiếp
   header/body tùy ý tới gateway không, lỗi có lộ chi tiết nội bộ.
7. **Compose/secret**: biến môi trường mới có giá trị mặc định yếu dùng được ở production không; có secret thật trong git không.

## Định dạng báo cáo
Bảng: `ID | mức (Nghiêm trọng/Cao/Trung bình/Thấp/Thông tin) | file:dòng | lỗi | kịch bản khai thác | cách sửa ngắn`. Sau bảng: danh sách điều
đã kiểm và thấy AN TOÀN (1 dòng/mục, kèm `file:dòng`), để manager không phải kiểm lại. Chỉ báo lỗi có dẫn chứng code; nghi ngờ chưa chắc ghi
"cần xác minh" kèm cách xác minh bằng 1 lệnh curl/test. Báo cáo cuối: 10 dòng tóm tắt.
