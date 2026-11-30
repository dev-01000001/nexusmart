# Brief: MCP Postgres chỉ đọc — stdio sang SSE dùng chung

Việc nhỏ, làm một mình: không agent con, không swarm, không `git add`/`commit`, không `make up`/`down`, không chạy docker.

## Vì sao

`.mcp.json` đang khai 7 server `pg-*` dạng stdio: `docker run -i --rm --network=host … crystaldba/postgres-mcp`. Khi phiên
Claude Code tắt hoặc MCP bị ngắt, tiến trình `docker` CLI chết nhưng container vẫn chạy (Python là PID 1, không nhận tín hiệu).
Ngày 2026-11-30 máy dev có 33 container như vậy, ăn ~3,6 GB RAM + swap; mỗi lần mở phiên mới lại rò thêm 5–7 cái.

Cách sửa (đã chạy ổn ở một repo khác trên cùng máy): mỗi DB một container **SSE chạy nền, dùng chung cho mọi phiên**; `.mcp.json`
chỉ trỏ URL. SSE phục vụ nhiều client song song nên không còn ràng buộc 1 container/phiên, và hết rò.

## File được sửa (chỉ ba file này)

1. `scripts/mcp-pg-up.sh` — MỚI, `chmod +x`.
2. `.mcp.json` — viết lại.
3. `README.md` — chỉ mục 3 của phần thiết lập Claude Code (dòng bắt đầu `3. MCP Postgres chỉ đọc (`.mcp.json`)`).

Cấm sửa file khác (kể cả `docker-compose.yml`, `Makefile`, `.env*`, `.claude/`).

## 1. `scripts/mcp-pg-up.sh`

Bash, `set -euo pipefail`, comment tiếng Việt ngắn nói *vì sao* (lý do rò ở trên), không giải thích lại code.

- 7 DB và cổng cố định — phải khớp `.mcp.json`:
  `user_db` 8101, `product_db` 8102, `promotion_db` 8103, `order_db` 8104, `payment_db` 8105, `shipping_db` 8106,
  `notification_db` 8107. Tên server MCP tương ứng: `pg-user`, `pg-product`, `pg-promotion`, `pg-order`, `pg-payment`,
  `pg-shipping`, `pg-notification`.
- Tên container: `nexusmart-mcp-pg-<tên-ngắn>` (vd `nexusmart-mcp-pg-user`). Script **chỉ** đụng 7 tên này. Tuyệt đối không
  xoá/dừng container nào khác (máy có container `mcp-pg-*` của dự án khác và nhiều container khác).
- Chuỗi kết nối: `postgresql://USER:PASSWORD@127.0.0.1:PORT/<db>`.
  - Lấy `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_PORT` theo thứ tự ưu tiên: biến môi trường của shell → dòng `KEY=value`
    trong `.env` ở gốc repo (nếu có) → mặc định của `docker-compose.yml` (`nexusmart`, `nexusmart_dev_password`, `5432`).
  - **Đọc `.env` bằng cách lọc đúng 3 khoá đó** (grep/sed, bỏ ngoặc kép bao quanh nếu có). **Không `source`/`.` file `.env`.**
  - **Bỏ qua `POSTGRES_HOST`** dù `.env` có: trong `.env` nó là `postgres` (tên service compose), container mạng host không
    phân giải được. Host luôn là `127.0.0.1`.
- Lệnh chạy mỗi container:
  ```
  docker run -d --name nexusmart-mcp-pg-<x> --restart unless-stopped --network=host \
    -e DATABASE_URI="<dsn>" crystaldba/postgres-mcp \
    --access-mode=restricted --transport=sse --sse-host=127.0.0.1 --sse-port=<cổng>
  ```
  **`--sse-host=127.0.0.1` là bắt buộc.** Với `--network=host`, `0.0.0.0` sẽ mở quyền đọc mọi DB ra LAN/Tailscale.
- Chạy lại vô hại (idempotent): container đang chạy với đúng image, đúng `DATABASE_URI` và đúng tham số thì in
  `  = <tên> đã chạy trên :<cổng>` và để yên. Lệch (chưa có, đã dừng, đổi cổng/mật khẩu) thì `docker rm -f <đúng tên đó>` rồi chạy lại.
  So sánh bằng `docker inspect` (Config.Image, Config.Env chứa `DATABASE_URI=…`, Config.Cmd/Args).
- Chờ sẵn sàng bằng **log**, không bằng curl (endpoint `/sse` giữ kết nối mở mãi nên curl luôn timeout):
  vòng tối đa ~20 s (40 × 0,5 s) chờ `docker logs` có `Application startup complete`; container chết thì thoát vòng sớm.
  Sau đó có `Successfully connected to database` → in `  + <tên> nghe trên 127.0.0.1:<cổng>, đã nối DB`; không có → in cảnh báo
  ra stderr kèm gợi ý `docker logs <tên>` và đặt mã thoát 1 (vẫn chạy tiếp các DB khác).
- Không in mật khẩu ra màn hình.
- Không tham số = cả 7; có tham số thì chỉ các tên ngắn được nêu (vd `scripts/mcp-pg-up.sh user order`); tên lạ → báo lỗi.
- Kiểm tra docker daemon trước (`docker info >/dev/null`), lỗi thì báo rõ và thoát 1.

## 2. `.mcp.json`

Giữ nguyên 7 tên server (để phê duyệt cũ của người dùng còn hiệu lực), mỗi mục chỉ còn:

```json
"pg-user": { "type": "sse", "url": "http://127.0.0.1:8101/sse" }
```

Bỏ hẳn `command`, `args`, `env`, `DATABASE_URI` (file này có trong git; bỏ luôn chuỗi kết nối). JSON hợp lệ, thụt 2 dấu cách.

## 3. `README.md` mục 3

Thay nội dung mục 3 bằng ý: MCP Postgres chỉ đọc (`.mcp.json`) cần Docker; sau `make up`, chạy **một lần**
`scripts/mcp-pg-up.sh` để dựng 7 server SSE dùng chung (cổng 127.0.0.1:8101–8107, tự chạy lại khi khởi động máy); chạy lại
khi đổi `POSTGRES_PORT`/mật khẩu. Lần đầu mở, Claude Code hỏi duyệt 7 server (`pg-user` … `pg-notification`).
Giữ văn phong ngắn như các mục bên cạnh. Không sửa mục khác.

## Kiểm tra trước khi báo xong (không chạy docker)

- `bash -n scripts/mcp-pg-up.sh` sạch; `shellcheck scripts/mcp-pg-up.sh` nếu máy có.
- `python3 -m json.tool .mcp.json >/dev/null` sạch.
- `git diff --stat` chỉ có `.mcp.json`, `README.md`; `git status --short` có thêm `scripts/mcp-pg-up.sh` mới.

## Báo cáo

Liệt kê file đã sửa, kết quả từng lệnh kiểm, và chỗ nào brief chưa rõ mà bạn đã tự quyết.
