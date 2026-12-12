# T8 — L-27 (P1): `GET /api/v1/flash-sales` trả số lượt người mua đã dùng

Đọc `CHUNG.md` trước. Chủ dự án đã duyệt việc này là P1. Phiên 4 làm UI trang sản phẩm sau khi có API.

## Lỗi
Người mua đã dùng hết `per_user_limit` của một item Flash Sale, nhưng trang sản phẩm vẫn hiện giá Flash Sale. Backend chưa có API trả số lượt đã dùng.

## Được sửa
- `proto/nexusmart/promotion/v1/*.proto`: chỉ thêm trường mới. Sau đó chạy `make proto` ở gốc worktree.
- `services/promotion/**`
- `services/gateway/internal/router/handlers_promotion.go` và test
- `docs/contracts.md`: chỉ mục flash-sales
- Ghi chú cho phiên 4 trong báo cáo: tên trường JSON, có khi nào, ví dụ response.
- Không sửa `web/`.

## Yêu cầu
- Khi request có JWT người mua hợp lệ, mỗi item trả thêm `user_used_count` và `user_remaining`. `user_remaining` = `per_user_limit - used`, nhỏ nhất là 0; null hoặc bỏ trường khi không có giới hạn.
- Khi khách chưa đăng nhập thì không có hai trường này.
- Số liệu đọc từ promotion (Redis hoặc PG, tuỳ chỗ đang đếm `per_user_limit` khi giữ suất). **Không** đọc DB của service khác.
- Lấy đúng `user_id` từ claims đã xác minh, không nhận `user_id` client gửi.
- Gộp truy vấn cho cả danh sách, không N+1. Không làm chậm request của khách vãng lai.
- Test:
  - Người mua A đã dùng 2/2: `user_remaining = 0`.
  - Người mua B chưa dùng: `user_remaining = 2`.
  - Khách vãng lai: không có trường.
- Cập nhật `docs/contracts.md`.

Mã việc cho báo cáo: `t8-flash-count`.
