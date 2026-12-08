# Swarm `be2` — sửa lỗi review commit thai: shipping, chat, search

Luật chung: `.agents/briefs/dem-0812/common.md`. Chi tiết từng lỗi (kịch bản, file:dòng): `.runs/dem-0812/review-thai.md`.

## Được sửa
`services/shipping/**`, `services/chat/internal/ticket/**`, `services/chat/internal/ws/**`, `services/chat/internal/hub/**`, `services/search/**`.
KHÔNG sửa `services/chat/cmd/**`, `services/chat/internal/validator/**` (swarm `plat`), các service khác, `docker-compose.yml`, `deploy/**`.

## Mục (theo thứ tự; bước 0 tự xác nhận lỗi bằng cách đọc code tới dòng)
1. (Cao) `services/shipping/internal/config/config.go:141-148` chỉ chặn `GHN_MODE`/`GHTK_MODE` rỗng hoặc `mock` ở production, còn
   `carrier/ghn.go:66-69`, `carrier/ghtk.go:107-110` ép mọi giá trị khác `sandbox` về `mock` ⇒ `GHN_MODE=live` chạy mock âm thầm. Sửa thành
   allowlist: production chỉ nhận chế độ adapter thật sự hỗ trợ (hiện `sandbox`); adapter gặp chế độ lạ thì báo lỗi khởi động thay vì về mock
   (dev vẫn mặc định mock khi rỗng). Test config + adapter.
2. (Vừa) Poller lease: `services/shipping/internal/service/shipping.go:1774` gọi `ClaimActiveShipmentsForPoll(..., pollStart, pollStart)` ⇒
   replica khác claim lại ngay vận đơn đang poll. Giữ cửa sổ thuê (ví dụ `staleBefore = pollStart - interval` hoặc ghi `last_polled_at` = hết
   hạn thuê). Test store/service (PG test theo mẫu, tự skip khi thiếu DB).
3. (Vừa) Chat: `services/chat/internal/ticket/ticket.go:166-198` `Redeem()` không kiểm `ExpiresAt` của JWT gốc; `ws/handler.go` chỉ
   `checkSessionValid` ở frame `send`, bỏ `sync` và `read`. Sửa cả hai. Test.
4. (Vừa) Search: `services/search/queries/search.sql:126-131` `UpsertSuspendedShop` ghi đè `SUSPENDED` không tăng/so `status_version` ⇒ event cũ
   tới trễ làm shop đã mở lại biến mất vĩnh viễn (`indexer.go:963-968,1050-1063`, `batch.go:273-281`). Sửa SQL (chỉ khi chưa có version, hoặc
   dùng `SeedSuspendedShopIfMissing`), `cd services/search && sqlc generate`, test.
5. (Thấp) Chat presence đổi SET→ZSET giữ nguyên tên khoá (`hub.go:36-39,280-291,333-339`) ⇒ `WRONGTYPE` khi nâng cấp cuốn chiếu: đổi tiền tố
   khoá (`chat:presence:v2:`). Test.

## Kiểm trước khi báo xong
Mỗi module: `gofmt -l <file>`, `golangci-lint run -c ../../.golangci.yml ./...`, `go test -count=1 -race ./<gói đã sửa>/...`.
