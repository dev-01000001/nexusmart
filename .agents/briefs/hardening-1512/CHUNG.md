# Vòng hardening-1512: quy tắc chung

Chủ dự án duyệt ngày 15/12: làm cứng bộ lọc Trợ lý AI (S6-01..S6-10) và sửa PRE-01.

- **Worktree:** `/Users/Apple/Document/nexusmart-hard1512`, nhánh `fix/hardening-1512`, tách từ `release/review-1412` (`b7c90310`, code `d1ffc4d4`). Chỉ làm trong worktree này. Không đụng `/Users/Apple/Document/nexusmart-rv1412-rel`.
- **Không được:** commit, chạy docker hay make, sửa file ngoài vùng sở hữu ghi trong brief của mình. Có hai agy chạy song song: P (payment, order, contracts) và G (assistant, evals). Vùng sở hữu không chồng nhau.
- **Nguồn phát hiện**, trong `/Users/Apple/Document/nexusmart/.runs/review-1412/`:
  - `S6-report.md`: các mục S6-01..S6-10;
  - `S1-report.md` và `S4-report.md`: PRE-01, S4-05;
  - `TRIAGE.md`: kết luận của manager.
- **Postgres tạm**, image `pgvector/pgvector:0.8.7-pg16`, user `nexusmart`, mật khẩu `testdb_ephemeral_pw`, cổng `127.0.0.1:57102`. Các DB: `order_db`, `payment_db`, `assistant_db`.
  - `TEST_ORDER_DB_URL='postgres://nexusmart:testdb_ephemeral_pw@127.0.0.1:57102/order_db?sslmode=disable'`
  - `TEST_PAYMENT_DB_URL='postgres://nexusmart:testdb_ephemeral_pw@127.0.0.1:57102/payment_db?sslmode=disable'`
  - `TEST_ASSISTANT_DB_URL='postgres://nexusmart:testdb_ephemeral_pw@127.0.0.1:57102/assistant_db?sslmode=disable'`
  - Muốn chạy lại test PG trên DB sạch thì tự tạo DB mới, đặt tên có hậu tố riêng: `docker exec nexusmart-h1512-pg psql -U nexusmart -d postgres -c 'CREATE DATABASE <tên>'`.
- **Toolchain:** `export PATH="$HOME/.local/bin:$HOME/go/bin:$HOME/.cargo/bin:$PATH"` (go 1.23.12, golangci-lint 1.60.3). Máy là Mac, dùng `sed -i ''`.
- **Code:** comment viết tiếng Anh. Tiền là `int64` VND. Không nới lỏng assertion cũ để test xanh: nếu một test cũ đỏ vì đổi hành vi có chủ đích, ghi rõ trong báo cáo lý do và assertion mới.
- **Test:** viết đỏ trước, rồi xanh. Dán output thật. Test PG phải chạy với DB thật, và `grep -iE 'skip|skipping'` trên log phải rỗng (trừ test Redis của assistant).
- **Báo cáo:** ghi vào `/Users/Apple/Document/nexusmart/.runs/hardening-1512/<P|G>-report.md`. Liệt kê file:dòng đã sửa, test đã thêm, output lệnh kiểm, phần chưa làm.
