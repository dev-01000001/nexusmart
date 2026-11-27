# Swarm T-admin — sửa chữ hiển thị theo glossary

Làm theo `.agents/briefs/thuat-ngu-chuan/t-text.md` (đọc kỹ), `common.md` và `glossary.md` cùng thư mục. Tên swarm: `t-admin`
(nhật ký: `.runs/thuat-ngu/changes-t-admin.tsv`).

## Được sửa (chỉ những đường dẫn này, trong `web/src/`)
- `app/(admin)/**`
- `features/admin/**`

Trang quản trị: nav (`features/admin/shell/**`), duyệt cửa hàng, kiểm duyệt sản phẩm, website cửa hàng, Flash Sale, đối soát & sổ cái,
khiếu nại, cài đặt nền tảng, nhật ký hoạt động, phân quyền.

Mọi file khác trong `web/` thuộc swarm khác đang chạy song song: không sửa, ghi vào báo cáo nếu thấy thuật ngữ cũ.
