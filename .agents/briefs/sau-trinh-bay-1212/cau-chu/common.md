# Phiên 5 (`cau-chu`), bước 5: luật chung cho 3 swarm (`thu`, `loi-web`, `nen-tang`)

Đọc trước: `AGENTS.md`, skill `ponytail` (lời giải đơn giản nhất mà đúng), `.agents/briefs/thuat-ngu-chuan/glossary.md` (đã bổ sung 12/12) và `docs/research/cau-chu/giong-van.md` (cách viết câu, chủ dự án đã duyệt). Làm trong `web/` thì đọc thêm `web/CLAUDE.md`.

## Bối cảnh

Manager (Claude Code) đã đi luồng thật trên stack audit và kiểm từng lỗi tới dòng code. Kết quả ở `docs/research/cau-chu/hien-trang.md` (mục 6 "Lỗi") và `docs/research/cau-chu/de-xuat.md` (mục 1 "Lỗi", mục 2 "Cải tiến", mục 9 "Quyết định của chủ dự án"). Mỗi việc có mã: `L1`… là lỗi, `C1`… là cải tiến. Làm đúng hướng đã chốt trong brief riêng, không tự đổi hướng.

Ba swarm chạy **cùng lúc** trên **cùng một** worktree `/Users/Apple/Document/nexusmart-cau-chu` (nhánh `feat/r2-cau-chu`). Mọi đường dẫn tính từ gốc worktree này. **Không** sửa gì ở `/Users/Apple/Document/nexusmart`, vì cây chính đó các phiên khác đang dùng.

`docs/research/cau-chu/kiem-ke-chu.md` và `kiem-ke-loi-thong-bao.md` là bản kiểm kê do agy viết trước đó. Dùng để tìm vị trí. Cột "Đề xuất chữ mới" trong đó chỉ là nháp: chỗ nào trái với `giong-van.md`, `de-xuat.md` hoặc brief này thì làm theo brief.

## Luật cứng

- Chỉ sửa file trong phạm vi "Được sửa" của brief riêng. Cần đổi chỗ ngoài phạm vi thì **không** sửa, ghi vào báo cáo (file:dòng và thay đổi cần làm).
- Sửa đúng nguyên nhân gốc, diff nhỏ nhất. Không refactor, không đổi chữ ngoài phạm vi việc được giao, không thêm phụ thuộc.
- Mỗi lỗi `L…` có ít nhất một test tự động: test phải fail trên code cũ và pass sau khi sửa. Mỗi câu chữ bị test cũ khẳng định thì cập nhật test đó trong cùng module. Không xoá test để cho qua.
- Tìm code bằng `rg` trong worktree. **Không** dùng MCP `codebase-memory`: index của nó trỏ vào cây chính, sẽ trả đường dẫn sai.
- Cấm công cụ ghi đè hàng loạt: `gofmt -w .`, `goimports -w .`, `golangci-lint run --fix`, `go mod tidy`, `prettier --write <thư mục>`, `npm run format`, `sed -i` trên cả thư mục. Chỉ format đúng những file đã sửa, gọi tên từng file.
- Không chạy `git add/commit/stash/checkout/reset/restore/switch`. Không chạy `make up|e2e|e2e-web|seed|test-db`, không `docker`, không `npm run build`, không `npm install`/`npm ci` (`node_modules` đã có). Manager chạy các bước này khi nghiệm thu.
- **Mỗi lệnh phải xong trong khoảng 2 phút.** Lệnh bị đẩy xuống nền thì phiên agy chết giữa chừng. Chạy test theo đúng gói, đúng tên.
- Không đụng `web/tsconfig.json`, `web/next-env.d.ts`.
- Giữ nguyên các lớp bảo mật: lọc dữ liệu người bán theo `shop_id` lấy từ claims; BFF giữ kiểm phiên và CSRF; tiền là `int64` VND; không lộ token, mã OTP hay PII trong tiêu đề thư hoặc log; mọi giá trị người dùng nhập vào header thư phải được làm sạch CR/LF và mã hoá.
- Chữ cho người dùng: tiếng Việt tự nhiên theo `glossary.md` và `giong-van.md`. Không lộ chữ kỹ thuật (JSON, token, gRPC, enum thô, mã lỗi). Không bịa thông tin không có trong dữ liệu, ví dụ thời gian tiền về.

## Báo cáo cuối (bắt buộc, theo từng mã việc)

Mã việc → nguyên nhân hoặc vị trí (file:dòng) → file đã sửa → test đã thêm hoặc cập nhật (tên test, lệnh, kết quả pass; với lỗi `L…` thì xác nhận test fail trên code cũ) → phần chưa làm hoặc lệch brief (kèm lý do) → việc cần swarm khác, phiên khác hoặc manager làm. Dán phần cuối output của các lệnh kiểm. Không khai "đã chạy" một lệnh mà bạn chưa chạy.
