# Đợt "trọn bộ" — vòng 2 (11/12/2026 chiều): đọc trước, ghi đè phần "Bối cảnh" của common.md

- Repo: `/Users/Apple/Document/nexusmart` trên Mac (macOS arm64, userland BSD: `sed -i ''`, không có `timeout`). Go 1.23.12 trong PATH
  (`~/.local/bin/go`), Node 24 + `web/node_modules` sẵn, cargo trong `~/.cargo/bin`. Homebrew python3 (`/opt/homebrew/bin/python3`) có pyyaml.
- HEAD `05813c4c` (main). Gate trên HEAD: `make lint`, `make test` xanh; `test-db` đủ 11 module 0 skip; web lint/prettier/unit 1093/1093/build xanh.
- Bảng rà lại MỚI (agent chỉ-đọc, trên HEAD này): `.runs/tron-bo-0912/recheck-1112/uc-<nhóm>.tsv` (cột "Còn thiếu", "Việc cần làm") và `.md`.
  Đó là lời một agent khác, có thể sai: bước 0 của mỗi mục là tự xác nhận chỗ thiếu còn tồn tại (đọc tới dòng). Đã hết ⇒ ghi "đã hết, bằng chứng".
- 5 swarm chạy CÙNG LÚC trên CÙNG working tree: `money`, `svc4`, `site2`, `sa2`, `ops3`. Mỗi swarm chỉ sửa thư mục ghi ở "Được sửa".
  Hợp đồng dùng chung chốt trong brief riêng; theo đúng, không tự đổi.
- Lệnh foreground, mỗi lệnh xong trong ~2 phút. Web: không `npm run build`, không dev server; `npx tsc --noEmit -p .` chạy một lần ở cuối.
- Luật cứng, test, bảo mật, báo cáo cuối: như `common.md` bên dưới (bỏ qua đoạn "Bối cảnh" của nó).

---
