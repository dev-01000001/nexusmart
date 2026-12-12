# T4 — L-01 (P1) test chat cũ, v-11 (P2) SSRF ảnh trong chat

Đọc `CHUNG.md` trước. Chỉ sửa trong `services/chat/`, gồm code và test.

## L-01
`TestChatIntegrationPostgresRedisAndTwoInstances` (`internal/integration/chat_integration_test.go:376`) đỏ trên main, báo "expected greeting auto-reply".

Commit b84650e2 đã cố ý đổi luật: chỉ chào khi mở hội thoại, tối đa 1 lần trong 24 giờ, và không chào nếu 24 giờ trước đã có trả lời tự động ngoài giờ hoặc theo từ khoá (`ClaimGreetingSlot`, migration 000005). Test vẫn chờ câu chào 10 giờ sau một trả lời ngoài giờ.

Sửa test theo luật mới:
- 10 giờ sau trả lời ngoài giờ: **không** có câu chào.
- Sau hơn 24 giờ không có trả lời tự động nào: có câu chào.

Giữ nguyên các kiểm tra khác của bài. Test này chạy bằng test-db, manager chạy.

## v-11
`internal/validator/image.go` (`ImageValidator`) có các lỗ:
- Không chặn NAT64 `64:ff9b::/96` và `64:ff9b:1::/48`, `198.18.0.0/15`, Teredo `2001::/32`, 6to4 `2002::/16`, `255.255.255.255/32`, `0.0.0.0/8`. Nhân tiện kiểm luôn `::ffff:0:0/96` và các dải dùng chung của IPv4.
- Host trong allowlist không giới hạn cổng.
- Thông báo lỗi để lộ IP và DNS nội bộ. Cần một câu lỗi chung cho mọi trường hợp bị chặn.

Bản tái hiện ở `~/security-audit-skill/nexusmart/run-1/NEEDS-VALIDATION.md`, tìm "ImageValidator".

Test bảng (table test):
- mỗi dải trên bị chặn;
- cổng khác 443 và 80 trên host allowlist bị chặn;
- lỗi trả về không chứa IP.

Mã việc cho báo cáo: `t4-chat`.
