# Bước 2 — sửa chữ hiển thị trên web theo glossary (dùng chung cho các swarm T-*)

Đọc trước: `.agents/briefs/thuat-ngu-chuan/common.md`, `.agents/briefs/thuat-ngu-chuan/glossary.md` (§2 thuật ngữ, §3 giọng văn, §4 không đổi),
`web/CLAUDE.md`, skill `design-system`. URL đã đổi xong ở bước 1 (glossary §1) — KHÔNG đổi path/route nữa.

## Việc
Đọc từng file trong phạm vi của bạn (brief riêng ghi phạm vi), sửa mọi chuỗi tiếng Việt hiển thị cho người dùng:
- JSX text, `title`, `description`, `placeholder`, `aria-label`, `alt`, `metadata` (`title`, `description`, `openGraph`), toast, thông báo lỗi,
  nhãn trạng thái/enum → nhãn, nhãn nav/menu, empty state, tooltip, confirm dialog.
- Theo glossary: thay thuật ngữ cột "Không dùng" bằng cột "Dùng"; sửa giọng văn §3; chính tả dấu kiểu cũ (hủy, xóa, khóa, hóa).
- Viết lại câu cho tự nhiên sau khi thay từ (không thay máy móc tạo câu cụt, lặp "cửa hàng cửa hàng").
- Câu quảng cáo/giới thiệu: viết lại theo giọng SaaS chuyên nghiệp, giữ ý, không thêm tính năng không có.

## Không làm
- Không đổi URL, identifier, key, enum, logic, className, cấu trúc JSX. Không thêm/bớt component.
- Không đổi dữ liệu mẫu, `web/src/data/**`, tên riêng trong fixture.
- Không sửa file ngoài phạm vi (kể cả khi thấy thuật ngữ cũ) — ghi vào báo cáo.
- Không sửa `web/scripts/*.test.mjs`, `tests/**` (swarm QA sửa sau theo nhật ký của bạn).

## Kiểm (máy ít RAM, 6 swarm chạy cùng lúc — lệnh nặng phải qua khóa)
```bash
cd web
npx eslint <các file bạn sửa>                     # chỉ file của bạn
npx prettier --check <các file bạn sửa>           # sai thì npx prettier --write <file>
flock /tmp/nm-thuatngu-tsc.lock npx tsc --noEmit -p .
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test <các *.test.mjs nằm trong thư mục phạm vi của bạn>
```
Test trong phạm vi khẳng định chữ cũ: sửa theo chữ mới. Không chạy `npm run build`, `npm run test:unit` toàn bộ, ui-flows, e2e.

Tự soát trước khi báo xong (dán kết quả; mỗi dòng còn lại phải giải thích được — dữ liệu mẫu, identifier, nhãn kênh MARKETPLACE):
```bash
rg -n -i 'gian hàng|site riêng|site gian|site bán|danh bạ|cổng quản trị|hệ thống quản trị|cấu hình sàn|nhật ký kiểm toán|khách mua|lên kệ|tệp khách|nhé|bạn vui lòng|huỷ|xoá|khoá|hoá|hãng vận chuyển|phí ship|freeship|Flash sale' <thư mục phạm vi>
# shop/site/voucher/sàn chỉ tính trong chuỗi có chữ tiếng Việt (bỏ qua identifier):
rg -n -P '["'"'"'`>][^"'"'"'`<>]*\b([Ss]hop|[Ss]ite|[Vv]oucher|[Ss]àn)\b[^"'"'"'`<>]*[À-ỹ][^"'"'"'`<>]*["'"'"'`<]|["'"'"'`>][^"'"'"'`<>]*[À-ỹ][^"'"'"'`<>]*\b([Ss]hop|[Ss]ite|[Vv]oucher|[Ss]àn)\b' <thư mục phạm vi>
```

## Báo cáo
Theo `common.md` + `.runs/thuat-ngu/changes-<tên-swarm>.tsv`.
