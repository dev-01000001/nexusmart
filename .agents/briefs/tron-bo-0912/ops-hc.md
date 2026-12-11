# Swarm `ops-hc` — health-check production (09/12)

Đọc trước `.agents/briefs/tron-bo-0912/common.md` (luật chung).

## Vì sao
Production `nexusmartai.store` chạy bằng docker compose trên chính máy này (`~/nexusmart-prod/src`, project `nexusmart-prod`, Cloudflare Tunnel).
05/12 21:24 VM tắt đột ngột, container `seaweedfs` không tự lên, `gateway` crash-loop 7687 lần (`ensure media bucket`) ⇒ toàn bộ API chết
3,5 ngày; trang chủ vẫn trả 200 nên không ai biết. Cần một health-check chạy định kỳ trên máy này, báo khi hỏng và khi hồi phục.
Giới hạn đã biết (ghi vào README): check chạy trên chính máy prod nên KHÔNG phát hiện được khi cả máy tắt — cần probe bên ngoài (việc của chủ dự án).

## Được sửa
Chỉ tạo/sửa trong `tools/healthcheck/**` (thư mục mới). Không sửa gì khác.

## CẤM (secret thật)
- KHÔNG đọc, `cat`, `grep`, `ls`, mở bất kỳ file nào dưới `~/nexusmart-prod/` (có `.env` chứa mật khẩu thật). KHÔNG chạy bất kỳ lệnh `docker`
  hay `systemctl` nào. Manager tự chạy thử trên prod.
- Trong code: lấy `RestartCount`/trạng thái bằng `docker inspect -f '{{.RestartCount}} {{.State.Status}}'` (định dạng hẹp) — tuyệt đối không
  gọi `docker inspect` không có `-f` (in cả biến môi trường chứa secret).

## Việc
1. `tools/healthcheck/prod_healthcheck.py` — Python 3 chỉ dùng thư viện chuẩn (không thêm phụ thuộc). Chạy một lượt rồi thoát; mã thoát 0 = khoẻ,
   1 = có lỗi. Tham số: `--base-url` (mặc định `https://nexusmartai.store`), `--compose-dir` (mặc định `~/nexusmart-prod/src`),
   `--env-file` (mặc định `<compose-dir>/.env`, chỉ đọc các khoá `SMTP_*` và `HEALTHCHECK_*`), `--state-file`
   (mặc định `~/.local/state/nm-prod-healthcheck.json`), `--min-free-gib` (mặc định 10), `--dry-run` (không gửi thư).
   Các phép kiểm (mỗi phép một hàm, trả danh sách lỗi dạng chữ ngắn):
   a. HTTP ngoài: `GET <base-url>/` phải 200. Thêm ít nhất một URL công khai mà **chắc chắn đi qua BFF → gateway → service** và trả mã khác 2xx
      (hoặc thân rỗng/lỗi phân biệt được) khi gateway chết. Tự tìm trong `web/src/app/api/**` (route GET công khai, không cần cookie) hoặc trang
      server-render gọi gateway; ghi rõ trong README route đã chọn và bằng chứng `file:dòng` rằng nó gọi gateway và lỗi thì trả gì. Timeout 15 s, 1 lần thử lại.
   b. Docker cục bộ: `docker compose -p nexusmart-prod ps -a --format json` (chạy trong `--compose-dir`): service nào không `running`, hoặc health
      `unhealthy`, hoặc `RestartCount` (lấy bằng `docker inspect`) tăng so với lần chạy trước (lưu trong state file) ⇒ lỗi. Bỏ qua service thuộc
      profile không bật (chỉ xét container đã được tạo).
   c. Đĩa: dung lượng trống của phân vùng chứa `--compose-dir` < `--min-free-gib` ⇒ lỗi (SeaweedFS ngừng nhận upload khi trống < ~3,4 GiB).
2. Cảnh báo: chỉ gửi khi đổi trạng thái (khoẻ→hỏng, hỏng→khoẻ) và nhắc lại mỗi 6 giờ khi vẫn hỏng. Gửi email qua SMTP bằng `smtplib`
   (STARTTLS nếu cổng 587, SSL nếu 465) với `SMTP_HOST/PORT/USERNAME/PASSWORD/FROM` từ env file; người nhận `HEALTHCHECK_ALERT_TO`
   (nhiều địa chỉ cách nhau dấu phẩy). Chưa đặt người nhận ⇒ chỉ in `ALERT (chưa cấu hình người nhận): …` ra stdout. Tiêu đề tiếng Việt ngắn
   (`[nexusmart prod] HỎNG: …` / `[nexusmart prod] Đã hồi phục`), thân liệt kê lỗi + giờ. Mọi dòng log là JSON một dòng ra stdout (journal).
   Không bao giờ in mật khẩu, nội dung env, hay header Authorization.
3. `tools/healthcheck/systemd/nm-prod-healthcheck.service` + `.timer` (systemd **user** unit, chạy mỗi 5 phút, `Persistent=true`,
   `ExecStart=/usr/bin/python3 -I %h/Document/nexusmart/tools/healthcheck/prod_healthcheck.py`). Manager tự cài, swarm không chạy `systemctl`.
4. `tools/healthcheck/test_prod_healthcheck.py` (unittest, chạy `python3 -I -m unittest tools/healthcheck/test_prod_healthcheck.py`):
   HTTP bằng `http.server` cục bộ (200 / 502 / timeout); docker bằng cách tiêm hàm chạy lệnh giả (đầu ra JSON mẫu: running, exited, unhealthy,
   restart tăng); đĩa bằng hàm giả; cảnh báo bằng lớp SMTP giả — kiểm chỉ gửi khi đổi trạng thái, nhắc lại sau 6 giờ, không gửi khi `--dry-run`,
   không có mật khẩu trong log. Test không gọi mạng ngoài, không gọi docker thật.
5. `tools/healthcheck/README.md` ≤ 40 dòng: làm gì, cách cài timer (lệnh), biến `HEALTHCHECK_ALERT_TO`, route đã chọn ở 1a, giới hạn (không thấy
   khi cả máy tắt ⇒ cần probe ngoài).

## Kiểm trước khi báo xong
`python3 -I -m unittest tools/healthcheck/test_prod_healthcheck.py -v` xanh, dán output. Không chạy script trên prod (manager làm).
