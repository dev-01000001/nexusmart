# Ma trận luồng — 100 use case

Nguồn: `docs/spec.md` (tab Use case) và `docs/contracts.md`, đối chiếu với code trên `main` 2670ec54. Bảng chi tiết của từng nhóm nằm ở `ma-tran/`. Mỗi UC có một mục ghi vai trò, các bước trên UI, BFF và REST, RPC, event NATS, test phủ, mức hiện thực và chỗ nghi lỗi. Cuối mỗi file có bảng tóm tắt.

| Nhóm | File | Số UC | Đủ | Một phần | Chưa có |
|---|---|---|---|---|---|
| Quản trị | [ma-tran/A.md](ma-tran/A.md) | 16 | 12 | 2 | 2 |
| Trợ lý AI | [ma-tran/AI.md](ma-tran/AI.md) | 14 | 10 | 4 | 0 |
| Người mua | [ma-tran/B.md](ma-tran/B.md) | 27 | 19 | 6 | 2 |
| Vận hành (AIOps, CI/CD) | [ma-tran/OPS.md](ma-tran/OPS.md) | 9 | 5 | 4 | 0 |
| Thanh toán | [ma-tran/PAY.md](ma-tran/PAY.md) | 8 | 3 | 4 | 1 |
| Người bán | [ma-tran/S.md](ma-tran/S.md) | 18 | 14 | 2 | 2 |
| Vận chuyển | [ma-tran/SHIP.md](ma-tran/SHIP.md) | 8 | 3 | 5 | 0 |
| **Tổng** | | **100** | **66** | **27** | **7** |

agy lập bảng bằng cách đọc code. Tôi kiểm tay 6 UC agy ghi "Chưa có" và sửa một chỗ: **UC-A10** là "Một phần", không phải "Chưa có". Đã có lọc từ cấm khi đăng đánh giá và log vi phạm `shop_violations`. Còn thiếu điểm phạt, ngưỡng tự khoá và khiếu nại. Bảng trên đã theo con số sau khi sửa.
Cập nhật 23/12/2026: **UC-AI08** (tìm bằng hình ảnh) chuyển từ "Chưa có" sang "Đủ" trên nhánh `feat/image-search`. Chỗ lệch đặc tả: mô hình thị giác viết cụm từ rồi dùng tìm kiếm sẵn có, không dùng image embedding. Kết quả chỉ tính là khớp khi loại hàng trong ảnh có trong tên hoặc danh mục sản phẩm, vì tìm kiếm trả cả láng giềng lỏng. `docs/TEST_REPORT.md` giữ số 65/27/8 vì là báo cáo của bản cũ.

## 7 UC chưa có: đều ưu tiên Thấp

`docs/spec.md:39` ghi: "Use case mức Thấp chỉ đặc tả, không bắt buộc cài đặt". Cả 7 UC dưới đây đều ở mức Thấp, nên **không vi phạm đặc tả**. Báo cáo nộp trường cần ghi rõ danh sách này.

| UC | Tên | Ghi chú |
|---|---|---|
| UC-A08 | Quản lý banner và trang chủ sàn | Đã bỏ sàn chung, nên UC này không còn chỗ áp dụng |
| UC-A16 | Phát hiện gian lận | Không có job chấm điểm rủi ro |
| UC-B24 | Người mua báo cáo sản phẩm hoặc gian hàng | Không có |
| UC-B27 | Xoá tài khoản, yêu cầu dữ liệu cá nhân | Không có |
| UC-PAY08 | Xuất biên nhận đơn hàng | Không có |
| UC-S14 | Nhân viên gian hàng | Không có, mỗi cửa hàng chỉ có một tài khoản người bán |
| UC-S16 | Trả lời đánh giá | Không có |

## 27 UC một phần

Đọc lý do chi tiết ở mục "Mức hiện thực" của từng UC trong `ma-tran/`.

- **Mức Cao (9):**
  - UC-B06: thiếu VNPay và MoMo, đúng với phạm vi tích hợp.
  - UC-B15: voucher sàn, freeship và xu chỉ chạy trên kênh `MARKETPLACE`, mà web không dùng kênh này.
  - UC-B20: không còn trang chủ sàn.
  - UC-PAY01, UC-PAY06, UC-SHIP01, UC-SHIP02, UC-OPS02, UC-OPS05.
