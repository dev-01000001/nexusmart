# T37: điền số liệu cuối cho v1.0.0 (chỉ sửa tài liệu)

Worktree và nhánh do manager ghi trong prompt, trên `release/r2-t6`. Không commit; manager commit và đẩy.

Commit này **chỉ được đổi** `docs/` và các file `.md` ở gốc repo, vì auto-deploy bỏ qua những đường này. Không sửa code, `tools/`, `Makefile`, `.env*`, compose, `bao-cao-do-an/`.

Người đọc là người chấm đồ án và chủ dự án. Không ghi tên task nội bộ (T33, T35...) và không dùng chữ "manager" trong tài liệu.

## Số liệu nguồn

Manager ghi các giá trị cụ thể vào prompt. Mỗi số trong tài liệu phải ghi kèm sha và log mà nó lấy từ.

- **Gate tàu 6:**
  - sha `f3ffa54d`;
  - log ở `/Users/Apple/Document/nexusmart/.runs/dem-0812/gate-tau-r2-t6*/` (file `rc`, `up.log`, `e2e.log`, `e2eweb.log`, `testdb.log`, `lint.log`, `test.log`, `web-*.log`);
  - đọc đúng số từ log: số test, số pass, số skip.
- **Coverage:** chạy lại trên sha tàu 6, log ở `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/coverage-t6.log`. Lý do: tàu 6 có sửa `order` và `payment`.
- **Lượt thử máy sạch ngắn trên sha tàu 6:** log ở `/Users/Apple/nm-clean/logs/` (`timeline`, `demo.log`). Manager sẽ ghi tổng thời gian vào prompt.
- **Sha triển khai:**
  - sha của tàu 6 chứa code, là sha `main` sau khi push (manager ghi trong prompt);
  - không lấy sha của commit tài liệu này.
- **Ngày phát hành:** manager ghi trong prompt.

## Việc cần làm

1. **`docs/TEST_REPORT.md`**
   - §1: thay toàn bộ bảng gate bằng số của gate tàu 6. Một sha cho mọi dòng, bỏ ghi chú "sẽ thay bằng gate tàu 6".
   - §2: thay bằng số coverage mới. Giữ cột số cũ (21/11) và cách tính.
   - Thêm mục "Thử trên máy sạch":
     - điều kiện máy;
     - build lạnh 10 phút 24 giây (sha `01f22b28`);
     - lượt ngắn trên sha phát hành: `make demo` thoát 0 mà không sửa tay file nào, tổng thời gian;
     - RAM;
     - các luồng đã đi trên trình duyệt;
     - trợ lý khi không có khoá.
   - Thêm test của 3 lỗi tiền vừa sửa (REF-03, REF-04(b), COD-02) và lỗi thứ tự timeline vào phần kiểm thử: tên test, chạy trên Postgres thật, đỏ trước rồi xanh.
2. **`docs/SECURITY_REPORT.md`**
   - Dòng `L-33`: chuyển từ "Chưa sửa" sang "Sửa một phần", commit `dc518e70`. Nêu 3 mục đã sửa và các mục để sau (theo `docs/research/on-dinh-dong-goi/loi.md`, dòng L-33).
   - Cập nhật bảng "Số lỗ hổng đã sửa theo mức độ" cho khớp.
   - Đổi sha đối chiếu sang sha tàu 6.
3. **`RELEASE_NOTES.md`**
   - Điền ngày và sha triển khai.
   - Thêm vào mục thay đổi: 3 lỗi tiền L-33, timeline đơn, nhãn Flash Sale hiển thị ngày kết thúc khi đợt kéo dài nhiều ngày (`f825f524`), `make demo` chạy được trên bản clone sạch (ảnh thay thế, sửa biến gRPC của seed).
   - Mục giới hạn đã biết: L-33 chỉ còn các mục để sau.
4. **`docs/INSTALL.md`**: thay "ước tính 22–24 phút" bằng tổng thời gian đo được ở lượt ngắn. Ghi rõ lượt đó build có cache, và build lạnh đo riêng là 10 phút 24 giây.
5. **`docs/research/on-dinh-dong-goi/loi.md`**: dòng L-33 và dòng T36 ghi "lên prod" kèm sha tàu 6.

## Báo cáo

- Danh sách file đã sửa. Chạy `git status` để chứng minh chỉ có `docs/` và `.md` ở gốc.
- Nguồn của từng số mới (`file:dòng` của log).
