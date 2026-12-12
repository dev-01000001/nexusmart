# T7 — Bảo mật nhóm A: v-17 (P1) `auth/handoff` đổi access token lấy phiên 7 ngày

Đọc `CHUNG.md` trước. Bản tái hiện ở `~/security-audit-skill/nexusmart/run-1/NEEDS-VALIDATION.md`, tìm "Login handoff".

## Được sửa
- `services/user/internal/service/google_oauth.go` và các file handoff trong `services/user/internal/` (server, service, store Redis của handoff), cùng test.
- **Không sửa** phần site của `services/user` (`sites.go` và các file liên quan): đó là phần của phiên 1.
- Không sửa `proto/` trừ khi không còn cách nào khác. Nếu phải sửa thì dừng lại và báo trước.

## Lỗi
`POST /api/v1/auth/handoff` (`CreateLoginHandoff`) có các vấn đề:
- Chỉ cần access token 15 phút. Không kiểm phiên DB còn sống, không gắn với phiên gốc.
- Bản ghi Redis chỉ có `user_id` và `target_host`.
- `POST /api/v1/auth/handoff/redeem` (công khai) tiêu mã rồi gọi `waitPastRevokedBefore`, rồi cấp một phiên refresh **7 ngày** mới.

Hậu quả:
- Ai lấy được access token là có phiên 7 ngày.
- "Đăng xuất mọi nơi" (`revoked_before`) không chặn được, vì token mới được ký sau mốc thu hồi.

## Yêu cầu
Tìm cách sửa nhỏ nhất, giải thích trong báo cáo. Gợi ý:
- Lưu `iat` và session id (nếu claims có) của access token vào bản ghi handoff.
- Lúc redeem, từ chối nếu `revoked_before` của user lớn hơn hoặc bằng `iat` đã lưu, hoặc nếu phiên gốc đã bị thu hồi hay hết hạn.
- Phiên mới không được sống lâu hơn phiên gốc còn lại, nếu xác định được.
- Không phá luồng đăng nhập Google qua nhiều host đang chạy: e2e `22_account_security_test.go` và các bài handoff trong `tests/e2e` phải còn đúng. Đọc các bài này để biết hành vi đang được kiểm.

Test:
- Đăng xuất mọi nơi sau khi tạo mã thì redeem bị từ chối.
- Phiên gốc đã thu hồi thì bị từ chối.
- Luồng bình thường vẫn chạy.

Mã việc cho báo cáo: `t7-handoff`.
