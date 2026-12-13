# T34 — tài liệu phát hành: RELEASE_NOTES, TEST_REPORT, cập nhật báo cáo bảo mật

Nhánh `feat/r2-on-dinh-dong-goi`, worktree `/Users/Apple/Document/nexusmart-on-dinh-dong-goi`, đã merge main `5101f345` (tàu 5). Không commit (manager commit). Chữ tiếng Việt, theo thuật ngữ ở `.agents/briefs/thuat-ngu-chuan/glossary.md`. Viết cho người chấm đồ án và chủ dự án: ngắn, số liệu có nguồn, không quảng cáo.

## Bối cảnh

- Tag `v1.0.0` sẽ do điều phối gắn lên sha main của tàu cuối (tàu 6, chứa phần đóng gói). Số liệu gate cuối lấy từ gate của sha đó.
- Bây giờ viết bằng số liệu gate gần nhất. Mọi số liệu gate đặt trong một bảng có cột "sha / ngày", để chỉ cần thay số.
- Bộ nộp tạm coi gồm:
  - link git kèm tag;
  - URL chạy thật https://nexusmartai.store;
  - `docs/INSTALL.md` để người chấm tự dựng (người chấm tự build image).

  Chưa làm video.
- Chủ dự án tự sửa `bao-cao-do-an/`. Không đụng thư mục này; số liệu cuối đặt trong TEST_REPORT và SECURITY_REPORT để chủ dự án tự chép sang.

## 1. `RELEASE_NOTES.md` (gốc repo, cho v1.0.0)

- Phiên bản, ngày (để trống, điều phối điền khi gắn tag), sha.
- Tính năng chính theo nhóm UC: lấy từ `docs/research/on-dinh-dong-goi/ma-tran-luong.md` và `docs/spec.md`.
- Thay đổi trong vòng ổn định sau buổi trình bày 12/12: tóm từ `docs/research/on-dinh-dong-goi/loi.md` (bảng trạng thái, các lỗi đã lên prod) và các brief trong `.agents/briefs/r2-on-dinh-dong-goi/`, `.agents/briefs/sau-trinh-bay-1212/`.
- Migration mới so với bản trình bày 12/12. Lấy bằng `git log --diff-filter=A` trên `services/*/migrations` và `services/promotion/internal/store/migrations`, tính từ commit prod ngày 12/12 là `ece3af9c`. Ghi rõ file nào, của service nào.
- Giới hạn đã biết: 8 UC mức Thấp chưa cài (danh sách ở `ma-tran-luong.md`); các mục để sau bản phát hành (L-33 PAY-03, COD-03, IDEM-02 và các mục khác trong `loi.md` còn mở); VietQR và ZaloPay chạy chế độ mock.
- Nâng cấp: trỏ tới `docs/UPGRADE_FROM_PHASE_0B.md` và INSTALL.

## 2. `docs/TEST_REPORT.md`

1. **Gate.** Bảng: lệnh, kết quả, số test, số skip. Nguồn là log gate gần nhất trong `/Users/Apple/Document/nexusmart/.runs/dem-0812/`. Ví dụ `gate-tau-t27j/`: `lint.log`, `test.log`, `e2e.log`, `e2eweb.log`, `web-*.log`, kèm `rc*`; tìm cả `gate-tau-t27j-db*` hoặc thư mục testdb tương ứng. Điều phối báo gate `tau-t27j`:
   - lint và test 0 (122 package);
   - web unit 1536;
   - e2e 481/0 (bài 59 và bài ngân hàng chạy lại đều đạt);
   - e2eweb 97/97;
   - testdb 11/11 (order 923, payment 331), 0 skip.

   Đối chiếu số này với log và ghi đúng số đọc được.

   Mỗi dòng ghi sha mà log đó chạy trên:
   - Backend (lint, test, e2e, testdb) lấy từ `gate-tau-t27j*`, sha `7742bf7c`.
   - Web (unit, lint, format, e2eweb, up) lấy từ `gate-tau-r2-t5/` (file `rc` ghi `sha=5101f345`). Tàu 5 chỉ đổi web.

   Đặt một chú thích ngay dưới bảng: số cuối sẽ thay bằng gate của tàu 6.
2. **Coverage.** Không tự chạy `make coverage`: lệnh này dựng Postgres tạm qua `scripts/test-db.sh`, chỉ manager được chạy. Manager đo và để log ở `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/coverage.log`, kèm sha đo ở dòng đầu. Nếu file chưa có lúc viết thì để bảng trống, đánh dấu `<!-- chờ coverage.log -->`.
   - Ghi coverage của order, payment, promotion, shipping.
   - So với mục tiêu 60% và với số cũ ở `docs/FINAL_REPORT.md:122` (order 65,9%, payment 85,25%, promotion 68,5%, shipping 62,9%).
   - Ghi rõ công cụ và cách tính: tổng và "effective" (loại `db/` sinh và `cmd/`, theo `scripts/coverage.sh`), để hai lần đo so được với nhau.
   - Log báo lỗi thì ghi đúng lỗi, không bịa số.
3. **k6.** Lấy kết quả từ `tests/load/README.md` và các báo cáo trong `docs/reports/` (ví dụ `f-platform.md`, `d-order-depth.md`). Ghi ngày đo và sha; không chạy lại k6.
4. **Use case.** Bảng tổng 100 UC theo nhóm, từ `ma-tran-luong.md`. Ghi ngày và sha của bảng gốc, kèm danh sách UC đã đổi trạng thái sau đó nhờ các lỗi đã sửa trong `loi.md`. Chỉ ghi khi chắc, có dẫn mục lỗi.
5. **Kiểm trên trình duyệt thật.** Tóm các lượt đi trình duyệt ở 390 và 1440 đã ghi trong `loi.md` và các brief, ví dụ T27/T27j: trả hàng người bán chịu phí, người mua chịu phí, huỷ đơn trả trước có phụ phí.
6. **Lỗi đã biết còn mở**, trỏ tới `loi.md`.

## 3. `docs/SECURITY_REPORT.md`

Bản nháp hiện tại đối chiếu ở tàu 2 (`971808e0`). Cập nhật lên main `5101f345`:
- trạng thái các mục đã sửa ở tàu 3–5 và T27, kiểm bằng `git merge-base --is-ancestor <commit> origin/main` đúng như quy ước ghi trong đầu file;
- thêm phần T27j: `ListRefunds` theo `order_id` giữ phân quyền theo đối tượng, có test PG chứng minh người mua khác bị Forbidden;
- bảng "số lỗ hổng đã sửa theo mức độ" để chủ dự án chép sang báo cáo đồ án.

Không thêm phát hiện mới chưa kiểm. Thấy nghi vấn mới thì ghi vào cuối báo cáo trả lời (không ghi vào file), manager sẽ xem.

## Phạm vi

- **Được sửa:** `RELEASE_NOTES.md` (mới), `docs/TEST_REPORT.md` (mới), `docs/SECURITY_REPORT.md`.
- **Cấm:**
  - `docs/INSTALL.md`, `tools/seed/`, `Makefile`: T33 làm song song;
  - `docs/DEMO.md`: nếu cần sửa thì ghi đề xuất trong báo cáo;
  - `bao-cao-do-an/`;
  - code.

## Báo cáo

Liệt kê:
- file đã viết;
- nguồn của từng số liệu (`file:dòng` của log);
- các chỗ còn để trống chờ gate cuối.