- **Mức Trung bình (10):** UC-A04 (cây danh mục hiện thành bảng phẳng), UC-AI11, UC-AI12, UC-B23, UC-PAY03, UC-PAY04, UC-SHIP05, UC-SHIP06, UC-SHIP07, UC-OPS06.
- **Mức Thấp (8):**
  - UC-A10, UC-AI07, UC-S11, UC-OPS04.
  - UC-AI09: báo cáo AI không gọi LLM theo câu hỏi, phiên 2 đang làm.
  - UC-B13: yêu thích chỉ lưu trên máy.
  - UC-B18: không có UI xu.
  - UC-S08: Flash Sale không khoá trước suất từ tồn kho.

Mỗi phần thiếu đều là chức năng chưa làm, không phải lỗi. Lỗi thật ghi ở `loi.md`.

## Chỗ hở test tự động

`docs/spec.md:39` yêu cầu mỗi UC mức Cao có test tự động.

- 34/36 UC mức Cao có bài trong `tests/e2e` hoặc `tests/e2e-web`.
- Hai UC còn lại chỉ có test ngoài bộ e2e:
  - UC-OPS02: unit test Rust trong `services/aiops/src/detector.rs` và `engine.rs`.
  - UC-OPS08: `tools/chaos/test_chaos*.py`, chạy bằng `make test-py`.
- UC mức Trung bình không có test: UC-AI04 (thêm vào giỏ qua chat), UC-OPS03, UC-OPS06, UC-OPS07, UC-OPS09.

## Đã đi bằng trình duyệt thật (stack audit, bản chụp 7d005f2c)

Chạy bằng Chromium headless qua Playwright, khổ 390 và 1440. Ảnh chụp ở `.runs/on-dinh-dong-goi/shots/`. Kết quả về DB, outbox, sổ cái và log kiểm bằng psql.

| Luồng | UC | Kết quả |
|---|---|---|
| 11 trang quản trị, cả hai khổ | A01–A15 | Không lỗi console, không 4xx/5xx, không tràn ngang |
| Duyệt cửa hàng | A01 | `ACTIVE`, ghi `audit_logs`, email tới sau 0,1 s |
| Duyệt sản phẩm | A02 | `APPROVED`, outbox đã phát, có trong Meilisearch sau khoảng 9 s |
| Tạo 5 nhân viên, đặt mật khẩu qua email | A11 | Đạt. Quyền theo trang khớp `capabilities.json`. Gọi API thẳng: 5 vai trò không phải super đều nhận 403 khi tạo nhân viên |
| Tranh chấp → hoàn tiền (người duyệt khác người tạo) → chi tiền | A05, PAY04 | Đạt. Người tạo tự duyệt bị chặn (`MAKER_CHECKER_CONFLICT`). Có lỗi phụ L-05 |
| Chạy đối soát ngày | PAY07 | 200, 565 ms |
| Nhật ký thao tác | A11 | Có dòng mới. `audit_logs` có trigger chặn UPDATE/DELETE |
| Mua COD 390 px → người bán xử lý 1440 px → webhook hãng → nhận hàng | B05, B06, S04, SHIP03, SHIP04, PAY02 | Đạt: CONFIRMED → PREPARING → SHIPPING → DELIVERED → COMPLETED. Thu COD thành công. Sổ cái 6 bút toán cân. Escrow `pending_release`. Webhook gửi lại trả `duplicate`, timestamp lệch 400 s bị 401 |

Phiên 3 đề nghị thêm (mã R2) luồng xuyên vai trò: đăng ký cửa hàng → quản trị duyệt (UC-A01) → onboarding người bán (UC-S01). Luồng này cần OTP và một bước của quản trị, nên chưa bài e2e nào đi trọn. Sẽ đi bằng trình duyệt ở bước 5.

Chưa đi bằng trình duyệt trong phiên này:

- Thanh toán VietQR và ZaloPay: đã có e2e.
- Flash Sale lúc đang mở khung: không có khung nào đang mở trên stack.
- Trả hàng: phiên 4 đã đi đủ.
- Chat và trợ lý: phiên 2 và phiên 4 đã đi.
- Ba người bán còn lại: luồng giống Bếp Nhỏ.

Gate đầy đủ trên `main` (`up e2e e2eweb`) chưa chạy vì stack đang dùng chung với các phiên 1–5. Xem `loi.md` §Gate.
