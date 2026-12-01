# PAY-WORDING — Chữ hiển thị của `services/payment` theo glossary

Đọc trước: `.agents/briefs/shopify-e2e/common.md`, `services/payment/CLAUDE.md`, `.agents/briefs/thuat-ngu-chuan/glossary.md` (mục 3 giọng văn, mục
4 không được đổi), và bảng đề xuất `.runs/thuat-ngu/review/apply-b8-payment-notes.tsv` (cột: nguồn, file, dòng, chuỗi cũ, chuỗi mới — số dòng có thể
lệch vì đã có sửa khác, tìm theo chuỗi).

## Phạm vi
CHỈ `services/payment/src/**` và test trong `services/payment/`. Cấm `web/`, `tests/`, `services/gateway`, migration. Không git ghi, không docker.

## Luật
1. Áp từng đề xuất CHỈ KHI chuỗi đó là chữ người dùng thấy (người bán, quản trị: nhãn sổ cái, ghi chú đối soát, lý do chờ xử lý thủ công).
2. KHÔNG đổi chuỗi gửi ra ngoài cho cổng thanh toán (vd `description` gửi ZaloPay/VietQR khi tạo thanh toán/hoàn tiền) — có thể bị cổng giới hạn ký
   tự; ghi "bỏ qua: gửi cổng" trong báo cáo.
3. Trước khi đổi mỗi chuỗi: `rg -F '<chuỗi cũ>'` toàn repo (gồm `web/`, `tests/`, `services/gateway`). Chuỗi nào được code khác so khớp/parse (vd
   `note == "matched"`, test e2e kiểm nội dung) ⇒ KHÔNG đổi, ghi file:dòng nơi dùng vào báo cáo. Test trong `services/payment` thì sửa theo.
4. `format_vnd`: nếu chưa có hàm định dạng tiền trong crate thì thêm 1 hàm nhỏ (`1.234.567₫`) có test; tiền vẫn `i64`.
5. Chuỗi chứa chi tiết kỹ thuật (mã phản hồi cổng, lỗi dòng) vẫn phải ghi đủ vào LOG (tracing) để kế toán/dev tra; chỉ chuỗi hiển thị được rút gọn.

## Lệnh kiểm
`cd services/payment && cargo fmt --all -- --check && cargo clippy --all-targets -- -D warnings && cargo test`. Nếu sửa chỗ có test PG: chạy
`systemd-run --user --scope --quiet --slice=nm3b.slice -p MemoryMax=2G flock .runs/shopify-e2e/testdb.lock scripts/test-db.sh --run bash -c 'cd services/payment && cargo test'`.

## Báo cáo
Bảng: đề xuất → đã áp / bỏ qua (lý do, nơi dùng). Output kiểm.
