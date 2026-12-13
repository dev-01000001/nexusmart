# T32 — phân loại L-33 (P2 sổ cái của T24) trên code hiện tại, chỉ đọc

Worktree chỉ đọc: `/Users/Apple/nm-snap/odg-l33`, detached ở `7742bf7c` (main, đang chạy trên prod). **Không sửa file nào trong repo.** Chỉ ghi báo cáo vào `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t32-l33-triage.md`.

## Vì sao phân loại lại

Báo cáo gốc là `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t24-payment-ledger-audit-report.md` (các mục chi tiết ở dòng 88–370, bảng tóm tắt ở dòng 413–441). Báo cáo này viết trước khi các đợt sau sửa lại phần hoàn tiền, nên nhiều `file:dòng` đã lệch:
- T25: thứ tự trừ hoàn tiền sau quyết toán (L-31, L-32);
- T26: L-30;
- T27 và T27j: L-29, L-34 (refund legs đóng băng theo payment, phí trả hàng người mua chịu trừ lúc lập kế hoạch, khoá `escrow-settle`/`escrow-release` có `payment_id`, `ListRefunds` trả cả leg phụ phí);
- T31: `withdrawable_vnd` trừ nợ phí.

## Việc phải làm cho từng mục

Các mục: REF-03, REF-04 (cả hai ý), ESC-03, PAY-02, PAY-03, COD-01/FEE-02, COD-02, COD-03, IDEM-02. Thêm FEE-01, FEE-03, IDEM-03 nếu báo cáo gốc có.

Với mỗi mục, trả lời:
1. **Còn tái hiện trên `7742bf7c` không?** Dẫn `file:dòng` hiện tại và đường code dẫn tới lỗi. Nếu đã được đợt sau sửa thì chỉ ra commit hoặc đoạn code đã sửa.
2. **Cấu hình gây lỗi có bật trên prod không?** Đọc `.env.example`, `docker-compose.yml`, giá trị mặc định trong code. Cần biết các giá trị:
   - `PAYMENT_SELLER_HOLD_HOURS` (ESC-03);
   - `fee_bps` của COD trong `payment_fee_configs` hoặc seed (COD-01/FEE-02);
   - kênh `MARKETPLACE` (PAY-02). Chủ dự án đã chốt web không bao giờ gửi `MARKETPLACE`; chỉ E2E gửi tường minh;
   - ZaloPay có bật không (REF-04, ý `REQUEST_TOPUP`).

   Không tự truy cập prod. Ghi rõ giá trị nào cần manager kiểm trên prod, kèm câu SQL hoặc lệnh `grep -c` chỉ đọc gợi ý.
3. **Mức độ thật:** người dùng hay sổ cái bị sai cụ thể thế nào, kèm một kịch bản số tiền.
4. **Chi phí sửa:** ước lượng số file, số dòng, có cần migration hay proto không, đụng service nào. Đánh dấu `rẻ` nếu sửa trong một service, không migration, không proto và có test PG đỏ trước được.
5. **Đề xuất:** `sửa ngay` (rẻ và còn sống trên prod), `để sau bản phát hành`, hoặc `đã hết`.

PAY-03, COD-03 và IDEM-02 mặc định là `để sau`. Vẫn ghi trạng thái hiện tại, và ghi test nào sẽ chứng minh được.

## Đầu ra

Một bảng tổng hợp ở đầu báo cáo, mỗi hàng một mục với các cột: trạng thái, bật trên prod, mức độ, chi phí, đề xuất. Phần dưới là chi tiết từng mục.

Với các mục `sửa ngay`, liệt kê file sẽ đụng, để manager báo trước cho phiên khác (phiên 3 đang sửa phần tài chính người bán cho tàu 5). Không viết code sửa.
