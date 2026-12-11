# CHẠY 11/12/2026 — đọc trước, ghi đè chỗ lệch trong brief bên dưới

- Repo đã chuyển từ pve2 (Linux) sang Mac: `/Users/Apple/Document/nexusmart`, macOS arm64, userland BSD (`sed -i ''`, không có `timeout`).
  Không còn `nm-mac`. Node 24 + `web/node_modules` sẵn.
- HEAD hiện tại có thêm `ct` 03cb1c54 (proto, contracts, `web/src/lib/admin-rbac.ts`), `wq` 76be8b35, `chat` 71095476, `user` ac406bfd,
  `obs` bb90e418, `ops` fc009c6d. Các swarm backend (gateway, order, payment, promotion/product/search, shipping/notification/assistant) đang
  chạy song song trên cùng working tree: không đụng thư mục của họ; route gateway mới theo đúng `docs/contracts.md`.
- Swarm này chạy LẦN ĐẦU. Bước 0 của từng mục như brief.
- Lệnh foreground, xong trong ~2 phút (phiên agy chết khi lệnh bị đẩy xuống nền). `npx tsc --noEmit -p .` mất ~1–2 phút: chạy một lần ở cuối.
  Không `npm run build`, không dev server.

---
