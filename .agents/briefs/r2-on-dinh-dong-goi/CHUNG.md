# Luật chung cho agy ở bước 5 của phiên 6 (on-dinh-dong-goi)

- **Nơi làm:** chỉ trong worktree `/Users/Apple/Document/nexusmart-on-dinh-dong-goi` (nhánh `feat/r2-on-dinh-dong-goi`). Đọc `AGENTS.md` và `CLAUDE.md` ở gốc. Làm trong `web/` hoặc `services/payment/` thì đọc thêm `CLAUDE.md` của thư mục đó.
- **Chỉ sửa đúng các file brief liệt kê.** Được tạo file test mới ở cùng package. File nào ngoài danh sách thì không đụng. Nếu thấy cần sửa file ngoài danh sách thì ghi vào báo cáo, không tự sửa. Cùng lúc có nhiều agy khác đang sửa worktree này, mỗi agy giữ một tập file riêng.
- **Cấm:**
  - `git commit`, `git stash`, `git checkout -- <file>` trên file không phải của mình.
  - Chạy docker, `make up`, `make seed`, `make e2e`, `make e2e-web`, `make test-db`.
  - Sửa `gen/go` hoặc file sqlc sinh bằng tay.
  - `go mod tidy` ở module không có trong brief.
- **Test viết trước:** mỗi lỗi có một test tái hiện.
  1. Viết test, chạy, chép đoạn output đỏ vào báo cáo.
  2. Sửa code.
  3. Chạy lại, chép output xanh.
  - Test cần Postgres hoặc NATS thật (thư mục `integration`, test tag DB) thì vẫn viết nhưng không chạy được. Ghi rõ "chờ manager chạy test-db".
- **Kiểm tra trước khi báo xong.** Đặt PATH trước: `export PATH="$HOME/.local/bin:$HOME/go/bin:$HOME/.cargo/bin:$PATH"`.
  - Go: `cd services/<svc> && gofmt -l . && go vet ./... && golangci-lint run ./... && go test -race ./...`. Với `pkg/common` thì chạy tương tự trong `pkg/common`.
  - Rust payment: `cd services/payment && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`.
  - Web: `cd web && npm run lint && npm run format:check && npm run test:unit`. **Không chạy `npm run build`**, trừ agy L-14.
- **Chữ:** chữ hiện cho người dùng là tiếng Việt, theo `.agents/briefs/thuat-ngu-chuan/glossary.md`. Comment trong code viết tiếng Anh. Tiền dùng `int64` VND.
- **Báo cáo:** ghi vào `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/<mã việc>-report.md`, gồm:
  - mỗi lỗi: nguyên nhân (`file:dòng`), thay đổi (`file:dòng`), test thêm, output đỏ rồi xanh;
  - các lệnh kiểm tra và kết quả;
  - phần chưa làm, phần cần manager chạy.
