# CHẠY TIẾP 11/12/2026 — đọc trước, ghi đè chỗ lệch trong brief bên dưới

- Repo đã chuyển từ pve2 (Linux) sang Mac: `/Users/Apple/Document/nexusmart`, macOS arm64, userland BSD (`sed -i ''`, không có `timeout`,
  không `cp --parents`). Không còn `nm-mac`. Go 1.22.2 ở `~/.local/bin`, cargo ở `~/.cargo/bin` (wrapper agy đã đặt PATH).
- HEAD hiện tại `ac406bfd` (đã có `ct` 03cb1c54 — proto, gen/go, contracts, allowlist, capabilities; `chat` 71095476; `user` ac406bfd;
  `wq` 76be8b35). Working tree còn thay đổi chưa commit của các swarm khác ngoài thư mục của bạn: không đụng, không đánh giá.
- Lần chạy trước của swarm này (09/12) bị NGẮT GIỮA CHỪNG (máy tắt, không có báo cáo). Phần làm dở nằm sẵn trong working tree, trong đúng
  thư mục bạn được sửa; có thể có file viết dở chưa biên dịch.
- **Bước 0 mới** (trước bước 0 của từng mục): `git status --short -- <thư mục được sửa>` + `git diff -- <thư mục được sửa>`, đọc hết;
  build module (`go build ./... && go vet ./...` hoặc `cargo build --tests`) rồi chạy test các gói đã đổi. Sau đó ghi cho từng mục của brief:
  ĐÃ XONG / DỞ / CHƯA (file:dòng). Làm nốt DỞ rồi CHƯA, theo thứ tự brief. Phần đã có mà đúng thì giữ; sai thì sửa tối thiểu, không viết lại.
- Lần trước phiên agy chết khi một lệnh bị đẩy xuống nền ("root agent idle; waiting for background task"). Mọi lệnh chạy foreground, xong
  trong ~2 phút: test đúng gói/đúng tên. Không chạy lệnh watch/server/lệnh treo chờ stdin.
- Báo cáo cuối theo mẫu `common.md`, mỗi mục ghi thêm trạng thái lúc vào (xong/dở/chưa).

---
