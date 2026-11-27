# Swarm T-seller — sửa chữ hiển thị theo glossary

Làm theo `.agents/briefs/thuat-ngu-chuan/t-text.md` (đọc kỹ), `common.md` và `glossary.md` cùng thư mục. Tên swarm: `t-seller`
(nhật ký: `.runs/thuat-ngu/changes-t-seller.tsv`).

## Được sửa (chỉ những đường dẫn này, trong `web/src/`)
- `app/(seller)/**` TRỪ `app/(seller)/seller/site/**`
- `features/seller/**` TRỪ `features/seller/site/**`

Kênh Người Bán: nav (`features/seller/shell/**`), tổng quan, sản phẩm, đơn hàng, trả hàng/hoàn tiền, khuyến mãi, tài chính, báo cáo AI,
hồ sơ cửa hàng, thông báo & đánh giá, mở cửa hàng. Người bán gọi người mua là "khách hàng".

Mọi file khác trong `web/` thuộc swarm khác đang chạy song song: không sửa, ghi vào báo cáo nếu thấy thuật ngữ cũ.
