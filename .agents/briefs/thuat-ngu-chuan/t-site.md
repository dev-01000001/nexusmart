# Swarm T-site — sửa chữ hiển thị theo glossary

Làm theo `.agents/briefs/thuat-ngu-chuan/t-text.md` (đọc kỹ), `common.md` và `glossary.md` cùng thư mục. Tên swarm: `t-site`
(nhật ký: `.runs/thuat-ngu/changes-t-site.tsv`).

## Được sửa (chỉ những đường dẫn này, trong `web/src/`)
- `app/(site)/**`
- `features/site/**`, `features/search/**`, `features/assistant/**`, `features/chat/**`, `features/product/**`

Đây là giao diện người mua: xưng "bạn", giọng lịch sự trang trọng, không lộ thuật ngữ kỹ thuật nội bộ. Chữ mặc định của 8 mẫu website (nếu nằm
trong `features/site/**`) theo glossary nhưng giữ tính trung tính ngành hàng.

Mọi file khác trong `web/` thuộc swarm khác đang chạy song song: không sửa, ghi vào báo cáo nếu thấy thuật ngữ cũ.
